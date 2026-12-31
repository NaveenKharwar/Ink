import type { LibraryItem, MarkedLine, PieceStatus, PieceStyle, SearchResult } from "@ink/schemas";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { pieces } from "../lib/api";
import { Loader, ScreenLoader } from "../ui/Loader";
import { deviceTimeZone, seasonText, type SeasonSet } from "../lib/seasons";
import { CloseIcon, SearchIcon } from "./icons";
import { FadeScroll } from "../ui/FadeScroll";
import { SegmentedControl, type SegmentedOption } from "../ui/SegmentedControl";
import { createSearchController, type SearchState } from "../lib/searchFetch";
import {
  readSearchRecentClearedAt,
  readSearchRecentOpened,
  recordSearchRecentOpen,
  saveSearchRecentClearedAt
} from "../lib/searchRecent";

type Result = {
  id: string;
  first: MarkedLine;
  titleMatch: MarkedLine | null;
  match: MarkedLine | null;
  season: string;
  styleKind: PieceStyle;
  style: string | null;
  status: PieceStatus | null;
  updatedAtMs?: number;
};

// A piece without a style is a Poem. The meta line names a style only when it is not a Poem, so
// the usual case stays quiet and a Story or Notes stands out ("Monsoon 2025 · Story").
const STYLE_NAMES: Record<Exclude<PieceStyle, "poem">, string> = { story: "Story", notes: "Notes" };
const styleName = (style: PieceStyle | null): string | null => (style && style !== "poem" ? STYLE_NAMES[style] : null);

const STYLE_FILTERS: Array<{ key: PieceStyle; label: string }> = [
  { key: "poem", label: "Poems" },
  { key: "story", label: "Stories" },
  { key: "notes", label: "Notes" }
];

type Props = {
  wide: boolean;
  /** Shown before anything is typed: the pieces worked on most recently. */
  recent: LibraryItem[];
  seasonSet: SeasonSet;
  userId?: string;
  onOpen: (id: string) => void;
  onClose: () => void;
  onAllWriting?: () => void;
};

