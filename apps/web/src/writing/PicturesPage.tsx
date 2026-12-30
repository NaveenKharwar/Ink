import { type DocumentItem, type FileLibraryResponse, type PictureSummary, type PictureUsesResponse } from "@ink/schemas";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiError, documents, files as filesApi, pictures as picturesApi } from "../lib/api";
import { preparePdfUpload, PdfUploadError } from "../lib/pdfUpload";
import { forgetPdf, uploadPdf } from "../lib/pdfCache";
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
import { clearOverlayState, closeOverlayLocation, overlayHistoryState, pushLocation, replaceLocation, replaceUrl, useLocation } from "../lib/location";
import { FILES, parseFilesQuery, withFilesQuery, type FilesFilter } from "../lib/route";
import { ActionPill } from "../ui/ActionPill";
import { Button } from "../ui/Button";
import { FadeScroll } from "../ui/FadeScroll";
import { Loader, ScreenLoader } from "../ui/Loader";
import { PictureGridSkeleton, PictureListSkeleton, Skeleton } from "../ui/Skeleton";
import { TrashIcon } from "../ui/TrashIcon";
import { AdSlot } from "./AdSlot";
import { GridIcon, ListIcon, MenuIcon, NoteIcon } from "./icons";
import { PictureDropHint, PictureGrid, pictureDropHighlight, usePictureDrop } from "./PictureLibrary";
import { PictureThumb, PictureTile } from "./PictureTile";
import { useStoredPdf } from "../lib/useStoredPdf";
import { PdfPage, usePdf } from "./PdfPreview";
import { PdfTileThumbnail } from "./PdfTileThumbnail";
import { usePdfThumbnailCache, type PdfThumbnailCache } from "./pdfThumbnails";
import { PrepareStudyPdf } from "./PrepareStudyPdf";
import { SideColumn } from "./SideColumn";
import { FileViewer, FileViewerActions, FileViewerNavigation, fileUseName } from "./FileViewer";

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const VIEW_STORAGE_KEY = "ink:pictures-view";

