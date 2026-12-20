import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { usePicture } from "../lib/pictures";
import { useNearScreen } from "../lib/useNearScreen";
import { ActionPill } from "../ui/ActionPill";
import { Loader } from "../ui/Loader";
import { Skeleton } from "../ui/Skeleton";
import { TrashIcon } from "../ui/TrashIcon";
import { DocumentIcon, PictureIcon } from "./icons";

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

type FileKind = "picture" | "PDF";

export function FileThumbnail({ host, source, preview, fallback, hoverScale, kind, compact }: {
  host: Ref<HTMLSpanElement>;
  source?: string | null;
  preview?: string | null;
  fallback: ReactNode;
  hoverScale?: boolean;
  kind?: FileKind;
  compact?: boolean;
}) {
  const [loadedSource, setLoadedSource] = useState<string>();
  return (
    <span ref={host} aria-hidden="true" className="relative block size-full overflow-hidden bg-ground">
      {preview && <img src={preview} alt="" className="absolute inset-0 block size-full scale-110 object-cover blur-md" />}
      {source && (
        <img
          src={source}
          alt=""
          draggable={false}
          decoding="async"
          onLoad={() => setLoadedSource(source)}
          className={`relative block size-full object-cover transition-[opacity,scale] duration-300 motion-reduce:transition-none ${kind === "PDF" ? "object-top" : ""} ${hoverScale ? "group-hover:scale-[1.03]" : ""} ${loadedSource === source ? "opacity-100" : "opacity-0"}`}
        />
      )}
      {!preview && (!source || loadedSource !== source) && (
        <span className="absolute inset-0 flex items-center justify-center text-xs text-ink-muted">{fallback}</span>
      )}
      {kind && <span title={kind === "PDF" ? "PDF" : "Picture"}
        className={`pointer-events-none absolute grid place-items-center rounded border border-line-strong bg-surface/95 text-ink ${compact ? "top-0.5 left-0.5 size-[18px]" : "top-1.5 left-1.5 size-7"}`}>
        {kind === "PDF" ? <DocumentIcon size={compact ? 11 : 15} /> : <PictureIcon size={compact ? 11 : 15} />}
      </span>}
    </span>
  );
}

export function PictureThumb({ id, preview, hoverScale, tagged, compact }: {
  id: string;
  preview: string | null;
  hoverScale?: boolean;
  tagged?: boolean;
  compact?: boolean;
}) {
  const host = useRef<HTMLSpanElement>(null);
  const near = useNearScreen(host);
  const url = usePicture(near ? id : null, "small");
  return <FileThumbnail host={host} source={url === "failed" ? undefined : url} preview={preview}
    fallback={url === "failed" ? "Couldn’t load" : <Skeleton className="h-full w-full rounded-none" />}
    hoverScale={hoverScale} kind={tagged ? "picture" : undefined} compact={compact} />;
}

type Props = {
  id: string;
  /** The tiny preview (a data: URL), shown blurred until the small copy arrives. */
  preview: string | null;
  label: string;
  thumbnail?: ReactNode;
  kind?: FileKind;
  onClick: () => void;
  /** When provided (Pictures page), renders a sibling quick-delete button and inline confirmation. */
  wide?: boolean;
  usedIn?: number;
  confirming?: boolean;
  busy?: boolean;
  onRequestDelete?: () => void;
  onConfirmDelete?: () => void;
  onCancelDelete?: () => void;
};

// One square picture in a grid (the Pictures page, the picker). Loads its small copy near the
// screen and never nests interactive elements inside the main button.
export function PictureTile({
  id,
  preview,
  label,
  thumbnail,
  kind = "picture",
  onClick,
  wide = true,
  usedIn = 0,
  confirming = false,
  busy = false,
  onRequestDelete,
  onConfirmDelete,
  onCancelDelete
}: Props) {
  const keepBtn = useRef<HTMLButtonElement>(null);
  const deleteLabel = `Delete ${kind}`;

  useEffect(() => {
    if (confirming) keepBtn.current?.focus();
  }, [confirming]);

  const thumb = thumbnail ?? <PictureThumb id={id} preview={preview} hoverScale={!confirming} tagged={Boolean(onRequestDelete)} />;

  if (!onRequestDelete) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        disabled={busy}
        className={`group relative aspect-square cursor-pointer overflow-hidden rounded-md border-0 bg-ground p-0 ${focusRing}`}
      >
        {thumb}
      </button>
    );
  }

  return (
    <div className="group relative aspect-square overflow-hidden rounded-md bg-ground">
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        disabled={confirming || busy}
        className={`relative block h-full w-full cursor-pointer border-0 bg-transparent p-0 ${focusRing}`}
      >
        {thumb}
      </button>

      {!confirming && (
        <ActionPill
          look="chip"
          placement="corner"
          shown={!wide}
          className="!top-1.5 !right-1.5"
          actions={[
            {
              key: "delete",
              label: deleteLabel,
              icon: <TrashIcon size={14} />,
              iconOnly: true,
              tone: "danger",
              ariaLabel: `${deleteLabel}${usedIn > 0 ? ` (used in ${usedIn} ${usedIn === 1 ? "piece" : "pieces"})` : ""}`,
              title: deleteLabel,
              onClick: onRequestDelete
            }
          ]}
        />
      )}

      {confirming && (
        <div
          role="alertdialog"
          aria-label={`Confirm delete ${kind}`}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              onCancelDelete?.();
            }
          }}
          className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-surface/95 p-2.5 text-center backdrop-blur-sm"
        >
          <div className="text-[12px] leading-4 font-medium text-ink">
            Delete?
            {usedIn > 0 && (
              <span className="mt-0.5 block font-normal text-ink-muted">
                In {usedIn} {usedIn === 1 ? "piece" : "pieces"}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onConfirmDelete}
              className={`touch-44 h-8 cursor-pointer rounded-md border-0 bg-danger px-2.5 text-[12px] font-medium text-white transition-opacity duration-150 hover:opacity-90 disabled:opacity-60 ${focusRing}`}
            >
              {busy ? "…" : "Delete"}
            </button>
            <button
              ref={keepBtn}
              type="button"
              disabled={busy}
              onClick={onCancelDelete}
              className={`touch-44 h-8 cursor-pointer rounded-md border border-line-strong bg-surface px-2.5 text-[12px] font-medium text-ink transition-colors duration-150 hover:bg-row-hover ${focusRing}`}
            >
              Keep
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// The dashed first tile: add a new picture from the device.
export function UploadTile({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className={`flex aspect-square cursor-pointer flex-col items-center justify-center gap-2 rounded-md border border-dashed border-line-strong bg-transparent p-0 font-sans text-[13px] text-ink-muted transition-colors duration-150 hover:border-ink hover:text-ink disabled:cursor-default motion-reduce:transition-none ${focusRing}`}
    >
      {busy ? (
        <Loader size={16} label="Adding the picture" />
      ) : (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 16V4M7 9l5-5 5 5M5 20h14" />
        </svg>
      )}
      {busy ? "Adding…" : "Upload a picture"}
      {!busy && <span aria-hidden="true" className="hidden text-[12px] wide:block">or drop one here</span>}
    </button>
  );
}
