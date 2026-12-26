import type { PieceStyle } from "@ink/schemas";
import { useEffect, useRef, useState } from "react";
import { Button } from "../ui/Button";
import { ChevronIcon } from "./icons";

/**
 * Each style's art, in layers of the same size so they line up: the still `painting`, and an
 * optional cut-out `piece` (the flower, the lamp's flame, the cup) that moves gently. `at` is
 * where the moving part sits, in % of the picture.
 */
type Art = { painting: string; piece?: string; motion: "sway" | "flicker" | "steam"; at: { x: number; y: number } };
export const STYLES: Array<{ value: PieceStyle; label: string; hint: string; diff: string; cta: string; sample: string; art: Art }> = [
  {
    value: "poem",
    label: "Poem",
    hint: "Lines and stanzas",
    diff: "Enter adds a new line. Leave a line blank for a new stanza.",
    cta: "Write a poem",
    sample: "A second line sits close beneath the first",
    art: { painting: "/styles/poem.webp", piece: "/styles/poem-flower.webp", motion: "sway", at: { x: 51, y: 61 } }
  },
  {
    value: "story",
    label: "Story",
    hint: "Paragraphs, like a book · /",
    diff: "Paragraphs indent like a book, with no gap between them.",
    cta: "Write a story",
    sample: "The next paragraph indents automatically right beneath the first line.",
    art: { painting: "/styles/story.webp", piece: "/styles/story-flame.webp", motion: "flicker", at: { x: 49.5, y: 58 } }
  },
  {
    value: "notes",
    label: "Notes",
    hint: "Headings, lists, links · /",
    diff: "Dot grid paper for headings, lists, links, and pictures.",
    cta: "Start a note",
    sample: "• Lists, links, and headings with /",
    art: { painting: "/styles/notes.webp", motion: "steam", at: { x: 50, y: 58 } }
  }
];

function folioSeenKey(userId: string): string {
  return `ink:style-folio-seen:${userId}`;
}

export function hasSeenStyleFolio(userId: string): boolean {
  if (!userId) return false;
  try {
    return window.localStorage.getItem(folioSeenKey(userId)) === "1";
  } catch {
    return true;
  }
}

export function markStyleFolioSeen(userId: string): void {
  if (!userId) return;
  try {
    window.localStorage.setItem(folioSeenKey(userId), "1");
  } catch {
    // Storage unavailable; sheet stays closed only for this visit.
  }
}

function StyleThumbArt({ art, live }: { art: Art; live: boolean }) {
  const at = { "--at-x": `${art.at.x}%`, "--at-y": `${art.at.y}%` } as React.CSSProperties;
  return (
    <span aria-hidden="true" className={`folio-card-art relative block h-[126px] w-full overflow-hidden wide:h-[140px] ${live ? "is-live" : ""} motion-${art.motion}`} style={at}>
      <img src={art.painting} alt="" className="block h-full w-full object-cover" />
      {art.piece && <img src={art.piece} alt="" className="folio-card-piece pointer-events-none absolute inset-0 block h-full w-full object-cover" />}
      {art.motion === "flicker" && <span className="style-card-glow" />}
      {art.motion === "steam" && (
        <svg className="style-card-steam" viewBox="0 0 60 90" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
          <path d="M22 88c-6-12 8-18 2-30s6-18 0-30" />
          <path d="M32 88c-6-12 8-18 2-30s6-18 0-30" />
          <path d="M42 88c-6-12 8-18 2-30s6-18 0-30" />
        </svg>
      )}
    </span>
  );
}

type Props = {
  shown: boolean;
  wide: boolean;
  userId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Writes in the chosen style and closes the Folio sheet. */
  onPick: (style: PieceStyle) => void;
  /** The style currently previewed in the paper above the Folio sheet (null = none chosen yet). */
  selected: PieceStyle | null;
  onSelect: (style: PieceStyle) => void;
};

