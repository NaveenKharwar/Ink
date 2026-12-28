import type { CoverStyle, PieceCover } from "@ink/schemas";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { COVER_ASPECT, coverLayout } from "../lib/coverLayout";
import { COVER_STYLES, CURVE_MASK, DECKLED_MASK } from "../lib/coverStyle";
import { cachedPictureDimensions, cachedPicturePreview, rememberPictureDimensions, usePicture } from "../lib/pictures";
import { ActionChip } from "../ui/ActionPill";
import { ConfirmRemoveContent } from "../ui/ConfirmRemoveContent";
import { ConfirmRemoveDialog } from "../ui/ConfirmRemoveDialog";
import { getRemoveConfirmation } from "../ui/removeConfirmation";
import { Loader } from "../ui/Loader";
import { PictureOptions } from "../ui/PictureOptions";
import { TrashIcon } from "../ui/TrashIcon";
import { useTouchReveal } from "../ui/useTouchReveal";
import { PictureIcon } from "./icons";
import { PicturePicker } from "./PicturePicker";

type Props = {
  cover: PieceCover | null;
  onCover: (cover: PieceCover | null) => void;
  defaultStyle: CoverStyle;
  wide: boolean;
  focusMode?: boolean;
};

type Picking = { start?: PieceCover } | null;

/**
 * The piece's cover (see PieceCover in the design system): one of the writer's own pictures
 * across the top of the paper, or the quiet "Add a cover" line when there is none.
 * Add a cover and Change open the picker (upload, or one of your pictures, then crop);
 * Crop reopens the crop; Frame sets this piece's own cover style (or uses the Profile default).
 */
