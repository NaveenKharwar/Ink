import { useEffect, useRef, useState } from "react";
import { usePicture } from "../lib/pictures";
import { useNearScreen } from "../lib/useNearScreen";
import { Loader } from "../ui/Loader";
import { Skeleton } from "../ui/Skeleton";
import { TrashIcon } from "../ui/TrashIcon";

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/**
 * Lazy-loaded square thumbnail (blurred 16px preview underneath, 480px small copy faded in
 * when near the screen). Shared by Grid tiles and List rows.
 */
export function PictureThumb({
  id,
  preview,
  hoverScale = false
}: {
  id: string;
  preview: string | null;
  hoverScale?: boolean;
}) {
  const host = useRef<HTMLSpanElement>(null);
  const near = useNearScreen(host);
  const url = usePicture(near ? id : null, "small");
  const [loaded, setLoaded] = useState(false);
  const ready = url && url !== "failed";

  return (
    <span ref={host} className="relative block h-full w-full overflow-hidden bg-ground">
      {preview && (
        <img src={preview} alt="" aria-hidden="true" className="absolute inset-0 block h-full w-full scale-110 object-cover blur-md" />
      )}
      {ready && (
        <img
          src={url}
          alt=""
          draggable={false}
          decoding="async"
          onLoad={() => setLoaded(true)}
          className={`relative block h-full w-full object-cover transition-[opacity,scale] duration-300 motion-reduce:transition-none ${
            hoverScale ? "group-hover:scale-[1.03]" : ""
          } ${loaded ? "opacity-100" : "opacity-0"}`}
        />
      )}
      {!preview && !ready && (
        <span className="absolute inset-0 flex items-center justify-center text-[12px] text-ink-muted">
          {url === "failed" ? "Couldn’t load" : <Skeleton className="h-full w-full rounded-none" />}
        </span>
      )}
    </span>
  );
}

type Props = {
  id: string;
  /** The tiny preview (a data: URL), shown blurred until the small copy arrives. */
  preview: string | null;
  label: string;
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

  useEffect(() => {
    if (confirming) keepBtn.current?.focus();
  }, [confirming]);

  if (!onRequestDelete) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        className={`group relative aspect-square cursor-pointer overflow-hidden rounded-md border-0 bg-ground p-0 ${focusRing}`}
      >
        <PictureThumb id={id} preview={preview} hoverScale />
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
        <PictureThumb id={id} preview={preview} hoverScale={!confirming} />
      </button>

      {!confirming && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRequestDelete();
          }}
          aria-label={`Delete picture${usedIn > 0 ? ` (used in ${usedIn} ${usedIn === 1 ? "piece" : "pieces"})` : ""}`}
          title="Delete picture"
          className={`touch-44 absolute top-1.5 right-1.5 flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-line-strong bg-surface/90 p-0 text-ink/75 shadow-[var(--shadow-control)] backdrop-blur-sm transition-[opacity,color] duration-150 hover:text-danger focus-visible:opacity-100 focus-visible:text-danger [@media(hover:none)]:opacity-100 motion-reduce:transition-none ${
            wide ? "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100" : "opacity-100"
          } ${focusRing}`}
        >
          <TrashIcon size={14} />
        </button>
      )}

      {confirming && (
        <div
          role="alertdialog"
          aria-label="Confirm delete picture"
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
    </button>
  );
}