type ViewMode = "grid" | "list";
type FilterMode = FilesFilter;
const isPdf = (file: File) => file.type === "application/pdf" || /\.pdf$/i.test(file.name);
const usageText = (count: number) => count === 0 ? "Not in any piece" : `Used in ${count} ${count === 1 ? "piece" : "pieces"}`;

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
  pdfThumbnails?: PdfThumbnailCache;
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
export function PicturesPage({ userId, pdfThumbnails, wide, showMenuButton, onMenu, seasonOf, onOpenPiece }: Props) {
  const thumbnailCache = usePdfThumbnailCache(userId, pdfThumbnails);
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
  const loc = useLocation();
  const filesQuery = useMemo(() => parseFilesQuery(loc.search), [loc.search]);
  const pdfId = filesQuery.pdfId;
  const pdfPage = filesQuery.page;
  const openId = filesQuery.pictureId;
  const filter = filesQuery.filter;
  const pdfs = library?.pdfs.items ?? [];
  const activePdf = pdfs.find(({ id }) => id === pdfId);
  const [prepareFile, setPrepareFile] = useState<File>();

  const items = library?.pictures.items;
  const open: PictureSummary | null = (openId && items?.find((p) => p.id === openId)) || null;
  useEffect(() => {
    if (loc.pathname !== "/pictures" && loc.pathname !== "/pictures/") return;
    replaceLocation(FILES + loc.search, window.history.state);
  }, [loc.pathname, loc.search]);
  useEffect(() => {
    const params = new URLSearchParams(loc.search);
    if (!params.has("pdf")) return;
    if (!pdfId) {
      replaceLocation(FILES + withFilesQuery(loc.search, { pdfId: null, page: 1 }), clearOverlayState(window.history.state, "files-pdf"));
      return;
    }
    if (!library || activePdf) return;
    replaceLocation(FILES + withFilesQuery(loc.search, { pdfId: null, page: 1 }), clearOverlayState(window.history.state, "files-pdf"));
  }, [library, activePdf, pdfId, loc.search]);
  const openPdf = (id: string) => {
    pushLocation(FILES + withFilesQuery(window.location.search, { pdfId: id, pictureId: null, page: 1 }), overlayHistoryState("files-pdf", id));
  };
  const closePdf = () => {
    const fallback = FILES + withFilesQuery(window.location.search, { pdfId: null, page: 1 });
    closeOverlayLocation("files-pdf", fallback, pdfId ?? undefined);
  };
  const changePdfPage = useCallback((id: string, nextPage: number) => {
    if (parseFilesQuery(window.location.search).pdfId !== id) return;
    replaceUrl(FILES + withFilesQuery(window.location.search, { pdfId: id, page: nextPage }));
  }, []);
  useEffect(() => {
    const params = new URLSearchParams(loc.search);
    if (!params.has("id")) return;
    if (!openId) {
      replaceLocation(FILES + withFilesQuery(loc.search, { pictureId: null }), clearOverlayState(window.history.state, "files-picture"));
      return;
    }
    if (items && !items.some((p) => p.id === openId)) {
      replaceLocation(FILES + withFilesQuery(loc.search, { pictureId: null }), clearOverlayState(window.history.state, "files-picture"));
    }
  }, [openId, items, loc.search]);

  const openPicture = (id: string) => {
    pushLocation(FILES + withFilesQuery(window.location.search, { pictureId: id, pdfId: null, page: 1 }), overlayHistoryState("files-picture", id));
  };
  const stepPicture = (id: string) => {
    const nextState = window.history.state && typeof window.history.state === "object" && (window.history.state as { inkOverlay?: string }).inkOverlay === "files-picture"
      ? overlayHistoryState("files-picture", id)
      : window.history.state;
    replaceLocation(FILES + withFilesQuery(window.location.search, { pictureId: id, pdfId: null, page: 1 }), nextState);
  };
  const closePicture = () => {
    const fallback = FILES + withFilesQuery(window.location.search, { pictureId: null });
    closeOverlayLocation("files-picture", fallback, openId ?? undefined);
  };

  const [viewMode, setViewMode] = useState<ViewMode>(readViewMode);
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
    setUploadProgress({ current: 1, total: files.length });
    let uploadedCount = 0;
    try {
      for (let i = 0; i < files.length; i++) {
        setUploadProgress({ current: i + 1, total: files.length });
        const file = files[i]!;
        if (isPdf(file)) {
          try {
            const prepared = await preparePdfUpload(file);
            await uploadPdf(userId, prepared.item, prepared.file);
            void thumbnailCache.load(prepared.item.id, prepared.file).catch(() => undefined);
          } catch (error) {
            if (!(error instanceof PdfUploadError)) throw error;
            setMessage(error.message);
            break;
          }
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
      await Promise.all([thumbnailCache.forget(id), forgetPdf(userId, id)]);
      if (pdfId === id) closePdf();
      setAnnouncement("PDF deleted.");
      await refresh();
      return true;
    } catch {
      setMessage("Couldn’t delete that PDF. Try again.");
      return false;
    }
  };

  const deletePdfInline = async (id: string) => {
    setDeletingId(`pdf:${id}`);
    try {
      if (await deletePdf(id)) setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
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
    replaceUrl(FILES + withFilesQuery(window.location.search, { filter: next }));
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
                <PictureTile key={"pdf:" + item.id} id={item.id} preview={null} kind="PDF"
                  thumbnail={<PdfTileThumbnail cache={thumbnailCache} id={item.id} />}
                  label={"Open " + item.name} wide={wide} usedIn={item.usedIn ?? 0}
                  confirming={confirmDeleteId === `pdf:${item.id}`} busy={deletingId === `pdf:${item.id}`}
                  onClick={() => openPdf(item.id)}
                  onRequestDelete={() => setConfirmDeleteId(`pdf:${item.id}`)}
                  onConfirmDelete={() => void deletePdfInline(item.id)}
                  onCancelDelete={() => setConfirmDeleteId(null)}
                />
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
                <div className="flex flex-col gap-1">
                  {shownPdfs.map((item) => <FileListRow key={item.id}
                    title={usageText(item.usedIn ?? 0)}
                    openLabel={`Open ${item.name}`}
                    deleteLabel={`Delete ${item.name} (${usageText(item.usedIn ?? 0).toLowerCase()})`}
                    kind="PDF"
                    metadata={`Added ${seasonOf(item.createdAt)} · ${formatBytes(item.bytes)}`}
                    thumbnail={<PdfTileThumbnail cache={thumbnailCache} id={item.id} compact />}
                    confirming={confirmDeleteId === `pdf:${item.id}`}
                    busy={deletingId === `pdf:${item.id}`}
                    onOpen={() => openPdf(item.id)}
                    onRequestDelete={() => setConfirmDeleteId(`pdf:${item.id}`)}
                    onConfirmDelete={() => void deletePdfInline(item.id)}
                    onCancelDelete={() => setConfirmDeleteId(null)}
                  />)}
                </div>
              </section>}
              {seasonGroups.map((group) => (
                <section key={group.label} aria-label={group.label}>
                  <h2 className="m-0 mb-2 border-b border-line pb-1.5 text-[13px] font-medium text-ink-muted">{group.label}</h2>
                  <div className="flex flex-col gap-1">
                    {group.items.map((item) => (
                      <FileListRow
                        key={item.id}
                        title={usageText(item.usedIn ?? 0)}
                        deleteLabel={`Delete picture (${usageText(item.usedIn ?? 0).toLowerCase()})`}
                        kind="picture"
                        metadata={`Added ${group.label} · ${formatBytes(item.bytes)}`}
                        thumbnail={<PictureThumb id={item.id} preview={item.preview} tagged compact />}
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

      {activePdf && <LibraryPdfViewer key={activePdf.id} item={activePdf} userId={userId} wide={wide} added={seasonOf(activePdf.createdAt)}
        page={pdfPage} onPage={(next) => changePdfPage(activePdf.id, next)}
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

function FileListRow({
  title,
  openLabel,
  deleteLabel,
  kind,
  metadata,
  thumbnail,
  confirming,
  busy,
  onOpen,
  onRequestDelete,
  onConfirmDelete,
  onCancelDelete
}: {
  title: string;
  openLabel?: string;
  deleteLabel: string;
  kind: "PDF" | "picture";
  metadata: string;
  thumbnail: ReactNode;
  confirming: boolean;
  busy: boolean;
  onOpen: () => void;
  onRequestDelete: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
}) {
  const keepBtn = useRef<HTMLButtonElement>(null);
  const openBtn = useRef<HTMLButtonElement>(null);
  const deleteAction = `Delete ${kind}`;
  const cancelDelete = () => {
    onCancelDelete();
    openBtn.current?.focus();
  };

  useEffect(() => {
    if (confirming) keepBtn.current?.focus();
  }, [confirming]);

  return (
    <div className="group -mx-3 flex items-center justify-between gap-3 rounded-md px-3 py-2 transition-colors duration-150 hover:bg-row-hover motion-reduce:transition-none">
      <Button
        ref={openBtn}
        aria-label={openLabel}
        onClick={onOpen}
        className="h-auto! min-w-0 flex-1 border-0! bg-transparent! p-0! text-left [&>span]:flex [&>span]:items-center [&>span]:gap-3"
      >
        <span className="size-14 shrink-0 overflow-hidden rounded-md">{thumbnail}</span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-ink">{title}</span>
          <span className="mt-0.5 block truncate text-[12.5px] font-normal text-ink-muted">{metadata}</span>
        </span>
      </Button>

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
                  label: deleteAction,
                  icon: <TrashIcon size={15} />,
                  iconOnly: true,
                  tone: "danger",
                  ariaLabel: deleteLabel,
                  title: deleteAction,
                  onClick: onRequestDelete
                }
              ]
        }
        trailing={
          confirming ? (
            <div
              role="group"
              aria-label={`Confirm delete ${kind}`}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  if (!busy) cancelDelete();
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
                onClick={cancelDelete}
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

  const activeSize = size?.id === picture.id ? size : cachedPictureDimensions(picture.id);
  const usedIn = uses?.length ?? 0;
  const confirmation = usedIn === 0
    ? "Delete this picture? This can't be undone."
    : usedIn === 1
      ? `Delete this picture? It will also be taken out of “${fileUseName(uses![0]!)}”. This can't be undone.`
      : `Delete this picture? It will also be taken out of ${usedIn} pieces. This can't be undone.`;
  const extension = picture.type === "image/webp" ? "webp" : "jpg";

  return (
    <FileViewer
      title="Picture"
      wide={wide}
      onClose={onClose}
      uses={uses}
      onOpenPiece={onOpenPiece}
      metadata={<>Added {added}<br />{activeSize ? `${activeSize.width} × ${activeSize.height} · ` : ""}{formatBytes(picture.bytes)}</>}
      preview={
        <div
          onTouchStart={(event) => {
            const touch = event.touches[0];
            swipeStart.current = touch ? { x: touch.clientX, y: touch.clientY } : null;
          }}
          onTouchEnd={(event) => {
            const start = swipeStart.current;
            const end = event.changedTouches[0];
            swipeStart.current = null;
            if (!start || !end) return;
            const dx = end.clientX - start.x;
            const dy = end.clientY - start.y;
            if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy)) return;
            if (dx > 0 && hasPrev) onPrev();
            else if (dx < 0 && hasNext) onNext();
          }}
          className="absolute inset-0 flex items-center justify-center overflow-hidden p-6"
        >
          {url && url !== "failed" ? (
            <img
              src={url}
              alt=""
              onLoad={(event) => {
                const dims = { width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight };
                rememberPictureDimensions(picture.id, dims);
                setSize({ id: picture.id, ...dims });
              }}
              className="block max-h-full max-w-full rounded-md"
            />
          ) : url === "failed" ? (
            <span className="text-[13px] text-ink-muted">This picture couldn’t be loaded.</span>
          ) : (
            <div className="relative flex h-full max-h-[480px] w-full max-w-[360px] items-center justify-center overflow-hidden rounded-md bg-ground">
              {picture.preview && (
                <img src={picture.preview} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full scale-110 object-cover blur-md" />
              )}
              <Loader delayMs={150} size={20} label="Loading the picture" className="relative" />
            </div>
          )}
          <FileViewerNavigation label="picture" previous={hasPrev ? onPrev : undefined} next={hasNext ? onNext : undefined} keyboard />
        </div>
      }
    >
      <FileViewerActions kind="picture"
        download={url && url !== "failed" ? { url, name: `ink-picture-${picture.id.slice(0, 8)}.${extension}` } : undefined}
        onRequestDelete={() => setConfirming(true)} deleteDisabled={uses === null}
        confirmation={confirming ? confirmation : undefined} deleting={deleting}
        onDelete={() => void remove()} onCancel={() => setConfirming(false)}
      />
    </FileViewer>
  );
}

function LibraryPdfViewer({ item, userId, wide, added, page, onPage, onClose, onOpenPiece, onDelete, onPrepare }: {
  item: DocumentItem;
  userId: string;
  wide: boolean;
  added: string;
  page: number;
  onPage: (page: number) => void;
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
  const scroll = useRef<HTMLDivElement>(null);
  const pdf = usePdf(file ?? "");
  const pageCount = pdf.status === "ready" ? pdf.document.numPages : 0;
  const safePage = pageCount > 0 ? Math.min(Math.max(1, page), pageCount) : 1;
  const onPageRef = useRef(onPage);
  onPageRef.current = onPage;

  useEffect(() => {
    if (pageCount > 0 && page !== safePage) onPageRef.current(safePage);
  }, [pageCount, page, safePage]);

  const changePage = (next: number) => {
    onPage(next);
    if (scroll.current) scroll.current.scrollTop = 0;
  };

  const remove = async () => {
    setDeleting(true);
    setDeleteFailed(false);
    const removed = await onDelete();
    setDeleting(false);
    setDeleteFailed(!removed);
  };

  return <FileViewer
    title={item.name}
    wide={wide}
    native
    onClose={onClose}
    uses={uses}
    usesError={usesFailed ? "Couldn’t check where this PDF is used." : undefined}
    onOpenPiece={onOpenPiece}
    metadata={<>Added {added}<br />{formatBytes(item.bytes)}</>}
    preview={<>
      <div ref={scroll} role="region" aria-label="PDF page" tabIndex={0}
        className={`absolute inset-0 overflow-auto p-6 ${pageCount > 1 ? "pb-12" : ""} ${focusRing} focus-visible:outline-offset-[-3px]`}>
        {error ? <div className="mx-auto max-w-[640px] text-sm">
          <p role="alert">{error}</p>
          <Button onClick={retry}>Retry</Button>
        </div>
          : pdf.status === "error" ? <p role="alert">This PDF couldn’t be displayed.</p>
          : pdf.status === "loading" ? <ScreenLoader label="Opening PDF" className="min-h-full" />
          : <div className="mx-auto flex min-h-full max-w-[640px] flex-col justify-center"><PdfPage document={pdf.document} number={safePage} /></div>}
      </div>
      <FileViewerNavigation label="page"
        previous={safePage > 1 ? () => changePage(safePage - 1) : undefined}
        next={safePage < pageCount ? () => changePage(safePage + 1) : undefined}
      />
      {pageCount > 1 && <div role="status" className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-line bg-surface px-3 py-1 text-xs text-ink tabular-nums">
        {safePage} of {pageCount}
      </div>}
    </>}
  >
    <FileViewerActions kind="PDF" prepareAbove={wide} download={url ? { url, name: item.name } : undefined}
      onPrepare={file ? () => onPrepare(new File([file], item.name, { type: "application/pdf" })) : undefined}
      onRequestDelete={() => setConfirm(true)}
      confirmation={confirm ? "Delete this PDF from Files? It will also be unavailable in any Notes that use it." : undefined}
      deleteError={deleteFailed ? "Couldn’t delete the PDF." : undefined} deleting={deleting}
      onDelete={() => void remove()} onCancel={() => { setConfirm(false); setDeleteFailed(false); }}
    />
  </FileViewer>;
}
