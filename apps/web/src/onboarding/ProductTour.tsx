import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "../ui/Button";
import { CloseIcon } from "../writing/icons";
import { stops, type Stop } from "./tourState";

const notes: Record<Stop, { title: string; body: string; hint?: string }> = {
  styles: {
    title: "Choose how you write",
    body: "On a blank page, pick Poem (lines and stanzas), Story (indented paragraphs), or Notes (headings and lists). Press Start to begin, or switch styles anytime from the top bar without losing a word.",
    hint: "Select a style to preview it, then start writing."
  },
  library: {
    title: "Seasons, not folders",
    body: "Find All writing and Files in your Library. Ink gathers your writing by season, so returning to older work feels like opening a journal from last monsoon or winter."
  },
  search: {
    title: "Search by word or meaning",
    body: "Press ⌘K or open Search to find any piece. Exact words match first, followed by pieces close in meaning, across any language."
  },
  echoes: {
    title: "Echoes & memory privacy",
    body: "Echoes stays closed while you write. Open this mark once your archive holds real threads. You can exclude any piece from Ink’s memory at the foot of the panel.",
    hint: "Click the three-point mark to open or close Echoes."
  },
  focus: {
    title: "Focus mode & covers",
    body: "Clear the side sheets whenever you want a bare page. You can also add covers or private pictures to any piece without cluttering the editor.",
    hint: "Try toggling Focus mode."
  }
};

type Props = {
  step: Stop;
  wide: boolean;
  panel: boolean;
  onStep: (stop: Stop) => void;
  onEnd: (complete: boolean) => void;
};

