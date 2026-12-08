import type { CoverStyle, PieceCover } from "@ink/schemas";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { coverLayout } from "../lib/coverLayout";
import { COVER_STYLES, CURVE_MASK, DECKLED_MASK } from "../lib/coverStyle";
import { cachedPictureDimensions, cachedPicturePreview, rememberPictureDimensions, usePicture } from "../lib/pictures";
import { Loader } from "../ui/Loader";
import { PictureOptions } from "../ui/PictureOptions";
import { TrashIcon } from "../ui/TrashIcon";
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
  const [tapped, setTapped] = useState(false);
  const [framing, setFraming] = useState(false);
  const activeStyle: CoverStyle = cover?.style ?? defaultStyle;
  const frameMenu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!framing) return;
    const onDown = (e: MouseEvent) => {
      if (!frameMenu.current?.contains(e.target as Node)) setFraming(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFraming(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [framing]);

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
        setTapped(false);
      }}
    />
  );

  if (!cover) {
    if (focusMode) return null;
    return (
      <div className="px-[var(--page-gutter)] pt-4 wide:pt-8">
        <div className="mx-auto max-w-[640px]">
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
    setTapped(false);
    if (next === "default") {
      const { style: _, ...rest } = cover;
      onCover(rest);
    } else {
      onCover({ ...cover, style: next });
    }
  };

  return (
    <div className="group relative">
      <CoverBand cover={cover} coverStyle={activeStyle} onTap={() => !wide && setTapped(!tapped)} />
      {!focusMode && (
        <>
          <PictureOptions
            shown={tapped || framing}
            options={[
              { label: "Change", onClick: () => { setFraming(false); setPicking({}); } },
              { label: "Crop", onClick: () => { setFraming(false); setPicking({ start: cover }); } },
              { label: "Style", onClick: () => setFraming((f) => !f) },
              {
                label: "Remove",
                icon: <TrashIcon size={14} />,
                tone: "danger",
                onClick: () => {
                  setFraming(false);
                  setTapped(false);
                  onCover(null);
                }
              }
            ]}
          />
          {framing && (
            <div
              ref={frameMenu}
              role="listbox"
              aria-label="Cover style for this piece"
              className="absolute top-12 right-3 z-30 flex min-w-[172px] flex-col gap-1 rounded-panel border border-line-strong bg-surface p-1.5 shadow-[var(--shadow-menu)]"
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
                    className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-md border-0 px-2.5 py-2 text-left text-[13px] leading-4 transition-colors duration-150 hover:bg-row-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent motion-reduce:transition-none ${
                      selected ? "bg-surface-hover font-semibold text-ink" : "bg-transparent font-medium text-ink/85"
                    }`}
                  >
                    <span className="truncate">{opt.label}</span>
                    {selected && (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-accent">
                        <path d="M5 12.5l4.5 4.5L19 7.5" />
                      </svg>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}
      {picker}
    </div>
  );
}

// The picture itself, placed so the writer's crop shows (lib/coverLayout.ts) in this piece's or the device's cover style.
function CoverBand({ cover, coverStyle, onTap }: { cover: PieceCover; coverStyle: CoverStyle; onTap: () => void }) {
  const url = usePicture(cover.id);
  const band = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [natural, setNatural] = useState<{ id: string; width: number; height: number } | null>(() => {
    const cached = cachedPictureDimensions(cover.id);
    return cached ? { id: cover.id, ...cached } : null;
  });

  useLayoutEffect(() => {
    const el = band.current;
    if (!el) return;
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [coverStyle]);

  const activeNatural = natural?.id === cover.id ? natural : cachedPictureDimensions(cover.id);
  const at = size && url && url !== "failed" && activeNatural ? coverLayout(activeNatural, cover.crop, size) : null;
  const maskStyle: React.CSSProperties | undefined =
    coverStyle === "curve"
      ? { WebkitMaskImage: CURVE_MASK, maskImage: CURVE_MASK, WebkitMaskSize: "100% 100%", maskSize: "100% 100%" }
      : coverStyle === "deckled"
        ? { WebkitMaskImage: DECKLED_MASK, maskImage: DECKLED_MASK, WebkitMaskSize: "100% 100%", maskSize: "100% 100%" }
        : undefined;

  return (
    <div className={coverStyle === "mounted" ? "px-[var(--page-gutter)] pt-2" : undefined}>
      <div
        ref={band}
        onClick={onTap}
        style={maskStyle}
        className={`relative h-[var(--cover-height)] overflow-hidden ${
          coverStyle === "mounted" ? "mx-auto max-w-[640px] rounded-panel" : "w-full"
        }`}
      >
        {!at && (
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
                    className="pointer-events-none absolute inset-0 block h-full w-full scale-110 object-cover blur-md"
                    style={{
                      objectPosition: `${cover.crop.x + cover.crop.width / 2}% ${cover.crop.y + cover.crop.height / 2}%`
                    }}
                  />
                )}
                <Loader delayMs={150} size={20} label="Loading the cover" className="relative" />
              </>
            )}
          </div>
        )}
        {url && url !== "failed" && (
          <img
            src={url}
            alt=""
            draggable={false}
            onLoad={(e) => {
              const dims = { width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight };
              rememberPictureDimensions(cover.id, dims);
              setNatural({ id: cover.id, ...dims });
            }}
            className={`pointer-events-none absolute max-w-none select-none ${at ? "" : "opacity-0"}`}
            style={at ? { width: at.width, height: at.height, left: at.left, top: at.top } : undefined}
          />
        )}
        {coverStyle === "vignette" && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-14 bg-gradient-to-b from-black/20 to-transparent" />
        )}
      </div>
    </div>
  );
}