export function SearchDialog({ wide, recent, seasonSet, userId, onOpen, onClose, onAllWriting }: Props) {
  const season = (createdAt: string) => seasonText(new Date(createdAt), new Date(), deviceTimeZone(), seasonSet);
  const [q, setQ] = useState("");
  const [styleFilter, setStyleFilter] = useState<PieceStyle | null>(null);
  const [draftsOnly, setDraftsOnly] = useState(false);
  const [recentClearedAt, setRecentClearedAt] = useState(() => readSearchRecentClearedAt(userId));
  const [recentOpened, setRecentOpened] = useState(() => readSearchRecentOpened(userId));
  const [state, setState] = useState<SearchState<Result>>({ query: "", rows: [], selectedId: null, wordsLoading: false, meaningLoading: false, failed: false });
  const controller = useRef<ReturnType<typeof createSearchController<Result>> | null>(null);
  const composing = useRef(false);
  const listId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listBox = useRef<HTMLDivElement>(null);
  const [before] = useState(() => document.activeElement instanceof HTMLElement ? document.activeElement : null);

  const openedAtById = useMemo(() => new Map(recentOpened.map((item) => [item.id, item.at])), [recentOpened]);

  const recentRows = useMemo(
    () =>
      recent.map((item): Result => ({
        id: item.id,
        first: { text: item.lines[0] ?? item.title ?? "Untitled", marks: [] },
        titleMatch: null,
        match: null,
        season: seasonText(new Date(item.createdAt), new Date(), deviceTimeZone(), seasonSet),
        styleKind: item.style ?? "poem",
        style: styleName(item.style),
        status: item.status,
        updatedAtMs: Math.max(Date.parse(item.updatedAt) || 0, openedAtById.get(item.id) ?? 0)
      })),
    [recent, seasonSet, openedAtById]
  );
  const latestRecentRows = useRef(recentRows);
  latestRecentRows.current = recentRows;

  useEffect(() => {
    const toResult = (r: SearchResult): Result => ({
      id: r.id,
      first: r.firstLine,
      titleMatch: r.titleMatch,
      match: r.match,
      season: season(r.createdAt),
      styleKind: r.style ?? "poem",
      style: styleName(r.style),
      status: r.status ?? null
    });
    const current = createSearchController<Result>(async (query, signal, part) => {
      const response = await pieces.search(query, signal, part);
      return {
        items: response.items.map(toResult), close: response.close.map(toResult),
        ...(response.blended ? { blended: response.blended.map(toResult) } : {})
      };
    }, setState, undefined, latestRecentRows.current);
    controller.current = current;
    current.update("");
    input.current?.focus({ preventScroll: true });
    return () => {
      current.dispose();
      controller.current = null;
      if (before?.isConnected) before.focus();
    };
  }, [before]);

  useEffect(() => {
    controller.current?.setRecent(recentRows);
  }, [recentRows]);

  const baseRows = useMemo(() => {
    return !state.query && recentClearedAt > 0
      ? state.rows.filter((row) => (row.updatedAtMs ?? 0) > recentClearedAt)
      : state.rows;
  }, [state.query, state.rows, recentClearedAt]);

  const filterCounts = useMemo(() => {
    let poem = 0, story = 0, notes = 0, draft = 0;
    for (const row of baseRows) {
      if (row.styleKind === "poem") poem++;
      else if (row.styleKind === "story") story++;
      else if (row.styleKind === "notes") notes++;
      if (row.status === "draft") draft++;
    }
    return { all: baseRows.length, poem, story, notes, draft };
  }, [baseRows]);

  const hasFilters = styleFilter !== null || draftsOnly;

  const results = useMemo(() => {
    if (!hasFilters) return baseRows;
    return baseRows.filter((row) => {
      if (styleFilter && row.styleKind !== styleFilter) return false;
      if (draftsOnly && row.status !== "draft") return false;
      return true;
    });
  }, [baseRows, hasFilters, styleFilter, draftsOnly]);

  const isSubset = results.length !== state.rows.length;

  const active = useMemo(() => {
    if (!results.length) return -1;
    const found = results.findIndex((row) => row.id === state.selectedId);
    return found >= 0 ? found : (isSubset ? 0 : -1);
  }, [results, state.selectedId, isSubset]);

  const searching = state.wordsLoading;
  const closing = state.meaningLoading && !searching;
  const isEmptyQuery = !state.query;

  const clear = () => {
    composing.current = false;
    setQ("");
    controller.current?.update("");
    listBox.current?.scrollTo({ top: 0 });
    input.current?.focus({ preventScroll: true });
  };

  const openPiece = (id: string) => {
    recordSearchRecentOpen(userId, id);
    onOpen(id);
  };

  const clearRecent = () => {
    const cutoff = Math.max(Date.now(), ...baseRows.map((row) => row.updatedAtMs ?? 0));
    setRecentClearedAt(cutoff);
    setRecentOpened([]);
    saveSearchRecentClearedAt(userId, cutoff);
    input.current?.focus({ preventScroll: true });
  };

  const styleOptions = useMemo<ReadonlyArray<SegmentedOption<"all" | PieceStyle>>>(
    () => [
      { value: "all", label: `All ${filterCounts.all}` },
      ...STYLE_FILTERS.map((filter) => {
        const count = filterCounts[filter.key];
        return {
          value: filter.key,
          label: count > 0 ? `${filter.label} ${count}` : filter.label
        };
      })
    ],
    [filterCounts]
  );

  const selectStyle = (next: "all" | PieceStyle) => {
    setStyleFilter(next === "all" ? null : next);
    input.current?.focus({ preventScroll: true });
  };

  const toggleDrafts = () => {
    setDraftsOnly((prev) => !prev);
    input.current?.focus({ preventScroll: true });
  };

  const moveFiltered = (direction: 1 | -1) => {
    if (!results.length) return;
    if (!isSubset) {
      controller.current?.move(direction);
      return;
    }
    const nextIndex = active < 0 ? (direction === 1 ? 0 : results.length - 1) : (active + direction + results.length) % results.length;
    controller.current?.select(results[nextIndex]!.id);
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
      moveFiltered(1);
    } else if (e.target === input.current && e.key === "ArrowUp" && results.length) {
      e.preventDefault();
      moveFiltered(-1);
    } else if (e.target === input.current && e.key === "Enter" && active >= 0 && results[active]) {
      e.preventDefault();
      openPiece(results[active]!.id);
    }
  };

  // Keep the chosen result in view while moving with the arrow keys.
  useEffect(() => {
    if (active >= 0) dialog.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  // Start each new search or filter change at the top of the list.
  useEffect(() => {
    listBox.current?.scrollTo({ top: 0 });
  }, [state.query, styleFilter, draftsOnly]);

  const optionId = (i: number) => `${listId}-${i}`;

  const row = (r: Result, i: number) => {
    const meta = [r.season, r.style, r.status === "draft" && draftsOnly ? "Draft" : null]
      .filter(Boolean)
      .join(" · ");
    return (
      <li
        key={r.id}
        id={optionId(i)}
        data-index={i}
        role="option"
        aria-selected={i === active}
        onClick={() => openPiece(r.id)}
        onMouseMove={() => active !== i && controller.current?.select(r.id)}
        className={`-mx-2.5 scroll-my-2 cursor-pointer rounded-md px-2.5 py-3 text-ink transition-colors duration-150 motion-reduce:transition-none ${i === active ? "bg-row-hover" : "hover:bg-row-hover"}`}
      >
        {r.titleMatch && <Marked line={r.titleMatch} className="line-clamp-2 font-serif text-[1.0625rem] leading-[1.45]" />}
        <Marked line={r.first} className={r.titleMatch ? "mt-1 line-clamp-2 font-serif text-[0.9375rem] leading-[1.45] text-ink-muted" : "line-clamp-2 font-serif text-[1.0625rem] leading-[1.45]"} />
        {r.match && <Marked line={r.match} className="mt-1 line-clamp-2 font-serif text-[0.9375rem] leading-[1.45] text-ink-muted" />}
        <div className="mt-1 text-[12px] leading-4 text-ink-muted">{meta}</div>
      </li>
    );
  };

  const showHeader = !searching && !(closing && results.length === 0) && !(state.failed && results.length === 0) && (isEmptyQuery || results.length > 0);
  const headerLabel = isEmptyQuery && !hasFilters
    ? "Recent"
    : results.length === 1
      ? "1 piece"
      : `${results.length} pieces`;

  return (
    <>
      {wide && <div aria-hidden="true" onClick={onClose} className="ink-scrim-enter fixed inset-0 z-40 bg-scrim" />}
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label="Search your writing"
        onKeyDown={onKeyDown}
        className={
          wide
            ? "fixed top-[80px] left-1/2 z-50 box-border flex max-h-[min(600px,calc(100dvh-112px))] w-[640px] max-w-[calc(100vw-48px)] -translate-x-1/2 flex-col gap-2.5"
            : "fixed inset-0 z-50 box-border flex flex-col overflow-hidden bg-surface"
        }
      >
        <h2 className="sr-only">Search your writing</h2>

        {/* Detached floating search bar on desktop; pinned header on phone */}
        <div
          className={
            wide
              ? "ink-search-bar-enter flex h-[56px] shrink-0 items-center gap-2.5 rounded-panel border border-line-strong bg-surface pr-3 pl-[18px] text-ink shadow-[var(--shadow-bar)] transition-colors duration-150 has-[input:focus-visible]:border-accent motion-reduce:transition-none"
              : "flex h-[60px] shrink-0 items-center gap-2.5 border-b border-line bg-surface pr-3 pl-[18px] text-ink has-[input:focus-visible]:border-b-2 has-[input:focus-visible]:border-accent"
          }
        >
          <span className="shrink-0 text-ink-muted">
            <SearchIcon size={19} />
          </span>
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
            className="min-w-0 grow border-0 bg-transparent font-serif text-[1.0625rem] text-ink placeholder:text-ink-muted focus:outline-none"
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

        {/* Detached floating results card on desktop; full-height body on phone */}
        <div
          className={
            wide
              ? "ink-search-panel-enter flex min-h-0 flex-1 flex-col overflow-hidden rounded-panel border border-line-strong bg-surface shadow-[var(--shadow-dialog)]"
              : "flex min-h-0 flex-1 flex-col overflow-hidden bg-surface"
          }
        >
          {/* Option A: Shared SegmentedControl for content style on the left, separate Drafts toggle on the right */}
          {!searching && baseRows.length > 0 && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-3 border-b border-line px-[18px] py-2.5">
              <SegmentedControl
                label="Content style"
                value={styleFilter ?? "all"}
                options={styleOptions}
                onChange={selectStyle}
                className="max-w-full"
              />

              <button
                type="button"
                aria-pressed={draftsOnly}
                onClick={toggleDrafts}
                className={`touch-44 inline-flex h-[34px] shrink-0 cursor-pointer items-center gap-2 rounded-full border px-3.5 text-[12.5px] font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none ${
                  draftsOnly
                    ? "border-line-strong bg-surface text-ink shadow-[var(--shadow-control)]"
                    : "border-line bg-surface-hover text-ink-muted hover:text-ink"
                }`}
              >
                <span className="tabular-nums">{filterCounts.draft > 0 ? `Drafts ${filterCounts.draft}` : "Drafts"}</span>
                {draftsOnly && (
                  <span className="inline-flex text-ink-muted" aria-hidden="true">
                    <CloseIcon size={12} />
                  </span>
                )}
              </button>
            </div>
          )}

          <FadeScroll ref={listBox} scrollbar="visible" fade className="min-h-0 flex-1 overscroll-contain px-[18px] pt-3 pb-3">
            {showHeader && (
              <div className="mb-1.5 flex min-h-5 items-center justify-between gap-2">
                <p className="m-0 text-[12px] font-medium tracking-[0.04em] text-ink-muted uppercase">{headerLabel}</p>
                {isEmptyQuery && !hasFilters && results.length > 0 && (
                  <button
                    type="button"
                    onClick={clearRecent}
                    aria-label="Clear recent"
                    className="touch-44 cursor-pointer border-0 bg-transparent px-1.5 py-0.5 text-[12px] font-medium text-ink-muted transition-colors duration-150 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
                  >
                    Clear
                  </button>
                )}
                {closing && results.length > 0 && <Loader size={14} label="Looking for close writing" delayMs={250} />}
              </div>
            )}
            <ul id={listId} role="listbox" aria-label="Results" className="m-0 list-none p-0">
              {results.map((r, i) => row(r, i))}
            </ul>
            {searching && <ScreenLoader label="Searching" className="py-10" />}
            {closing && results.length === 0 && <ScreenLoader label="Looking for close writing" className="py-10" />}
            <p role="status" aria-live="polite" className="sr-only">{composing.current ? "" : searching || closing ? "Searching" : state.query ? (results.length === 1 ? "1 result" : `${results.length} results`) : ""}</p>
            {!composing.current && isEmptyQuery && !hasFilters && !searching && !closing && !results.length && !state.failed && (
              <p className="m-0 py-8 text-center text-[14px] text-ink-muted">Type to search your writing.</p>
            )}
            {!composing.current && (state.query || hasFilters) && !searching && !closing && !results.length && !state.failed && (
              <p className="m-0 py-8 text-center text-[14px] text-ink-muted">Nothing with those words yet.</p>
            )}
            {state.failed && !closing && <p role="alert" className="m-0 py-6 text-center text-[14px] text-ink-muted">Search is unavailable. Try again.</p>}
          </FadeScroll>

          {wide && (
            <div className="flex shrink-0 items-center justify-between border-t border-line bg-sheet px-[18px] py-2.5 text-[12px] text-ink-muted">
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1.5">
                  <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-line-strong bg-surface px-1.5 font-sans text-[11px] leading-none text-ink">↑↓</kbd>
                  <span>Move</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-line-strong bg-surface px-1.5 font-sans text-[11px] leading-none text-ink">↵</kbd>
                  <span>Open</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-line-strong bg-surface px-1.5 font-sans text-[11px] leading-none text-ink">Esc</kbd>
                  <span>Close</span>
                </span>
              </div>
              {onAllWriting && (
                <button
                  type="button"
                  onClick={onAllWriting}
                  className="cursor-pointer border-0 bg-transparent p-0 text-[12px] font-medium text-accent transition-colors duration-150 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  All writing
                </button>
              )}
            </div>
          )}
        </div>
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