const quiet = "cursor-pointer rounded-md border-0 bg-transparent p-0 text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export function ProductTour({ step, wide, panel, onStep, onEnd }: Props) {
  const index = stops.indexOf(step);
  const note = notes[step];
  const card = useRef<HTMLDivElement>(null);
  const keyState = useRef({ index, step, onStep, onEnd });
  keyState.current = { index, step, onStep, onEnd };
  const [rect, setRect] = useState<DOMRect | null>(null);
  const target = step === "echoes" && panel && !wide ? "panel" : step;

  useLayoutEffect(() => {
    const el = card.current!;
    el.scrollTop = 0;
    el.focus({ preventScroll: true });
  }, [step]);

  useLayoutEffect(() => {
    const el = card.current!;
    const root = el.parentElement!;
    let anchor: HTMLElement | undefined;
    let frame = 0;
    let drawerHeight = 0;
    const measure = () => {
      frame = 0;
      if (!wide) root.style.setProperty("--tour-space", `${el.offsetHeight + 24}px`);
      const match = Array.from(root.querySelectorAll<HTMLElement>(`[data-tour="${target}"]`))
        .find((item) => !item.closest("[inert]") && item.getClientRects().length);
      if (match !== anchor) {
        if (anchor) resize.unobserve(anchor);
        anchor = match;
        if (anchor) resize.observe(anchor);
      }
      // Very short drawers scroll as a whole in addition to their list.
      const nav = anchor?.closest("nav");
      if (nav && anchor && nav.clientHeight !== drawerHeight) {
        drawerHeight = nav.clientHeight;
        nav.scrollTop = target === "library" ? anchor.getBoundingClientRect().top - nav.getBoundingClientRect().top + nav.scrollTop - 4 : 0;
      }
      const box = anchor?.getBoundingClientRect();
      const bounds = root.getBoundingClientRect();
      const inset = target === "library" || target === "panel" ? 9 : 0;
      const topEdge = Math.max(bounds.top, box?.top ?? 0);
      const bottomEdge = Math.min(bounds.bottom, box?.bottom ?? 0, nav?.getBoundingClientRect().bottom ?? Infinity);
      const next = box && box.width > 2 * inset && bottomEdge - topEdge > 2 * inset && box.right > 0 && box.left < bounds.width
        ? new DOMRect(box.left + inset, topEdge - bounds.top + inset, box.width - 2 * inset, bottomEdge - topEdge - 2 * inset)
        : null;
      setRect((old) => old?.x === next?.x && old?.y === next?.y && old?.width === next?.width && old?.height === next?.height ? old : next);
      if (wide && next) {
        const beside = next.left < 320;
        const fitsBelow = next.bottom + 16 + el.offsetHeight <= bounds.height - 24;
        const top = beside ? next.top - 8 : fitsBelow ? next.bottom + 16 : next.top - el.offsetHeight - 16;
        el.style.top = `${Math.max(12, Math.min(bounds.height - el.offsetHeight - 24, top))}px`;
        el.style.left = `${Math.max(24, Math.min(bounds.width - 364, beside ? next.right + 16 : next.right - 340))}px`;
      } else {
        el.style.removeProperty("top");
        el.style.removeProperty("left");
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(root);
    resize.observe(el);
    // Resolve late editor mounts and drawer changes without polling during writing.
    const changes = new MutationObserver(schedule);
    changes.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["inert"] });
    root.addEventListener("transitionend", schedule);
    root.addEventListener("scroll", schedule, true);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      changes.disconnect();
      resize.disconnect();
      root.removeEventListener("transitionend", schedule);
      root.removeEventListener("scroll", schedule, true);
      root.style.removeProperty("--tour-space");
    };
  }, [target, wide]);

  useLayoutEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey ||
        event.ctrlKey || event.metaKey || event.shiftKey || !window.getSelection()?.isCollapsed) return;
      const origin = event.target;
      if (!(origin instanceof HTMLElement) || origin.isContentEditable || origin.closest("input, textarea, select, [role=listbox], [role=menu]")) return;
      if (document.querySelector('[aria-modal=true], [role=listbox], [role=menu]')) return;
      const { index: currentIndex, step: currentStep, onStep: goStep, onEnd: endTour } = keyState.current;
      const inTour = card.current?.contains(origin);
      if (event.key === "Escape") {
        if (!inTour && origin.closest("[data-mobile-drawer], [data-tour=panel]")) return;
        event.preventDefault();
        endTour(false);
      } else if (inTour || origin === document.body) {
        const next = stops[currentIndex + (event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0)];
        if (next && next !== currentStep) {
          event.preventDefault();
          goStep(next);
        }
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  return (
    <>
      {rect && (
        <>
          <div aria-hidden className="tour-scrim pointer-events-none absolute inset-0 z-40" />
          <div aria-hidden className="pointer-events-none absolute z-40 rounded-[10px] border-2 border-accent transition-all duration-250 motion-reduce:transition-none"
            style={{ top: rect.top - 5, left: rect.left - 5, width: rect.width + 10, height: rect.height + 10,
              boxShadow: "0 0 0 4px color-mix(in srgb, var(--accent) 18%, transparent)" }} />
        </>
      )}
      <div ref={card} data-folio role="dialog" tabIndex={-1} aria-label={`Product tour step ${index + 1} of ${stops.length}: ${note.title}`}
        aria-describedby="tour-body"
        className="absolute inset-x-3 bottom-3 z-40 max-h-[clamp(50%,calc(100%-200px),65%)] overflow-y-auto overscroll-contain rounded-panel border border-line-strong bg-surface p-5 shadow-[0_18px_48px_rgba(20,18,15,0.16)] outline-none wide:inset-x-auto wide:right-6 wide:bottom-auto wide:top-16 wide:max-h-[calc(100%-84px)] wide:w-[340px]">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2" aria-hidden>
            <div className="flex items-center gap-1">
              {stops.map((stop) => <span key={stop} className={`block h-[3px] rounded-full transition-all motion-reduce:transition-none ${stop === step ? "w-[18px] bg-accent" : "w-2 bg-line-strong"}`} />)}
            </div>
            <span className="text-[12px] text-ink-muted tabular-nums">{index + 1} / {stops.length}</span>
          </div>
          <button type="button" onClick={() => onEnd(false)} aria-label="Exit tour"
            className={`touch-44 flex h-7 w-7 items-center justify-center hover:bg-row-hover ${quiet}`}>
            <CloseIcon />
          </button>
        </div>
        <div aria-live="polite" aria-atomic="true">
          <h2 className="mt-3 mb-0 font-display text-[21px] leading-[1.22] font-normal text-ink">{note.title}</h2>
          <p id="tour-body" className="mt-2 mb-0 text-[13.5px] leading-[1.6] text-ink-muted">{note.body}</p>
          {rect && note.hint && <p className="mt-2 mb-0 text-[12.5px] font-medium text-accent">
            {target === "panel" ? "Close the panel to return to the page." : note.hint}
          </p>}
        </div>
        <div className="mt-4 flex items-center justify-between border-t border-line pt-3.5">
          <button type="button" onClick={() => index ? onStep(stops[index - 1]!) : onEnd(false)}
            className={`min-h-11 min-w-11 text-left text-[13px] ${quiet}`}>
            {index ? "← Back" : "Skip"}
          </button>
          <Button look="main" onClick={() => index === stops.length - 1 ? onEnd(true) : onStep(stops[index + 1]!)}>
            {index === stops.length - 1 ? "Start writing" : "Next"}
          </Button>
        </div>
      </div>
    </>
  );
}