// Unified Pure Canvas + 3-swatch floating glass pill + Folio sheet (bottom drawer on phone,
// lower-center floating card on desktop). Starts with no default selected; tapping a style card
// keeps the sheet open so the writer sees the paper above it morph live.
export function StyleCards({ shown, wide, userId, open, onOpenChange, onPick, selected, onSelect }: Props) {
  const [present, setPresent] = useState(shown);
  const pillRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const current = selected ? STYLES.find((s) => s.value === selected) ?? null : null;

  useEffect(() => {
    if (shown) {
      setPresent(true);
      return;
    }
    const t = window.setTimeout(() => setPresent(false), 300);
    return () => window.clearTimeout(t);
  }, [shown]);

  // Close with Escape and restore focus to the pill.
  useEffect(() => {
    if (!shown || !open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      markStyleFolioSeen(userId);
      onOpenChange(false);
      requestAnimationFrame(() => pillRef.current?.focus({ preventScroll: true }));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [shown, open, userId, onOpenChange]);

  // Focus the sheet container when opened by the writer (never steal focus from the editor on initial mount).
  const didMount = useRef(false);
  useEffect(() => {
    if (!didMount.current) {
      didMount.current = true;
      return;
    }
    if (shown && open) {
      sheetRef.current?.focus({ preventScroll: true });
    }
  }, [shown, open]);

  if (!present) return null;

  const dismiss = () => {
    markStyleFolioSeen(userId);
    onOpenChange(false);
  };

  const commit = () => {
    markStyleFolioSeen(userId);
    onOpenChange(false);
    if (selected) onPick(selected);
  };

  return (
    <div
      inert={!shown}
      className={`transition-opacity duration-300 motion-reduce:transition-none ${shown ? "opacity-100" : "pointer-events-none opacity-0"}`}
    >
      {/* Floating 3-swatch glass pill at the bottom center of the blank page */}
      <div className={`pointer-events-none absolute inset-x-0 bottom-5 z-20 flex justify-center px-4 transition-opacity duration-200 motion-reduce:transition-none ${open ? "opacity-0" : "opacity-100"}`}>
        <button
          ref={pillRef}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => onOpenChange(true)}
          className="pointer-events-auto flex min-h-12 cursor-pointer items-center gap-3 rounded-full border border-line-strong bg-[var(--glass-bg)] py-1.5 pr-4 pl-2 text-[13.5px] text-ink shadow-[var(--shadow-glass)] backdrop-blur-md backdrop-saturate-110 transition-transform duration-150 hover:scale-[1.015] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
        >
          <span aria-hidden="true" className={`flex shrink-0 items-center ${current ? "-space-x-1.5" : "-space-x-2"}`}>
            {STYLES.map((s) => {
              const active = current !== null && s.value === selected;
              return (
                <img
                  key={s.value}
                  src={s.art.painting}
                  alt=""
                  className={`rounded-full object-cover ring-2 transition-all duration-150 motion-reduce:transition-none ${
                    !current
                      ? "h-6 w-6 opacity-95 ring-surface"
                      : active
                        ? "relative z-10 h-7 w-7 opacity-100 ring-accent"
                        : "h-5 w-5 opacity-60 ring-surface"
                  }`}
                />
              );
            })}
          </span>
          <span className="whitespace-nowrap">
            {current ? (
              <>
                <span className="font-medium text-ink">{current.label}</span>
                <span className="text-ink-muted"> · Change</span>
              </>
            ) : (
              <span className="font-medium text-ink">Choose a style</span>
            )}
          </span>
          <span className="flex shrink-0 text-ink-muted" aria-hidden="true">
            <ChevronIcon size={13} up />
          </span>
        </button>
      </div>

      {/* Subtle scrim (kept light so the live paper morph stays readable above the drawer) */}
      <div
        aria-hidden="true"
        onClick={dismiss}
        className={`absolute inset-0 z-30 bg-scrim transition-opacity duration-[280ms] motion-reduce:transition-none ${
          open ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"
        }`}
      />

      {/* Shared Folio Sheet — bottom drawer on mobile, lower-center floating card on desktop */}
      <div
        ref={sheetRef}
        tabIndex={-1}
        role="dialog"
        aria-label="Choose how this reads"
        className={`absolute z-40 border-line bg-surface px-5 pt-3 pb-6 shadow-[var(--shadow-dialog)] outline-none transition-[transform,opacity] duration-[320ms] ease-[cubic-bezier(0.2,0.7,0.2,1)] motion-reduce:transition-none ${
          wide
            ? "bottom-6 left-1/2 w-[min(560px,calc(100%-48px))] -translate-x-1/2 rounded-[20px] border"
            : "inset-x-0 bottom-0 rounded-t-[24px] border-t"
        } ${
          open
            ? "pointer-events-auto translate-y-0 opacity-100"
            : wide
              ? "pointer-events-none translate-y-7 opacity-0"
              : "pointer-events-none translate-y-full opacity-100"
        }`}
      >
        {!wide && <div aria-hidden="true" className="mx-auto mb-3.5 h-1 w-9 rounded-full bg-line-strong" />}

        <div className="mb-3.5 flex items-baseline justify-between gap-2">
          <h2 className="m-0 font-display text-[20px] leading-tight font-normal text-ink">Choose how this reads</h2>
          <button
            type="button"
            onClick={dismiss}
            className="touch-44 -mr-2 cursor-pointer rounded-md border-0 bg-transparent px-2.5 py-1.5 text-[13px] text-ink-muted transition-colors duration-150 hover:bg-row-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
          >
            Done
          </button>
        </div>

        <div role="group" aria-label="How do you want to write?" className="grid grid-cols-3 gap-2.5 wide:gap-3">
          {STYLES.map((s) => {
            const on = s.value === selected;
            return (
              <button
                key={s.value}
                type="button"
                aria-pressed={on}
                onClick={() => onSelect(s.value)}
                className={`cursor-pointer overflow-hidden rounded-xl border bg-surface p-0 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none ${
                  on ? "border-accent ring-1 ring-inset ring-accent/25" : "border-line hover:border-line-strong"
                }`}
              >
                <StyleThumbArt art={s.art} live={on && open} />
                <span className="block px-2.5 py-2">
                  <span className="block font-display text-[14.5px] leading-tight text-ink">{s.label}</span>
                  <span className="mt-0.5 block text-[11px] leading-snug text-ink-muted">
                    {s.value === "poem" ? "Lines & stanzas" : s.value === "story" ? "Book paragraphs" : "Lists & links"}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        <p aria-live="polite" className="mt-3.5 mb-0 text-center text-[12.5px] leading-snug text-ink-muted">
          {current ? current.diff : "Pick how your page reads. You can switch any time."}
        </p>

        <Button look="main" disabled={!selected} onClick={commit} className="mt-3.5 min-h-[46px] w-full rounded-full text-[14px]">
          {current ? current.cta : "Choose a style above"}
        </Button>
      </div>
    </div>
  );
}
