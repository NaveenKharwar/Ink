import { PDF_FILE_BYTES, pdfName, type DocumentItem, type FileLibraryResponse, type PictureSummary, type PictureUsesResponse } from "@ink/schemas";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ApiError, documents, files as filesApi, pictures as picturesApi } from "../lib/api";
import {
  addPicture,
  cachedPictureDimensions,
  choosePictures,
  forgetPicture,
  formatBytes,
  ON_PICTURES_PAGE,
  PictureError,
  rememberPictureDimensions,
  usePicture
} from "../lib/pictures";
import { parsePdfQuery, parsePictureQuery, pdfAddress, pictureAddress, FILES } from "../lib/route";
import { ActionPill } from "../ui/ActionPill";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { FadeScroll } from "../ui/FadeScroll";
import { Loader, ScreenLoader } from "../ui/Loader";
import { PictureGridSkeleton, PictureListSkeleton, Skeleton } from "../ui/Skeleton";
import { TrashIcon } from "../ui/TrashIcon";
import { AdSlot } from "./AdSlot";
import { ChevronSideIcon, DocumentIcon, DownloadIcon, GridIcon, ListIcon, MenuIcon, NoteIcon } from "./icons";
import { PictureDropHint, PictureGrid, pictureDropHighlight, usePictureDrop } from "./PictureLibrary";
import { PictureThumb, PictureTile } from "./PictureTile";
import { MenuRow } from "../ui/MenuRow";
import { useStoredPdf } from "../lib/useStoredPdf";
import { PdfPage, usePdf } from "./PdfPreview";
import { PrepareStudyPdf } from "./PrepareStudyPdf";
import { SideColumn } from "./SideColumn";

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const VIEW_STORAGE_KEY = "ink:pictures-view";

type ViewMode = "grid" | "list";
type FilterMode = "all" | "used" | "unused" | "pdf";
const isPdf = (file: File) => file.type === "application/pdf" || /\.pdf$/i.test(file.name);

