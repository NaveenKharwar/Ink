import type { LibraryItem, MarkedLine, PieceStyle, SearchResult } from "@ink/schemas";
import { useEffect, useId, useRef, useState } from "react";
import { pieces } from "../lib/api";
import { Loader, ScreenLoader } from "../ui/Loader";
import { deviceTimeZone, seasonText, type SeasonSet } from "../lib/seasons";
import { CloseIcon, SearchIcon } from "./icons";
import { FadeScroll } from "../ui/FadeScroll";
import { createSearchController, type SearchState } from "../lib/searchFetch";

type Result = { id: string; first: MarkedLine; titleMatch: MarkedLine | null; match: MarkedLine | null; season: string; style: string | null };

// A piece without a style is a Poem. The meta line names a style only when it is not a Poem, so
// the usual case stays quiet and a Story or Notes stands out ("Monsoon 2025 · Story").
const STYLE_NAMES: Record<Exclude<PieceStyle, "poem">, string> = { story: "Story", notes: "Notes" };
const styleName = (style: PieceStyle | null): string | null => (style && style !== "poem" ? STYLE_NAMES[style] : null);

type Props = {
  wide: boolean;
  /** Shown before anything is typed: the pieces worked on most recently. */
  recent: LibraryItem[];
  seasonSet: SeasonSet;
  onOpen: (id: string) => void;
  onClose: () => void;
};