export function Cover({ cover, onCover, defaultStyle, wide, focusMode = false }: Props) {
  const [picking, setPicking] = useState<Picking>(null);
  const [framing, setFraming] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const activeStyle: CoverStyle = cover?.style ?? defaultStyle;
  const removeCopy = getRemoveConfirmation("cover");
  const frameMenu = useRef<HTMLDivElement>(null);
  const confirmPopover = useRef<HTMLDivElement>(null);
  const coverRoot = useRef<HTMLDivElement>(null);
  const touchReveal = useTouchReveal(coverRoot, !focusMode);

  useEffect(() => {
    if (!framing && !confirmRemove) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (framing && !frameMenu.current?.contains(target) && !coverRoot.current?.contains(target)) setFraming(false);
      if (wide && confirmRemove && !confirmPopover.current?.contains(target) && !coverRoot.current?.contains(target)) setConfirmRemove(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setFraming(false);
        if (wide) setConfirmRemove(false);
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [framing, confirmRemove, wide]);

  const picker = picking && (
    <PicturePicker
      wide={wide}
      purpose="cover"
      start={picking.start}
      onClose={() => setPicking(null)}
      onPick={(id, crop) => {
        if (crop) {
          const preview = cachedPicturePreview(id) ?? (cover?.id === id ? cover.preview : undefined);
          onCover({
            id,
            crop,
            ...(cover?.style ? { style: cover.style } : {}),
            ...(preview ? { preview } : {})
          });
        }
        setPicking(null);
        touchReveal.setRevealed(false);
      }}
    />
  );

  if (!cover) {
    if (focusMode) return null;
    return (
      <div className="px-8 pt-4 wide:px-[var(--page-gutter)] wide:pt-8">
        <div className="mx-auto max-w-[640px] wide:pl-11">
          <button
            type="button"
            onClick={() => setPicking({})}
            className="touch-44 -ml-0.5 inline-flex h-8 cursor-pointer items-center gap-2 border-0 bg-transparent p-0 font-sans text-[13px] text-ink-muted transition-colors duration-150 hover:text-ink focus-visible:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
          >
            <PictureIcon />
            Add a cover
          </button>
        </div>
        {picker}
      </div>
    );
  }

  const setPieceStyle = (next: CoverStyle | "default") => {
    setFraming(false);
    touchReveal.setRevealed(false);
    if (next === "default") {
      const { style: _, ...rest } = cover;
      onCover(rest);
    } else {
      onCover({ ...cover, style: next });
    }
  };

  return (
    <CoverBand cover={cover} coverStyle={activeStyle} rootRef={coverRoot} pointerProps={touchReveal.pointerProps}>
      {!focusMode && (
        <>
          <PictureOptions
            shown={touchReveal.revealed || framing || (wide && confirmRemove)}
            options={[
              { label: "Change", onClick: () => { setFraming(false); setConfirmRemove(false); setPicking({}); } },
              { label: "Crop", onClick: () => { setFraming(false); setConfirmRemove(false); setPicking({ start: cover }); } },
              { label: "Style", onClick: () => { setConfirmRemove(false); setFraming((f) => !f); } },
              {
                label: "Remove",
                icon: <TrashIcon size={14} />,
                tone: "danger",
                onClick: () => {
                  setFraming(false);
                  touchReveal.setRevealed(false);
                  setConfirmRemove(true);
                }
              }
            ]}
          />
          {framing && (
            <ActionChip
              ref={frameMenu}
              role="listbox"
              aria-label="Cover style for this piece"
              className="action-chip-panel absolute top-12 right-3 z-30 flex min-w-[164px] flex-col"
            >
              {[
                { value: "default" as const, label: `Default (${COVER_STYLES.find((s) => s.value === defaultStyle)?.label})` },
                ...COVER_STYLES.filter((s) => s.value !== defaultStyle)
              ].map((opt) => {
                const selected = opt.value === "default" ? !cover.style || cover.style === defaultStyle : cover.style === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={(e) => {
                      e.stopPropagation();
                      setPieceStyle(opt.value);
                    }}
                    className="action-chip-choice flex w-full cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 text-left"
                  >
                    <span className="truncate">{opt.label}</span>
                    {selected && (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
                        <path d="M5 12.5l4.5 4.5L19 7.5" />
                      </svg>
                    )}
                  </button>
                );
              })}
            </ActionChip>
          )}
          {wide && confirmRemove && (
            <ActionChip
              ref={confirmPopover}
              role="alertdialog"
              aria-label={removeCopy.title}
              onMouseDown={(event) => event.preventDefault()}
              className="action-chip-panel confirm-remove-popover absolute top-12 right-3 z-30 w-[min(248px,calc(100%-24px))]"
            >
              <ConfirmRemoveContent
                copy={removeCopy}
                variant="popover"
                showHeader
                onCancel={() => setConfirmRemove(false)}
                onConfirm={() => { setConfirmRemove(false); onCover(null); }}
              />
            </ActionChip>
          )}
        </>
      )}
      {picker}
      {!wide && confirmRemove && (
        <ConfirmRemoveDialog
          copy={removeCopy}
          onCancel={() => setConfirmRemove(false)}
          onConfirm={() => {
            setConfirmRemove(false);
            onCover(null);
          }}
        />
      )}
    </CoverBand>
  );
}

// The picture itself, placed so the writer's crop shows (lib/coverLayout.ts) in this piece's or the device's cover style.
function CoverBand({ cover, coverStyle, rootRef, pointerProps, children }: {
  cover: PieceCover;
  coverStyle: CoverStyle;
  rootRef: React.RefObject<HTMLDivElement | null>;
  pointerProps: Pick<React.HTMLAttributes<HTMLDivElement>, "onPointerDown" | "onPointerCancel" | "onPointerUp">;
  children: ReactNode;
}) {
  const url = usePicture(cover.id);
  const [natural, setNatural] = useState<{ id: string; width: number; height: number } | null>(() => {
    const cached = cachedPictureDimensions(cover.id);
    return cached ? { id: cover.id, ...cached } : null;
  });

  const activeNatural = natural?.id === cover.id ? natural : cachedPictureDimensions(cover.id);
  const at = activeNatural ? coverLayout(activeNatural, cover.crop) : null;
  const aspectRatio = at?.aspectRatio ?? COVER_ASPECT;
  const imageStyle = at ? { width: at.width, height: at.height, left: at.left, top: at.top } : undefined;
  const loaded = Boolean(at && url && url !== "failed");
  const mounted = coverStyle === "mounted";
  const maskStyle: React.CSSProperties | undefined =
    coverStyle === "curve"
      ? { WebkitMaskImage: CURVE_MASK, maskImage: CURVE_MASK, WebkitMaskSize: "100% 100%", maskSize: "100% 100%" }
      : coverStyle === "deckled"
        ? { WebkitMaskImage: DECKLED_MASK, maskImage: DECKLED_MASK, WebkitMaskSize: "100% 100%", maskSize: "100% 100%" }
        : undefined;

  return (
    <div className={mounted ? "px-[var(--page-gutter)] pt-2" : undefined}>
      <div ref={rootRef} className={`group relative w-full${mounted ? " mx-auto max-w-[640px]" : ""}`}>
        <div
          data-testid="piece-cover"
          {...pointerProps}
          style={{ ...maskStyle, aspectRatio }}
          className={`relative w-full overflow-hidden${mounted ? " rounded-panel" : ""}`}
        >
          {!loaded && (
            <div className="absolute inset-0 flex items-center justify-center">
              {url === "failed" ? (
                <span className="font-sans text-[13px] text-ink-muted">This picture couldn’t be loaded.</span>
              ) : (
                <>
                  {(cover.preview ?? cachedPicturePreview(cover.id)) && (
                    <img
                      src={(cover.preview ?? cachedPicturePreview(cover.id))!}
                      alt=""
                      aria-hidden="true"
                      className="pointer-events-none absolute block max-w-none blur-md"
                      style={imageStyle ?? { inset: 0, width: "100%", height: "100%", objectFit: "cover" }}
                    />
                  )}
                  <Loader delayMs={150} size={20} label="Loading the cover" className="relative" />
                </>
              )}
            </div>
          )}
          {url && url !== "failed" && (
            <img
              data-testid="cover-image"
              src={url}
              alt=""
              draggable={false}
              onLoad={(e) => {
                const dims = { width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight };
                rememberPictureDimensions(cover.id, dims);
                setNatural({ id: cover.id, ...dims });
              }}
              className={`pointer-events-none absolute max-w-none select-none ${loaded ? "" : "opacity-0"}`}
              style={imageStyle}
            />
          )}
          {coverStyle === "vignette" && (
            <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-14 bg-gradient-to-b from-black/20 to-transparent" />
          )}
        </div>
        {children}
      </div>
    </div>
  );
}
