import type { PictureSummary, PictureUsesResponse } from "@ink/schemas";
import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { pictures as picturesApi } from "../lib/api";
import {
  addPicture,
  cachedPictureDimensions,
  choosePictures,
  forgetPicture,
  formatBytes,
  ON_PICTURES_PAGE,
  PictureError,
  PICTURE_MESSAGES,
  rememberPictureDimensions,
  usePicture,
  usePictureList
} from "../lib/pictures";
import { parsePictureQuery, pictureAddress, PICTURES } from "../lib/route";
import { ActionPill } from "../ui/ActionPill";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { FadeScroll } from "../ui/FadeScroll";
import { Loader } from "../ui/Loader";
import { PictureGridSkeleton, PictureListSkeleton, Skeleton } from "../ui/Skeleton";
import { TrashIcon } from "../ui/TrashIcon";
import { AdSlot } from "./AdSlot";
import { ChevronSideIcon, DownloadIcon, GridIcon, ListIcon, MenuIcon, NoteIcon } from "./icons";
import { PictureThumb, PictureTile } from "./PictureTile";
import { SideColumn } from "./SideColumn";

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const VIEW_STORAGE_KEY = "ink:pictures-view";

type ViewMode = "grid" | "list";
type FilterMode = "all" | "used" | "unused";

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
export function PicturesPage({ wide, showMenuButton, onMenu, seasonOf, onOpenPiece }: Props) {
  const list = usePictureList();
  const pictureInAddress = () => parsePictureQuery(window.location.search);
  const [openId, setOpenId] = useState<string | null>(pictureInAddress);
  useEffect(() => {
    const onPop = () => setOpenId(pictureInAddress());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const open: PictureSummary | null = (openId && list.items?.find((p) => p.id === openId)) || null;
  useEffect(() => {
    if (!openId && new URLSearchParams(window.location.search).has("id")) window.history.replaceState(null, "", PICTURES);
    if (openId && list.items && !list.items.some((p) => p.id === openId)) {
      window.history.replaceState(null, "", PICTURES);
      setOpenId(null);
    }
  }, [openId, list.items]);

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
      window.history.replaceState(null, "", PICTURES);
      setOpenId(null);
    }
  };

  const [viewMode, setViewMode] = useState<ViewMode>(readViewMode);
  const [filter, setFilter] = useState<FilterMode>("all");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<{ current: number; total: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const [message, setMessage] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const changeView = (next: ViewMode) => {
    setViewMode(next);
    setConfirmDeleteId(null);
    writeViewMode(next);
  };

  const upload = async (files: File[]) => {
    if (!files.length) return;
    setMessage(null);
    setUploadProgress({ current: 1, total: files.length });
    let uploadedCount = 0;
    try {
      for (let i = 0; i < files.length; i++) {
        setUploadProgress({ current: i + 1, total: files.length });
        const added = await addPicture(files[i]!);
        await added.uploaded;
        uploadedCount++;
      }
      setAnnouncement(uploadedCount === 1 ? "Picture uploaded." : `${uploadedCount} pictures uploaded.`);
    } catch (err) {
      setMessage(err instanceof PictureError ? (ON_PICTURES_PAGE[err.problem] ?? err.message) : PICTURE_MESSAGES.failed);
    } finally {
      setUploadProgress(null);
      void list.refresh();
    }
  };

  const chooseAndUpload = async () => {
    const files = await choosePictures();
    if (files.length) await upload(files);
  };

  const isFileDrag = (e: DragEvent) => [...e.dataTransfer.types].includes("Files");
  const onDragEnter = (e: DragEvent) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragDepth.current++;
    setDragging(true);
  };
  const onDragOver = (e: DragEvent) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
  };
  const onDragLeave = (e: DragEvent) => {
    if (!isFileDrag(e)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };
  const onDrop = (e: DragEvent) => {
    dragDepth.current = 0;
    setDragging(false);
    const files = [...e.dataTransfer.files].filter((file) => file.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    void upload(files);
  };

  const deleteInline = async (id: string) => {
    setDeletingId(id);
    setMessage(null);
    try {
      await picturesApi.remove(id);
      forgetPicture(id);
      setConfirmDeleteId(null);
      setAnnouncement("Picture deleted.");
      void list.refresh();
    } catch {
      setMessage("Couldn’t delete that picture. Check your connection and try again.");
    } finally {
      setDeletingId(null);
    }
  };

  const items = list.items;
  const count = items?.length ?? 0;
  const usedCount = useMemo(() => (items ? items.filter((p) => (p.usedIn ?? 0) > 0).length : 0), [items]);
  const unusedCount = count - usedCount;
  const filtered = useMemo(() => {
    if (!items) return [];
    if (filter === "used") return items.filter((p) => (p.usedIn ?? 0) > 0);
    if (filter === "unused") return items.filter((p) => (p.usedIn ?? 0) === 0);
    return items;
  }, [items, filter]);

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
        <span className={`whitespace-nowrap ${showMenuButton ? "" : "pl-2.5"}`}>Pictures</span>
      </div>

      <FadeScroll
        onDragEnter={onDragEnter}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        className={`grow px-[var(--page-gutter)] transition-colors duration-150 ${dragging ? "bg-accent-soft/25 ring-2 ring-inset ring-accent/40" : ""} ${
          wide ? "pb-12" : "pb-10"
        }`}
      >
        <div className={`mx-auto max-w-[680px] ${wide ? "pt-7" : "pt-4"}`}>
          <div className="flex items-end justify-between gap-4">
            <div>
              <h1 className={`m-0 font-display font-normal ${wide ? "text-[30px] leading-9" : "text-[26px] leading-8"}`}>Your pictures</h1>
              {items ? (
                <div className="mt-1 text-[13px] text-ink-muted">
                  {count} {count === 1 ? "picture" : "pictures"}
                  {count > 0 && ` · ${formatBytes(list.totalBytes)}`}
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
            <div role="status" className="mt-4 rounded-md border border-dashed border-accent bg-surface px-4 py-3 text-[13px] text-accent">
              Drop pictures to upload
            </div>
          )}

          {message && (
            <p role="status" className="m-0 mt-4 flex items-center gap-2 text-[13px] leading-5 text-ink">
              <NoteIcon size={16} />
              {message}
            </p>
          )}

          {count > 0 && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <div role="group" aria-label="Filter pictures" className="flex flex-wrap gap-x-1.5 gap-y-2 text-[13px] leading-5">
                {(
                  [
                    { id: "all", label: "All", n: count },
                    { id: "used", label: "In writing", n: usedCount },
                    { id: "unused", label: "Unused", n: unusedCount }
                  ] as const
                ).map((opt) => {
                  const on = filter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => {
                        setFilter(opt.id);
                        setConfirmDeleteId(null);
                      }}
                      className={`touch-44 cursor-pointer rounded-full border-0 px-3 py-1.5 transition-colors duration-150 motion-reduce:transition-none ${
                        on ? "bg-surface-hover font-medium text-ink" : "bg-transparent text-ink-muted hover:bg-row-hover hover:text-ink"
                      } ${focusRing}`}
                    >
                      {opt.label}
                      <span className="ml-1.5 font-normal text-ink-muted">{opt.n}</span>
                    </button>
                  );
                })}
              </div>

              <div role="group" aria-label="View" className="flex items-center gap-1 rounded-md border border-line bg-sheet p-0.5">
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

          {!items ? (
            viewMode === "list" ? (
              <PictureListSkeleton />
            ) : (
              <PictureGridSkeleton withControls />
            )
          ) : count === 0 ? (
            <p className="m-0 mt-10 max-w-[420px] text-[14px] leading-[22px] text-ink-muted">
              No pictures yet. Covers and pictures you add to your writing show up here, and so does anything you upload.
            </p>
          ) : filtered.length === 0 ? (
            <p className="m-0 mt-10 max-w-[420px] text-[14px] leading-[22px] text-ink-muted">
              {filter === "unused" ? "Every picture is currently used in your writing." : "No pictures are used in your writing yet."}
            </p>
          ) : viewMode === "grid" ? (
            <div className="mt-5 grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-3">
              {filtered.map((item) => (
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
            </div>
          ) : (
            <div className="mt-5 flex flex-col gap-6">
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
            void list.refresh();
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
        shown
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
          className={`relative flex items-center justify-center bg-ground p-6 ${wide ? "min-w-0 grow" : "min-h-[280px]"}`}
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
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => void remove()}
                    className={`touch-44 h-10 cursor-pointer rounded-md border-0 bg-danger px-4 text-[14px] font-medium text-white transition-opacity duration-150 hover:opacity-90 disabled:opacity-60 ${focusRing}`}
                  >
                    {deleting ? "Deleting…" : "Delete"}
                  </button>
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