function readViewMode(): ViewMode {
  try {
    return localStorage.getItem(VIEW_STORAGE_KEY) === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
}

function writeViewMode(mode: ViewMode) {
  try {
    localStorage.setItem(VIEW_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors.
  }
}

type Props = {
  userId: string;
  wide: boolean;
  showMenuButton: boolean;
  onMenu: () => void;
  /** When a picture was added, as it reads in Ink ("Now", "Monsoon 2025"). */
  seasonOf: (createdAt: string) => string;
  onOpenPiece: (id: string) => void;
};

/**
 * Pictures: every picture the writer added (covers and pictures in Notes), newest first. Supports
 * Grid and List views, All / In writing / Unused filters, inline delete, multi-upload, and viewer navigation.
 */
export function PicturesPage({ userId, wide, showMenuButton, onMenu, seasonOf, onOpenPiece }: Props) {
  const [library, setLibrary] = useState<FileLibraryResponse>();
  const [loadFailed, setLoadFailed] = useState(false);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await filesApi.list(userId, signal);
      if (signal?.aborted) return;
      setLibrary(result);
      setLoadFailed(false);
    } catch {
      if (!signal?.aborted) setLoadFailed(true);
    }
  }, [userId]);
  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);
  const [pdfId, setPdfId] = useState(() => parsePdfQuery(window.location.search));
  const pdfs = library?.pdfs.items ?? [];
  const activePdf = pdfs.find(({ id }) => id === pdfId);
  const [prepareFile, setPrepareFile] = useState<File>();
  const pictureInAddress = () => parsePictureQuery(window.location.search);
  const [openId, setOpenId] = useState<string | null>(pictureInAddress);
  useEffect(() => {
    const onPop = () => {
      setOpenId(pictureInAddress());
      setPdfId(parsePdfQuery(window.location.search));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const items = library?.pictures.items;
  const open: PictureSummary | null = (openId && items?.find((p) => p.id === openId)) || null;
  useEffect(() => {
    if (window.location.pathname !== "/pictures" && window.location.pathname !== "/pictures/") return;
    window.history.replaceState(window.history.state, "", FILES + window.location.search);
  }, []);
  useEffect(() => {
    if (!library || !new URLSearchParams(window.location.search).has("pdf") || activePdf) return;
    window.history.replaceState(null, "", FILES);
    setPdfId(null);
  }, [library, activePdf]);
  const openPdf = (id: string) => {
    window.history.pushState({ inkPdf: true }, "", pdfAddress(id));
    setPdfId(id);
  };
  const closePdf = () => {
    if (window.history.state?.inkPdf) window.history.back();
    else {
      window.history.replaceState(null, "", FILES);
      setPdfId(null);
    }
  };
  useEffect(() => {
    if (!openId && new URLSearchParams(window.location.search).has("id")) window.history.replaceState(null, "", FILES);
    if (openId && items && !items.some((p) => p.id === openId)) {
      window.history.replaceState(null, "", FILES);
      setOpenId(null);
    }
  }, [openId, items]);

  const openPicture = (id: string) => {
    window.history.pushState({ inkPicture: true }, "", pictureAddress(id));
    setOpenId(id);
  };
  const stepPicture = (id: string) => {
    window.history.replaceState(window.history.state, "", pictureAddress(id));
    setOpenId(id);
  };
  const closePicture = () => {
    if ((window.history.state as { inkPicture?: boolean } | null)?.inkPicture) window.history.back();
    else {
      window.history.replaceState(null, "", FILES);
      setOpenId(null);
    }
  };

  const [viewMode, setViewMode] = useState<ViewMode>(readViewMode);
  const [filter, setFilter] = useState<FilterMode>("all");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<{ current: number; total: number } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const changeView = (next: ViewMode) => {
    setViewMode(next);
    setConfirmDeleteId(null);
    writeViewMode(next);
  };

  const upload = async (files: File[]) => {
    if (!files.length || uploadProgress) return;
    setMessage(null);
    if (files.length > 1 && files.some((file) => isPdf(file) && file.size > PDF_FILE_BYTES)) {
      setMessage("Upload PDFs over 25 MiB one at a time to prepare a copy.");
      return;
    }
    setUploadProgress({ current: 1, total: files.length });
    let uploadedCount = 0;
    try {
      for (let i = 0; i < files.length; i++) {
        setUploadProgress({ current: i + 1, total: files.length });
        const file = files[i]!;
        if (isPdf(file)) {
          const name = pdfName.safeParse(file.name);
          if (!name.success || !file.size) {
            setMessage("Choose a nonempty .pdf file with a valid filename.");
            break;
          }
          if (file.size > PDF_FILE_BYTES) {
            if (file.size > 4 * PDF_FILE_BYTES) setMessage("This PDF is over 100 MiB. Split it on your device first.");
            else setPrepareFile(file);
            break;
          }
          await documents.put(userId, { id: crypto.randomUUID(), name: name.data, bytes: file.size }, file);
        } else {
          const added = await addPicture(file);
          await added.uploaded;
        }
        uploadedCount++;
      }
      if (uploadedCount) setAnnouncement(uploadedCount === 1 ? "File uploaded." : `${uploadedCount} files uploaded.`);
    } catch (err) {
      setMessage(err instanceof PictureError ? (ON_PICTURES_PAGE[err.problem] ?? err.message) : err instanceof ApiError ? err.message : "Couldn’t upload this file. Try again.");
    } finally {
      setUploadProgress(null);
      void refresh();
    }
  };

  const chooseAndUpload = async () => {
    const files = await choosePictures("image/*,application/pdf,.pdf");
    if (files.length) await upload(files);
  };

  const { dragging, dropHandlers } = usePictureDrop((files) => void upload(files), (file) => isPdf(file) || !file.type || file.type.startsWith("image/"));

  const deleteInline = async (id: string) => {
    setDeletingId(id);
    setMessage(null);
    try {
      await picturesApi.remove(id);
      forgetPicture(id);
      setConfirmDeleteId(null);
      setAnnouncement("Picture deleted.");
      void refresh();
    } catch {
      setMessage("Couldn’t delete that picture. Check your connection and try again.");
    } finally {
      setDeletingId(null);
    }
  };

  const pictureCount = items?.length ?? 0;
  const deletePdf = async (id: string) => {
    setMessage(null);
    try {
      await documents.remove(userId, id).catch((error: unknown) => {
        if (!(error instanceof ApiError && error.status === 404)) throw error;
      });
      if (pdfId === id) closePdf();
      setAnnouncement("PDF deleted.");
      await refresh();
      return true;
    } catch {
      setMessage("Couldn’t delete that PDF. Try again.");
      return false;
    }
  };

  const usedCount = (items?.filter((item) => (item.usedIn ?? 0) > 0).length ?? 0)
    + pdfs.filter((item) => (item.usedIn ?? 0) > 0).length;
  const filters = [
    { id: "all", label: "All", compact: "All files", count: pictureCount + pdfs.length },
    { id: "used", label: "In writing", compact: "In writing", count: usedCount },
    { id: "unused", label: "Unused", compact: "Unused", count: pictureCount + pdfs.length - usedCount },
    { id: "pdf", label: "PDFs", compact: "PDFs", count: pdfs.length }
  ] as const;
  const controls = useRef<HTMLDivElement>(null);
  const pills = useRef<HTMLDivElement>(null);
  const views = useRef<HTMLDivElement>(null);
  const [compactFilters, setCompactFilters] = useState(false);
  const hasFiles = pictureCount + pdfs.length > 0;
  useLayoutEffect(() => {
    const row = controls.current;
    const options = pills.current;
    const switcher = views.current;
    if (!row || !options || !switcher) return;
    const measure = () => {
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
      setCompactFilters(options.offsetWidth + switcher.offsetWidth + gap > row.clientWidth);
    };
    const observer = new ResizeObserver(measure);
    for (const element of [row, options, switcher]) observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [hasFiles]);

  const changeFilter = (next: FilterMode) => {
    setFilter(next);
    setConfirmDeleteId(null);
  };

  const count = pictureCount + pdfs.length;
  const shownPdfs = filter === "used" ? pdfs.filter((item) => (item.usedIn ?? 0) > 0)
    : filter === "unused" ? pdfs.filter((item) => (item.usedIn ?? 0) === 0) : pdfs;
  const filtered = useMemo(() => {
    if (!items || filter === "pdf") return [];
    if (filter === "used") return items.filter((p) => (p.usedIn ?? 0) > 0);
    if (filter === "unused") return items.filter((p) => (p.usedIn ?? 0) === 0);
    return items;
  }, [items, filter]);

  const gridItems = [
    ...filtered.map((item) => ({ type: "picture" as const, item })),
    ...shownPdfs.map((item) => ({ type: "pdf" as const, item }))
  ].sort((a, b) => b.item.createdAt.localeCompare(a.item.createdAt));

  const seasonGroups = useMemo(() => {
    const groups: Array<{ label: string; items: PictureSummary[] }> = [];
    for (const item of filtered) {
      const label = seasonOf(item.createdAt);
      const last = groups[groups.length - 1];
      if (last && last.label === label) last.items.push(item);
      else groups.push({ label, items: [item] });
    }
    return groups;
  }, [filtered, seasonOf]);

  const openIndex = open ? filtered.findIndex((p) => p.id === open.id) : -1;
  const hasPrev = openIndex > 0;
  const hasNext = openIndex >= 0 && openIndex < filtered.length - 1;
  const uploading = uploadProgress !== null;

  return (
    <>
      <div className={`flex shrink-0 items-center gap-2.5 border-b border-line ${wide ? "h-14 pr-4 pl-4" : "h-[52px] pr-1.5 pl-1"}`}>
        {showMenuButton && (
          <button
            type="button"
            onClick={onMenu}
            aria-label="Open menu"
            className={`touch-44 flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-ink ${focusRing}`}
          >
            <MenuIcon />
          </button>
        )}
        <span className={`whitespace-nowrap ${showMenuButton ? "" : "pl-2.5"}`}>Files</span>
      </div>

      <FadeScroll
        inert={Boolean(open || activePdf)}
        aria-hidden={Boolean(open || activePdf)}
        {...dropHandlers}
        className={`grow px-[var(--page-gutter)] transition-colors duration-150 ${dragging ? pictureDropHighlight : ""} ${
          wide ? "pb-12" : "pb-10"
        }`}
      >
        <div className={`mx-auto max-w-[680px] ${wide ? "pt-7" : "pt-4"}`}>
          <div className="flex items-end justify-between gap-4">
            <div>
              <h1 className={`m-0 font-display font-normal ${wide ? "text-[30px] leading-9" : "text-[26px] leading-8"}`}>Your files</h1>
              {items ? (
                <div className="mt-1 text-[13px] text-ink-muted">
                  {count} {count === 1 ? "file" : "files"}
                  {count > 0 && ` · ${formatBytes(library!.pictures.totalBytes + pdfs.reduce((sum, item) => sum + item.bytes, 0))}`}
                </div>
              ) : (
                <Skeleton className="mt-2 h-3.5 w-28" />
              )}
            </div>
            <Button busy={uploading} onClick={() => void chooseAndUpload()} className="h-10 shrink-0 text-[14px]">
              {uploadProgress && uploadProgress.total > 1 ? `Uploading ${uploadProgress.current} of ${uploadProgress.total}…` : "Upload"}
            </Button>
          </div>

          <div className="sr-only" role="status" aria-live="polite">
            {announcement}
          </div>

          {dragging && (
            <PictureDropHint className="mt-4">Drop files to upload</PictureDropHint>
          )}

          {message && (
            <p role="status" className="m-0 mt-4 flex items-center gap-2 text-[13px] leading-5 text-ink">
              <NoteIcon size={16} />
              {message}
            </p>
          )}

          {count > 0 && (
            <div ref={controls} className="relative mt-4 flex flex-wrap items-center justify-between gap-3 overflow-clip py-1">
              <div ref={pills} role="group" aria-label="Filter files" aria-hidden={compactFilters || undefined}
                className={`flex w-max shrink-0 gap-1.5 whitespace-nowrap text-[13px] leading-5 ${compactFilters ? "invisible absolute left-0" : ""}`}>
                {filters.map(({ id, label, count }) => (
                  <button key={id} type="button" aria-pressed={filter === id} tabIndex={compactFilters ? -1 : undefined}
                    onClick={() => changeFilter(id)}
                    className={`touch-44 cursor-pointer rounded-full border-0 px-3 py-1.5 transition-colors duration-150 motion-reduce:transition-none ${filter === id ? "bg-surface-hover font-medium text-ink" : "bg-transparent text-ink-muted hover:bg-row-hover hover:text-ink"} ${focusRing}`}>
                    {label}<span className="ml-1.5 font-normal text-ink-muted">{count}</span>
                  </button>
                ))}
              </div>
              {compactFilters && <select aria-label="Filter files" value={filter} onChange={(event) => changeFilter(event.target.value as FilterMode)}
                className={`h-10 min-w-0 rounded-md border border-line bg-surface px-3 text-[13px] text-ink ${focusRing}`}>
                {filters.map(({ id, compact }) => <option key={id} value={id}>{compact}</option>)}
              </select>}

              <div ref={views} role="group" aria-label="View" className="flex shrink-0 items-center gap-1 rounded-md border border-line bg-sheet p-0.5">
                {(
                  [
                    { id: "grid", label: "Grid", icon: <GridIcon /> },
                    { id: "list", label: "List", icon: <ListIcon /> }
                  ] as const
                ).map((opt) => {
                  const on = viewMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => changeView(opt.id)}
                      className={`touch-44 flex h-8 cursor-pointer items-center gap-1.5 rounded-[5px] border-0 px-3 text-[12.5px] transition-colors duration-150 motion-reduce:transition-none ${
                        on ? "bg-surface font-medium text-ink shadow-[var(--shadow-control)]" : "bg-transparent text-ink-muted hover:text-ink"
                      } ${focusRing}`}
                    >
                      {opt.icon}
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {loadFailed && !items ? (
            <div className="mt-5 text-sm"><p role="alert">Couldn’t load your files.</p><Button onClick={() => void refresh()}>Try again</Button></div>
          ) : !items ? (
            viewMode === "list" ? (
              <PictureListSkeleton />
            ) : (
              <PictureGridSkeleton withControls />
            )
          ) : count === 0 ? (
            <p className="m-0 mt-10 max-w-[420px] text-[14px] leading-[22px] text-ink-muted">
              No files yet. Pictures and PDFs you add show up here.
            </p>
          ) : filtered.length === 0 && shownPdfs.length === 0 ? (
            <p className="m-0 mt-10 max-w-[420px] text-[14px] leading-[22px] text-ink-muted">
              {filter === "pdf" ? "No PDFs yet." : filter === "unused" ? "Every file is currently used in your writing." : "No files are used in your writing yet."}
            </p>
          ) : viewMode === "grid" ? (
            <PictureGrid className="mt-5">
              {gridItems.map(({ type, item }) => type === "pdf" ? (
                <PictureTile key={"pdf:" + item.id} id={item.id} preview={null} documentName={item.name}
                  label={"Open " + item.name} onClick={() => openPdf(item.id)} />
              ) : (
                <PictureTile
                  key={item.id}
                  id={item.id}
                  preview={item.preview}
                  wide={wide}
                  usedIn={item.usedIn ?? 0}
                  label={`Open picture added ${seasonOf(item.createdAt)} (${formatBytes(item.bytes)})`}
                  confirming={confirmDeleteId === item.id}
                  busy={deletingId === item.id}
                  onClick={() => openPicture(item.id)}
                  onRequestDelete={() => setConfirmDeleteId(item.id)}
                  onConfirmDelete={() => void deleteInline(item.id)}
                  onCancelDelete={() => setConfirmDeleteId(null)}
                />
              ))}
            </PictureGrid>
          ) : (
            <div className="mt-5 flex flex-col gap-6">
              {shownPdfs.length > 0 && <section aria-label="PDFs">
                <h2 className="m-0 mb-2 border-b border-line pb-1.5 text-[13px] font-medium text-ink-muted">PDFs</h2>
                {shownPdfs.map((item) => <MenuRow key={item.id} icon={<DocumentIcon size={20} />}
                  onClick={() => openPdf(item.id)}>
                  <span className="block truncate">{item.name}</span>
                  <span className="block text-xs text-ink-muted">{formatBytes(item.bytes)}</span>
                </MenuRow>)}
              </section>}
              {seasonGroups.map((group) => (
                <section key={group.label} aria-label={group.label}>
                  <h2 className="m-0 mb-2 border-b border-line pb-1.5 text-[13px] font-medium text-ink-muted">{group.label}</h2>
                  <div className="flex flex-col gap-1">
                    {group.items.map((item) => (
                      <PictureListRow
                        key={item.id}
                        item={item}
                        season={group.label}
                        confirming={confirmDeleteId === item.id}
                        busy={deletingId === item.id}
                        onOpen={() => openPicture(item.id)}
                        onRequestDelete={() => setConfirmDeleteId(item.id)}
                        onConfirmDelete={() => void deleteInline(item.id)}
                        onCancelDelete={() => setConfirmDeleteId(null)}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      </FadeScroll>

      {/* Beside the paper, on the ground: the ad slot at the bottom, as on All writing. */}
      {wide && import.meta.env.DEV && (
        <SideColumn>
          <div className="mt-auto w-full max-w-[300px] shrink-0 pt-6">
            <AdSlot />
          </div>
        </SideColumn>
      )}

      {activePdf && <LibraryPdfViewer key={activePdf.id} item={activePdf} userId={userId} wide={wide}
        onClose={closePdf} onOpenPiece={onOpenPiece} onDelete={() => deletePdf(activePdf.id)}
        onPrepare={(file) => { closePdf(); setPrepareFile(file); }} />}
      {prepareFile && <PrepareStudyPdf file={prepareFile} writer={userId} wide={wide}
        onClose={() => setPrepareFile(undefined)} onSave={() => { setPrepareFile(undefined); void refresh(); }} />}

      {open && (
        <PictureViewer
          picture={open}
          wide={wide}
          added={seasonOf(open.createdAt)}
          hasPrev={hasPrev}
          hasNext={hasNext}
          onPrev={() => hasPrev && stepPicture(filtered[openIndex - 1]!.id)}
          onNext={() => hasNext && stepPicture(filtered[openIndex + 1]!.id)}
          onClose={closePicture}
          // The picture's step stays in the history, so Back from the piece returns to it.
          onOpenPiece={onOpenPiece}
          onDeleted={() => {
            setAnnouncement("Picture deleted.");
            closePicture();
            void refresh();
          }}
        />
      )}
    </>
  );
}

function PictureListRow({
  item,
  season,
  confirming,
  busy,
  onOpen,
  onRequestDelete,
  onConfirmDelete,
  onCancelDelete
}: {
  item: PictureSummary;
  season: string;
  confirming: boolean;
  busy: boolean;
  onOpen: () => void;
  onRequestDelete: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
}) {
  const usedIn = item.usedIn ?? 0;
  const keepBtn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (confirming) keepBtn.current?.focus();
  }, [confirming]);

  const usageText = usedIn === 0 ? "Not in any piece" : usedIn === 1 ? "Used in 1 piece" : `Used in ${usedIn} pieces`;

  return (
    <div className="group -mx-3 flex items-center justify-between gap-3 rounded-md px-3 py-2 transition-colors duration-150 hover:bg-row-hover motion-reduce:transition-none">
      <button
        type="button"
        onClick={onOpen}
        className={`flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md border-0 bg-transparent p-0 text-left ${focusRing}`}
      >
        <span className="h-14 w-14 shrink-0 overflow-hidden rounded-md">
          <PictureThumb id={item.id} preview={item.preview} />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-[14px] font-medium text-ink">{usageText}</span>
          <span className="mt-0.5 block truncate text-[12.5px] text-ink-muted">
            Added {season} · {formatBytes(item.bytes)}
          </span>
        </span>
      </button>

      <ActionPill
        look="glass"
        placement="inline"
        shown={confirming || busy}
        actions={
          confirming
            ? []
            : [
                {
                  key: "delete",
                  label: "Delete picture",
                  icon: <TrashIcon size={15} />,
                  iconOnly: true,
                  tone: "danger",
                  ariaLabel: `Delete picture (${usageText.toLowerCase()})`,
                  title: "Delete picture",
                  onClick: onRequestDelete
                }
              ]
        }
        trailing={
          confirming ? (
            <div
              role="group"
              aria-label="Confirm delete picture"
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  onCancelDelete();
                }
              }}
              className="flex shrink-0 items-center gap-1"
            >
              <button
                type="button"
                disabled={busy}
                onClick={onConfirmDelete}
                className={`touch-44 h-7 cursor-pointer rounded-full border-0 bg-danger px-2.5 text-[12px] font-medium text-on-ink transition-opacity duration-150 hover:opacity-90 disabled:opacity-60 ${focusRing}`}
              >
                {busy ? "…" : "Delete?"}
              </button>
              <button
                ref={keepBtn}
                type="button"
                disabled={busy}
                onClick={onCancelDelete}
                className={`touch-44 h-7 cursor-pointer rounded-full border-0 bg-transparent px-2 text-[12px] text-ink-muted transition-colors duration-150 hover:bg-row-hover hover:text-ink ${focusRing}`}
              >
                Keep
              </button>
            </div>
          ) : undefined
        }
      />
    </div>
  );
}

function PictureViewer({
  picture,
  wide,
  added,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onClose,
  onOpenPiece,
  onDeleted
}: {
  picture: PictureSummary;
  wide: boolean;
  added: string;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  onOpenPiece: (id: string) => void;
  onDeleted: () => void;
}) {
  const url = usePicture(picture.id);
  const [uses, setUses] = useState<PictureUsesResponse["items"] | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  const [size, setSize] = useState<{ id: string; width: number; height: number } | null>(() => {
    const cached = cachedPictureDimensions(picture.id);
    return cached ? { id: picture.id, ...cached } : null;
  });

  useEffect(() => {
    setUses(null);
    setConfirming(false);
    let live = true;
    picturesApi.uses(picture.id).then(
      (res) => live && setUses(res.items),
      () => live && setUses([])
    );
    return () => {
      live = false;
    };
  }, [picture.id]);

  useEffect(() => {
    if (confirming) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (e.key === "ArrowLeft" && hasPrev) {
        e.preventDefault();
        onPrev();
      } else if (e.key === "ArrowRight" && hasNext) {
        e.preventDefault();
        onNext();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirming, hasPrev, hasNext, onPrev, onNext]);

  const remove = async () => {
    setDeleting(true);
    try {
      await picturesApi.remove(picture.id);
      forgetPicture(picture.id);
      onDeleted();
    } catch {
      // The app shows its one screen for a failure; the button is simply ready again.
      setDeleting(false);
    }
  };

  const download = () => {
    if (!url || url === "failed") return;
    const ext = picture.type === "image/webp" ? "webp" : "jpg";
    const link = document.createElement("a");
    link.href = url;
    link.download = `ink-picture-${picture.id.slice(0, 8)}.${ext}`;
    link.click();
  };

  const activeSize = size?.id === picture.id ? size : cachedPictureDimensions(picture.id);
  const usedIn = uses?.length ?? 0;
  const pieceName = (use: { title: string | null; firstLine: string }) => use.title ?? (use.firstLine || "Untitled");

  return (
    <Dialog title="Picture" wide={wide} onClose={onClose} className="h-[720px] w-[1040px]">
      <div className={`flex min-h-0 grow ${wide ? "flex-row" : "flex-col overflow-y-auto"}`}>
        <div
          onTouchStart={(e) => {
            const t = e.touches[0];
            swipeStart.current = t ? { x: t.clientX, y: t.clientY } : null;
          }}
          onTouchEnd={(e) => {
            const start = swipeStart.current;
            const end = e.changedTouches[0];
            swipeStart.current = null;
            if (!start || !end) return;
            const dx = end.clientX - start.x;
            const dy = end.clientY - start.y;
            if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy)) return;
            if (dx > 0 && hasPrev) onPrev();
            else if (dx < 0 && hasNext) onNext();
          }}
          className={`relative flex min-h-0 items-center justify-center overflow-hidden bg-ground p-6 ${wide ? "min-w-0 grow" : "min-h-[280px]"}`}
        >
          {url && url !== "failed" ? (
            <img
              src={url}
              alt=""
              onLoad={(e) => {
                const dims = { width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight };
                rememberPictureDimensions(picture.id, dims);
                setSize({ id: picture.id, ...dims });
              }}
              className="block max-h-full max-w-full rounded-md"
            />
          ) : url === "failed" ? (
            <span className="text-[13px] text-ink-muted">This picture couldn’t be loaded.</span>
          ) : (
            <div role="status" aria-label="Loading the picture" className="relative flex h-full max-h-[480px] w-full max-w-[360px] items-center justify-center overflow-hidden rounded-md bg-ground">
              {picture.preview && (
                <img src={picture.preview} alt="" aria-hidden="true" className="h-full w-full scale-110 object-cover blur-md" />
              )}
              <Loader delayMs={150} size={20} label="Loading the picture" className="relative" />
            </div>
          )}

          {(hasPrev || hasNext) && (
            <div className="pointer-events-none absolute inset-x-3 top-1/2 flex -translate-y-1/2 justify-between">
              <button
                type="button"
                disabled={!hasPrev}
                onClick={onPrev}
                aria-label="Previous picture"
                title="Previous picture (←)"
                className={`touch-44 pointer-events-auto flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-line-strong bg-surface/90 p-0 text-ink shadow-[var(--shadow-control)] backdrop-blur-sm transition-opacity duration-150 hover:bg-surface disabled:pointer-events-none disabled:opacity-0 ${focusRing}`}
              >
                <ChevronSideIcon size={16} dir="left" />
              </button>
              <button
                type="button"
                disabled={!hasNext}
                onClick={onNext}
                aria-label="Next picture"
                title="Next picture (→)"
                className={`touch-44 pointer-events-auto flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-line-strong bg-surface/90 p-0 text-ink shadow-[var(--shadow-control)] backdrop-blur-sm transition-opacity duration-150 hover:bg-surface disabled:pointer-events-none disabled:opacity-0 ${focusRing}`}
              >
                <ChevronSideIcon size={16} dir="right" />
              </button>
            </div>
          )}
        </div>

        <div className={`box-border flex shrink-0 flex-col gap-5 px-[var(--page-gutter)] py-5 wide:px-6 ${wide ? "w-[300px] border-l border-line" : ""}`}>
          <div className="text-[13px] leading-5 text-ink-muted">
            Added {added}
            <br />
            {activeSize ? `${activeSize.width} × ${activeSize.height} · ` : ""}
            {formatBytes(picture.bytes)}
          </div>
          <div>
            <div className="mb-1.5 text-[13px] text-ink-muted">Used in</div>
            {uses === null ? (
              <div role="status" aria-label="Finding where it's used" className="flex flex-col gap-2 pt-0.5">
                <Skeleton className="h-4 w-4/5" />
                <Skeleton className="h-4 w-3/5" />
              </div>
            ) : usedIn === 0 ? (
              <div className="text-[14px]">Not in any piece yet.</div>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {uses.map((use) => (
                  <li key={use.id}>
                    <a
                      href={`/p/${use.id}`}
                      onClick={(e) => {
                        e.preventDefault();
                        onOpenPiece(use.id);
                      }}
                      className={`touch-44 block truncate py-1.5 font-serif text-[16px] leading-6 text-accent no-underline hover:underline hover:underline-offset-4 ${focusRing}`}
                    >
                      {pieceName(use)}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="mt-auto">
            {confirming ? (
              <>
                <p className="m-0 mb-3 text-[14px] leading-[21px]">
                  {usedIn === 0
                    ? "Delete this picture? This can't be undone."
                    : usedIn === 1
                      ? `Delete this picture? It will also be taken out of “${pieceName(uses![0]!)}”. This can't be undone.`
                      : `Delete this picture? It will also be taken out of ${usedIn} pieces. This can't be undone.`}
                </p>
                <div className="flex gap-2">
                  <Button look="main" busy={deleting} onClick={() => void remove()} className="h-10 text-[14px]">
                    Delete
                  </Button>
                  <Button onClick={() => setConfirming(false)} disabled={deleting} className="h-10 text-[14px]">
                    Keep it
                  </Button>
                </div>
              </>
            ) : (
              <div className="flex items-center justify-between gap-3 border-t border-line pt-4">
                <button
                  type="button"
                  onClick={download}
                  disabled={!url || url === "failed"}
                  className={`touch-44 flex h-8 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-[13.5px] text-ink/75 transition-colors duration-150 hover:text-ink disabled:cursor-default disabled:opacity-40 motion-reduce:transition-none ${focusRing}`}
                >
                  <DownloadIcon size={15} />
                  Download
                </button>
                <button
                  type="button"
                  aria-label="Delete picture"
                  onClick={() => setConfirming(true)}
                  disabled={uses === null}
                  className={`touch-44 flex h-8 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-[13.5px] text-ink/75 transition-colors duration-150 hover:text-danger focus-visible:text-danger disabled:cursor-default disabled:opacity-40 motion-reduce:transition-none ${focusRing}`}
                >
                  <TrashIcon size={14} />
                  Delete
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </Dialog>
  );
}

function LibraryPdfViewer({ item, userId, wide, onClose, onOpenPiece, onDelete, onPrepare }: {
  item: DocumentItem;
  userId: string;
  wide: boolean;
  onClose: () => void;
  onOpenPiece: (id: string) => void;
  onDelete: () => Promise<boolean>;
  onPrepare: (file: File) => void;
}) {
  const [uses, setUses] = useState<PictureUsesResponse["items"] | null>(null);
  const [usesFailed, setUsesFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void documents.uses(userId, item.id, controller.signal).then(
      (result) => { if (!controller.signal.aborted) setUses(result.items); },
      () => { if (!controller.signal.aborted) setUsesFailed(true); }
    );
    return () => controller.abort();
  }, [userId, item.id]);
  const { file, url, error, retry } = useStoredPdf(userId, item.id);
  const [confirm, setConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const [page, setPage] = useState(1);
  const scroll = useRef<HTMLDivElement>(null);
  const pdf = usePdf(file ?? "");

  const changePage = (next: number) => {
    setPage(next);
    if (scroll.current) scroll.current.scrollTop = 0;
  };

  return <Dialog title={item.name} titleClassName="truncate" native wide={wide} onClose={onClose} className="h-[720px] w-[1040px]">
    <div className={`flex min-h-0 grow ${wide ? "flex-row" : "flex-col"}`}>
      <div ref={scroll} className="min-h-0 min-w-0 grow overflow-auto bg-ground p-4">
        {error ? <div className="mx-auto max-w-[640px] text-sm">
          <p role="alert">{error}</p>
          <Button onClick={retry}>Retry</Button>
        </div>
          : pdf.status === "error" ? <p role="alert">This PDF couldn’t be displayed.</p>
          : pdf.status === "loading" ? <ScreenLoader label="Opening PDF" className="min-h-36" />
          : <div className="mx-auto max-w-[640px]"><PdfPage document={pdf.document} number={page} /></div>}
      </div>
      <section aria-label="Used in" className={`shrink-0 overflow-auto px-4 py-3 ${wide ? "w-[240px] border-l border-line" : "max-h-32 border-t border-line"}`}>
        <h3 className="m-0 text-[13px] font-normal text-ink-muted">Used in</h3>
        {usesFailed ? <p role="status" className="my-1 text-sm">Couldn’t check where this PDF is used.</p>
          : uses === null ? <Loader label="Finding where this PDF is used" size={18} className="mt-2" />
          : uses.length === 0 ? <p className="my-1 text-sm">Not in any piece yet.</p>
          : <ul className="m-0 list-none p-0">
            {uses.map(({ id, title, firstLine }) => <li key={id}>
              <a href={`/p/${id}`} onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                onOpenPiece(id);
              }} className={`touch-44 block truncate rounded-sm py-1.5 font-serif text-base text-accent hover:underline ${focusRing}`}>
                {(title ?? firstLine) || "Untitled"}
              </a>
            </li>)}
          </ul>}
      </section>
    </div>
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-line p-2 font-sans text-sm">
      {confirm ? <>
        <span className="mr-auto">Delete this PDF from Files? It will also be unavailable in any Notes that use it.</span>
        {deleteFailed && <span role="alert">Couldn’t delete the PDF.</span>}
        <Button look="main" busy={deleting} onClick={() => {
          setDeleting(true);
          void onDelete().then((removed) => { setDeleting(false); setDeleteFailed(!removed); });
        }}>Delete</Button>
        <Button disabled={deleting} onClick={() => { setConfirm(false); setDeleteFailed(false); }}>Keep it</Button>
      </> : <>
        <div className="flex flex-1">
          {url && <a href={url} download={item.name} className={`flex min-h-11 items-center rounded-md px-2 text-accent underline ${focusRing}`}>Download</a>}
        </div>
        {pdf.status === "ready" && pdf.document.numPages > 1 &&
          <div className="flex shrink-0 items-center gap-1">
            <Button className="w-11 border-0! bg-transparent! px-0! disabled:opacity-35" disabled={page === 1} aria-label="Previous page" onClick={() => changePage(page - 1)}><ChevronSideIcon dir="left" /></Button>
            <span role="status" className="tabular-nums">{page} / {pdf.document.numPages}</span>
            <Button className="w-11 border-0! bg-transparent! px-0! disabled:opacity-35" disabled={page === pdf.document.numPages} aria-label="Next page" onClick={() => changePage(page + 1)}><ChevronSideIcon dir="right" /></Button>
          </div>}
        <div className="flex flex-1 justify-end">
          <details className="relative" onKeyDown={(event) => {
            if (event.key !== "Escape" || !event.currentTarget.open) return;
            event.stopPropagation();
            event.preventDefault();
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary")?.focus();
          }}>
            <summary tabIndex={0} className={`flex min-h-11 cursor-pointer list-none items-center rounded-md border border-line px-3 ${focusRing}`}>More</summary>
            <div className="absolute right-0 bottom-full z-10 mb-1 w-40 rounded-md border border-line bg-surface p-1 shadow-[var(--shadow-menu)]">
              {file && <MenuRow onClick={() => onPrepare(new File([file], item.name, { type: "application/pdf" }))}>Prepare a copy</MenuRow>}
              <MenuRow tone="danger" onClick={() => setConfirm(true)}>Delete PDF</MenuRow>
            </div>
          </details>
        </div>
      </>}
    </div>
  </Dialog>;
}