export function SearchDialog({ wide, recent, seasonSet, onOpen, onClose }: Props) {
  const season = (createdAt: string) => seasonText(new Date(createdAt), new Date(), deviceTimeZone(), seasonSet);
  const [q, setQ] = useState("");
  const [state, setState] = useState<SearchState<Result>>({ query: "", rows: [], selectedId: null, wordsLoading: false, meaningLoading: false, failed: false });
  const [initialRecent] = useState(recent);
  const controller = useRef<ReturnType<typeof createSearchController<Result>> | null>(null);
  const composing = useRef(false);
  const listId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listBox = useRef<HTMLDivElement>(null);
  const [before] = useState(() => document.activeElement instanceof HTMLElement ? document.activeElement : null);

  useEffect(() => {
    const toResult = (r: SearchResult): Result => ({ id: r.id, first: r.firstLine, titleMatch: r.titleMatch, match: r.match, season: season(r.createdAt), style: styleName(r.style) });
    const rows = initialRecent.map((item): Result => ({
      id: item.id, first: { text: item.lines[0] ?? item.title ?? "Untitled", marks: [] },
      titleMatch: null, match: null, season: season(item.createdAt), style: styleName(item.style)
    }));
    const current = createSearchController<Result>(async (query, signal, part) => {
      const response = await pieces.search(query, signal, part);
      return {
        items: response.items.map(toResult), close: response.close.map(toResult),
        ...(response.blended ? { blended: response.blended.map(toResult) } : {})
      };
    }, setState, undefined, rows);
    controller.current = current;
    current.update("");
    input.current?.focus({ preventScroll: true });
    return () => {
      current.dispose();
      controller.current = null;
      if (before?.isConnected) before.focus();
    };
  }, [before, initialRecent]);

  const results = state.rows;
  const active = results.findIndex((row) => row.id === state.selectedId);
  const searching = state.wordsLoading;
  const closing = state.meaningLoading && !searching;

  const clear = () => {
    composing.current = false;
    setQ("");
    controller.current?.update("");
    listBox.current?.scrollTo({ top: 0 });
    input.current?.focus({ preventScroll: true });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    // Let the input method finish composing before handling Enter, Escape or arrows.
    if (composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) { e.stopPropagation(); return; }
    if (e.key === "Tab") {
      // Keep Tab inside the dialog: from the last control back to the first, and the other way.
      const focusable = [...(dialog.current?.querySelectorAll<HTMLElement>("input, button") ?? [])];
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (first && last && e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (first && last && !e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
    else if (e.target === input.current && e.key === "ArrowDown" && results.length) {
      e.preventDefault();
      controller.current?.move(1);
    } else if (e.target === input.current && e.key === "ArrowUp" && results.length) {
      e.preventDefault();
      controller.current?.move(-1);
    } else if (e.target === input.current && e.key === "Enter" && results[active]) {
      e.preventDefault();
      onOpen(results[active]!.id);
    }
  };

  // Keep the chosen result in view while moving with the arrow keys.
  useEffect(() => {
    if (active >= 0) dialog.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  // Start each new search at the top of the list.
  useEffect(() => {
    listBox.current?.scrollTo({ top: 0 });
  }, [state.query]);

  const optionId = (i: number) => `${listId}-${i}`;

  const row = (r: Result, i: number) => (
    <li
      key={r.id}
      id={optionId(i)}
      data-index={i}
      role="option"
      aria-selected={i === active}
      onClick={() => onOpen(r.id)}
      onMouseMove={() => active !== i && controller.current?.select(r.id)}
      className={`-mx-2 scroll-my-2 cursor-pointer rounded-md px-2 py-3 text-ink transition-colors duration-150 motion-reduce:transition-none ${i === active ? "bg-row-hover" : "hover:bg-row-hover"}`}
    >
      {r.titleMatch && <Marked line={r.titleMatch} className="line-clamp-2 font-serif text-[1.0625rem] leading-[1.45]" />}
      <Marked line={r.first} className={r.titleMatch ? "mt-1 line-clamp-2 font-serif text-[0.9375rem] leading-[1.45] text-ink-muted" : "line-clamp-2 font-serif text-[1.0625rem] leading-[1.45]"} />
      {r.match && <Marked line={r.match} className="mt-1 line-clamp-2 font-serif text-[0.9375rem] leading-[1.45] text-ink-muted" />}
      <div className="mt-1 text-[12px] leading-4 text-ink-muted">{r.style ? `${r.season} · ${r.style}` : r.season}</div>
    </li>
  );

  return (
    <>
      {wide && <div aria-hidden="true" onClick={onClose} className="fixed inset-0 z-40 bg-scrim" />}
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label="Search your writing"
        onKeyDown={onKeyDown}
        className={`z-50 box-border flex flex-col overflow-hidden bg-surface ${
          wide
            ? "fixed top-[88px] left-1/2 max-h-[min(560px,calc(100dvh-112px))] w-[640px] max-w-[calc(100vw-48px)] -translate-x-1/2 rounded-panel border border-line-strong shadow-[var(--shadow-dialog)]"
            : "fixed inset-0"
        }`}
      >
        <h2 className="sr-only">Search your writing</h2>
        <div className="flex h-[60px] shrink-0 items-center gap-3 border-b border-line pr-3 pl-[18px] text-ink">
          <SearchIcon size={19} />
          <input
            ref={input}
            role="combobox"
            aria-label="Search"
            aria-expanded={results.length > 0}
            aria-controls={listId}
            aria-activedescendant={active >= 0 ? optionId(active) : undefined}
            aria-autocomplete="list"
            value={q}
            onChange={(e) => { setQ(e.target.value); controller.current?.update(e.target.value, composing.current); }}
            onCompositionStart={() => { composing.current = true; controller.current?.update(q, true); }}
            onCompositionEnd={(e) => { composing.current = false; controller.current?.update(e.currentTarget.value); }}
            placeholder="Search your writing"
            spellCheck={false}
            className="min-w-0 grow border-0 bg-transparent font-serif text-[1.0625rem] text-ink placeholder:text-ink-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          />
          {q.length > 0 && (
            <>
              <button
                type="button"
                onClick={clear}
                aria-label="Clear search"
                className="touch-44 flex h-9 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent px-2.5 text-[13px] font-medium text-ink-muted transition-colors duration-150 hover:bg-row-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
              >
                Clear
              </button>
              <span aria-hidden="true" className="h-4 w-px shrink-0 bg-line" />
            </>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="touch-44 flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-ink transition-colors duration-150 hover:bg-row-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
          >
            <CloseIcon />
          </button>
        </div>
        <FadeScroll ref={listBox} scrollbar="visible" fade className="min-h-0 grow overscroll-contain px-[18px] pt-1.5 pb-3">
          <ul id={listId} role="listbox" aria-label="Results" className="m-0 list-none p-0">
            {results.map((r, i) => row(r, i))}
          </ul>
          {searching && <ScreenLoader label="Searching" className="py-10" />}
          {closing && <Loader size={16} label="Looking for close writing" delayMs={300} className="my-4" />}
          <p role="status" aria-live="polite" className="sr-only">{composing.current ? "" : searching || closing ? "Searching" : state.query ? (results.length === 1 ? "1 result" : `${results.length} results`) : ""}</p>
          {!composing.current && state.query && !searching && !closing && !results.length && !state.failed && <p className="m-0 pt-2 text-ink-muted">Nothing with those words yet.</p>}
          {state.failed && !closing && <p role="alert" className="m-0 pt-2 text-ink-muted">Search is unavailable. Try again.</p>}
        </FadeScroll>
      </div>
    </>
  );
}

// The writer's line, with the found words in the accent colour.
function Marked({ line, className }: { line: MarkedLine; className: string }) {
  const parts: React.ReactNode[] = [];
  let at = 0;
  line.marks.forEach(([start, end], i) => {
    if (start > at) parts.push(line.text.slice(at, start));
    parts.push(
      <mark key={i} className="bg-transparent text-accent">
        {line.text.slice(start, end)}
      </mark>
    );
    at = end;
  });
  if (at < line.text.length) parts.push(line.text.slice(at));
  return <div className={`whitespace-pre-wrap break-words ${className}`}>{parts}</div>;
}
