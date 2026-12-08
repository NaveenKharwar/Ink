import type { LibraryItem, PieceLanguage, PieceStatus, PieceStyle } from "@ink/schemas";
import { useEffect, useMemo, useRef, useState } from "react";
import { AllWritingSideSkeleton, AllWritingSkeleton } from "../ui/Skeleton";
import { prefersReducedMotion } from "../lib/motion";
import type { SeasonGroup, SeasonSet } from "../lib/seasons";
import { STYLE_PLURAL, styleCounts, withStyle } from "../lib/styleFilter";
import { AdSlot } from "./AdSlot";
import { FadeScroll } from "../ui/FadeScroll";
import { CheckCircleIcon, CloseIcon, MenuIcon } from "./icons";
import { SeasonPainting } from "./SeasonPainting";
import { Noticed } from "./Noticed";
import { PlaceLink, SideColumn } from "./SideColumn";
import { useNoticed } from "./useNoticed";
import { QuietNote } from "../ui/QuietNote";

const LANGUAGE: Record<PieceLanguage, string | null> = { en: "English", hi: "हिन्दी", "hi-Latn": "Hinglish", mixed: null };

const ROLL_BAR_HEIGHT = 36;
const SWIPE_WIDTH = 210;

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

type Props = {
  wide: boolean;
  showMenuButton: boolean;
  onMenu: () => void;
  seasonSet: SeasonSet;
  groups: SeasonGroup<LibraryItem>[] | null;
  /** What the list is narrowed to: a season as it reads on its own ("Monsoon 2025"), or Drafts or Finished. */
  narrowedTo: { label: string; clear: string } | null;
  onClearNarrowing: () => void;
  /** The writing style the list is narrowed to (kept in the address), and choosing another. */
  style: PieceStyle | null;
  onStyle: (style: PieceStyle | null) => void;
  onOpen: (id: string) => void;
  onSetStatus?: (id: string, status: PieceStatus) => Promise<void>;
  onSetInMemory?: (id: string, include: boolean) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
};

// All writing: every piece, grouped by the season it was written in, newest first.
// Each row is the writer's own first lines, with Marginalia Glide (desktop) and Swipe (phone)
// for quick actions without opening the piece.
export function AllWriting({
  wide,
  showMenuButton,
  onMenu,
  seasonSet,
  groups: all,
  narrowedTo,
  onClearNarrowing,
  style,
  onStyle,
  onOpen,
  onSetStatus,
  onSetInMemory,
  onDelete
}: Props) {
  const noticed = useNoticed();
  const counts = useMemo(() => styleCounts(all?.flatMap((g) => g.items) ?? []), [all]);
  const activeStyle = style && counts.some((c) => c.style === style) ? style : null;
  useEffect(() => {
    if (all && style && !activeStyle) onStyle(null);
  }, [all, style, activeStyle, onStyle]);
  const groups = useMemo(() => (all ? withStyle(all, activeStyle) : null), [all, activeStyle]);
  const total = groups?.reduce((n, g) => n + g.items.length, 0) ?? 0;

  // Quick-action UI state: swiped row (phone), inline delete confirmation, busy flag, and quiet note.
  const [swipedId, setSwipedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionNote, setActionNote] = useState<string | null>(null);
  const touchOrigin = useRef<{ id: string; x: number; y: number } | null>(null);

  useEffect(() => {
    if (!actionNote) return;
    const t = setTimeout(() => setActionNote(null), 2600);
    return () => clearTimeout(t);
  }, [actionNote]);

  // Desktop: a column beside the paper lists the seasons and marks the one being read.
  const scroller = useRef<HTMLDivElement>(null);
  const sections = useRef(new Map<string, HTMLElement>());
  const [reading, setReading] = useState<string | null>(null);
  useEffect(() => {
    const el = scroller.current;
    if (!el || !groups?.length) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const top = el.getBoundingClientRect().top + ROLL_BAR_HEIGHT + 1;
        let current = groups[0]!.key;
        for (const g of groups) {
          const section = sections.current.get(g.key);
          if (section && section.getBoundingClientRect().top <= top) current = g.key;
        }
        const scrolls = el.scrollHeight > el.clientHeight + 2;
        if (scrolls && el.scrollTop + el.clientHeight >= el.scrollHeight - 2) current = groups[groups.length - 1]!.key;
        setReading(current);
      });
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", update);
    };
  }, [groups]);

  const seasonList = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = seasonList.current;
    const item = list?.querySelector<HTMLElement>('[aria-current="location"]');
    if (!list || !item) return;
    const top = item.offsetTop;
    const bottom = top + item.offsetHeight;
    const reduce = prefersReducedMotion();
    const to =
      top < list.scrollTop + 8 ? top - 40 : bottom > list.scrollTop + list.clientHeight - 8 ? bottom - list.clientHeight + 40 : null;
    if (to !== null) list.scrollTo({ top: Math.max(0, to), behavior: reduce ? "auto" : "smooth" });
  }, [reading]);

  const readingNow = groups?.length ? (reading && groups.some((g) => g.key === reading) ? reading : groups[0]!.key) : null;
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [activeStyle]);
  const jumpTo = (key: string) => {
    const reduce = prefersReducedMotion();
    sections.current.get(key)?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  };

  const handleToggleStatus = async (item: LibraryItem) => {
    if (!onSetStatus || busyId === item.id) return;
    const next: PieceStatus = item.status === "finished" ? "draft" : "finished";
    setConfirmDeleteId(null);
    setBusyId(item.id);
    try {
      await onSetStatus(item.id, next);
      setActionNote(next === "finished" ? "Marked finished" : "Returned to drafts");
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleMemory = async (item: LibraryItem) => {
    if (!onSetInMemory || busyId === item.id) return;
    const next = !item.includeInMemory;
    setConfirmDeleteId(null);
    setBusyId(item.id);
    try {
      await onSetInMemory(item.id, next);
      setActionNote(next ? "Ink remembers this" : "Kept out of Echoes");
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async (item: LibraryItem) => {
    if (!onDelete || busyId === item.id) return;
    setBusyId(item.id);
    try {
      await onDelete(item.id);
      setConfirmDeleteId(null);
      setSwipedId(null);
      setActionNote("Piece deleted");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <div className={`flex shrink-0 items-center justify-between gap-2 ${wide ? "h-14 pr-4 pl-4" : "h-[52px] border-b border-line pr-3 pl-1"}`}>
        <div className="flex min-w-0 items-center gap-2">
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
          <span className={`whitespace-nowrap ${showMenuButton ? "" : "pl-2.5"}`}>All writing</span>
          {narrowedTo && (
            <>
              <span className="text-ink-muted">/</span>
              <span className="truncate">{narrowedTo.label}</span>
            </>
          )}
        </div>
        {actionNote && (
          <div className="shrink-0">
            <QuietNote>{actionNote}</QuietNote>
          </div>
        )}
      </div>

      {/* No top padding on the scroll box itself, so season labels stick flush to its top edge. */}
      <FadeScroll scrollbar="visible" ref={scroller} className={`grow px-[var(--page-gutter)] ${wide ? "pb-12" : "pb-14"}`}>
        <div className={`mx-auto max-w-[680px] ${wide ? "pt-7" : "pt-5"}`}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h1 className={`m-0 font-display font-normal ${wide ? "text-[30px] leading-9" : "text-[26px] leading-8"}`}>
              {narrowedTo?.label ?? "All writing"}
            </h1>
            {groups && (
              <div className="text-[13px] text-ink-muted">
                {total} {total === 1 ? "piece" : "pieces"}
              </div>
            )}
          </div>

          {narrowedTo && (
            <div className="mt-3 flex">
              <button
                type="button"
                onClick={onClearNarrowing}
                aria-label={narrowedTo.clear}
                className={`touch-44 flex cursor-pointer items-center gap-1.5 rounded-full border border-accent bg-surface py-1.5 pr-2.5 pl-3 text-[13px] text-accent transition-colors duration-150 hover:bg-surface-hover ${focusRing}`}
              >
                {narrowedTo.label}
                <CloseIcon size={14} />
              </button>
            </div>
          )}

          {/* Style filter pills */}
          {all && counts.length > 0 && (
            <div role="group" aria-label="Writing style" className="mt-4 flex flex-wrap gap-x-1.5 gap-y-2.5 text-[13px] leading-5">
              {[{ style: null, label: "All", count: null }, ...counts.map((c) => ({ style: c.style, label: STYLE_PLURAL[c.style], count: c.count }))].map((option) => {
                const on = option.style === activeStyle;
                return (
                  <button
                    key={option.label}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      onStyle(option.style);
                      setReading(null);
                    }}
                    className={`touch-44 cursor-pointer rounded-full border-0 px-3 py-1.5 transition-colors duration-150 motion-reduce:transition-none ${
                      on ? "bg-surface-hover font-medium text-ink" : "bg-transparent text-ink-muted hover:bg-row-hover hover:text-ink"
                    } ${focusRing}`}
                  >
                    {option.label}
                    {option.count !== null && <span className="ml-1.5 font-normal text-ink-muted">{option.count}</span>}
                  </button>
                );
              })}
            </div>
          )}

          {/* Only on the whole list: narrowed to a season, a filter or a style, the list starts under the title. */}
          {!narrowedTo && !activeStyle && groups && total > 0 && noticed && <Noticed noticed={noticed} seasonSet={seasonSet} />}

          {!groups && <AllWritingSkeleton />}
          {groups && total === 0 && <p className="mt-7 mb-0 text-ink-muted">Nothing here yet.</p>}

          {groups && groups.length > 0 && (
            <>
              {groups[0]!.divider && <div className="mt-7 text-center text-[12px] text-ink-muted">{groups[0]!.divider}</div>}
              <RollingSeason key={activeStyle ?? "all"} groups={groups} reading={readingNow!} first={!groups[0]!.divider} />
            </>
          )}

          {groups?.map((group, i) => (
            <section
              key={group.key}
              aria-label={group.text}
              ref={(el) => {
                if (el) sections.current.set(group.key, el);
                else sections.current.delete(group.key);
              }}
            >
              {i === 0 ? (
                <h2 className="sr-only">{group.text}</h2>
              ) : (
                <>
                  {group.divider && <div className="mt-7 text-center text-[12px] text-ink-muted">{group.divider}</div>}
                  <h2 className={`-mx-3 m-0 border-b border-line/60 px-3 pt-2 pb-2 text-[13px] leading-[18px] font-normal text-ink-muted ${group.divider ? "mt-1" : "mt-5"}`}>
                    {group.text} · {group.items.length}
                  </h2>
                </>
              )}
              <div className="mt-1 flex flex-col gap-0.5">
                {group.items.map((item) => {
                  const isSwiped = !wide && swipedId === item.id;
                  const isConfirming = confirmDeleteId === item.id;
                  const isBusy = busyId === item.id;
                  const titleText = headline(item) ?? "Untitled";
                  const subText = excerpt(item);
                  const finLabel = item.status === "finished" ? "Unfinish" : "Finish";
                  const memLabel = item.includeInMemory ? "Keep out" : "Remember";

                  return (
                    <div
                      key={item.id}
                      onMouseLeave={() => {
                        if (confirmDeleteId === item.id) setConfirmDeleteId(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          setConfirmDeleteId(null);
                          setSwipedId(null);
                        }
                      }}
                      className={`group relative -mx-3 overflow-hidden rounded-lg transition-opacity duration-150 ${isBusy ? "opacity-60" : ""}`}
                    >
                      {/* Phone swipe-under tray */}
                      {!wide && (onSetStatus || onSetInMemory || onDelete) && (
                        <div
                          style={{ width: SWIPE_WIDTH }}
                          aria-hidden={!isSwiped}
                          className={`absolute inset-y-0 right-0 flex items-stretch border-l border-line bg-sheet transition-opacity duration-150 ${
                            isSwiped ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"
                          }`}
                        >
                          {onSetStatus && (
                            <button
                              type="button"
                              tabIndex={isSwiped ? 0 : -1}
                              disabled={isBusy}
                              onClick={() => void handleToggleStatus(item)}
                              className="flex flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 border-0 bg-transparent px-1 text-[11.5px] font-medium text-ink transition-colors hover:bg-row-hover"
                            >
                              <CheckCircleIcon size={15} />
                              <span className="whitespace-nowrap">{item.status === "finished" ? "Draft" : "Finish"}</span>
                            </button>
                          )}
                          {onSetInMemory && (
                            <button
                              type="button"
                              tabIndex={isSwiped ? 0 : -1}
                              disabled={isBusy}
                              onClick={() => void handleToggleMemory(item)}
                              className="flex flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 border-0 border-l border-line bg-transparent px-1 text-[11.5px] font-medium text-ink transition-colors hover:bg-row-hover"
                            >
                              <MemoryDotIcon off={!item.includeInMemory} />
                              <span className="whitespace-nowrap">{item.includeInMemory ? "Keep out" : "Remember"}</span>
                            </button>
                          )}
                          {onDelete && (
                            <button
                              type="button"
                              tabIndex={isSwiped ? 0 : -1}
                              disabled={isBusy}
                              onClick={() => (isConfirming ? void handleConfirmDelete(item) : setConfirmDeleteId(item.id))}
                              className={`flex flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 border-0 border-l border-line px-1 text-[11.5px] font-medium transition-colors ${
                                isConfirming ? "bg-danger text-on-ink" : "bg-transparent text-danger hover:bg-row-hover"
                              }`}
                            >
                              <TrashIcon size={15} />
                              <span className="whitespace-nowrap">{isConfirming ? "Confirm" : "Delete"}</span>
                            </button>
                          )}
                        </div>
                      )}

                      {/* Foreground paper row */}
                      <div
                        style={isSwiped ? { transform: `translateX(-${SWIPE_WIDTH}px)` } : undefined}
                        onTouchStart={(e) => {
                          if (wide || e.touches.length !== 1) return;
                          touchOrigin.current = { id: item.id, x: e.touches[0]!.clientX, y: e.touches[0]!.clientY };
                        }}
                        onTouchEnd={(e) => {
                          if (wide || !touchOrigin.current || touchOrigin.current.id !== item.id) return;
                          const t = e.changedTouches[0];
                          if (!t) return;
                          const dx = t.clientX - touchOrigin.current.x;
                          const dy = Math.abs(t.clientY - touchOrigin.current.y);
                          touchOrigin.current = null;
                          if (dy > 32) return;
                          if (dx < -38) {
                            setConfirmDeleteId(null);
                            setSwipedId(item.id);
                          } else if (dx > 38 && isSwiped) {
                            setConfirmDeleteId(null);
                            setSwipedId(null);
                          }
                        }}
                        className={`relative flex items-center gap-2 rounded-lg bg-surface px-3 py-3.5 transition-[background-color,transform] duration-200 ease-out motion-reduce:transition-none ${
                          isSwiped ? "" : "hover:bg-surface-hover"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (isSwiped) {
                              setSwipedId(null);
                              setConfirmDeleteId(null);
                              return;
                            }
                            onOpen(item.id);
                          }}
                          className={`min-w-0 flex-1 cursor-pointer border-0 bg-transparent p-0 text-left text-ink ${focusRing}`}
                        >
                          <div
                            className={`truncate font-serif text-[1.0625rem] leading-[1.45] transition-[color,padding] duration-150 motion-reduce:transition-none ${
                              wide && (onSetStatus || onSetInMemory || onDelete)
                                ? isConfirming
                                  ? "pr-[260px]"
                                  : "group-hover:pr-[230px] group-focus-within:pr-[230px]"
                                : ""
                            } ${
                              headline(item) ? "text-ink" : "text-ink-muted"
                            }`}
                          >
                            {titleText}
                          </div>
                          {subText && (
                            <div className="mt-0.5 line-clamp-2 font-serif text-[0.9375rem] leading-[1.45] text-ink-muted">{subText}</div>
                          )}
                          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12px] leading-4 text-ink-muted">
                            <span>{meta(item)}</span>
                            {item.status === "finished" && (
                              <span className="inline-flex items-center rounded-full border border-accent/35 px-2 py-0.5 text-[11px] leading-none text-accent">
                                Finished
                              </span>
                            )}
                            {!item.includeInMemory && (
                              <span className="inline-flex items-center rounded-full border border-dashed border-line-strong px-2 py-0.5 text-[11px] leading-none text-ink-muted">
                                Out of Echoes
                              </span>
                            )}
                          </div>
                        </button>

                        {/* Phone quick-action trigger */}
                        {!wide && (onSetStatus || onSetInMemory || onDelete) && (
                          <button
                            type="button"
                            aria-label={isSwiped ? "Close quick actions" : "Quick actions"}
                            aria-expanded={isSwiped}
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteId(null);
                              setSwipedId(isSwiped ? null : item.id);
                            }}
                            className={`touch-44 flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink ${focusRing}`}
                          >
                            <MoreDotsIcon />
                          </button>
                        )}
                      </div>

                      {/* Desktop Marginalia Glide frosted pill */}
                      {wide && (onSetStatus || onSetInMemory || onDelete) && (
                        <div
                          className={`absolute top-2.5 right-2.5 z-10 flex items-center gap-0.5 rounded-full border border-[var(--glass-border)] bg-[var(--glass-bg)] px-1.5 py-1 shadow-[var(--shadow-glass)] backdrop-blur-md backdrop-saturate-110 transition-all duration-150 motion-reduce:transition-none ${
                            isConfirming
                              ? "pointer-events-auto translate-x-0 opacity-100"
                              : "pointer-events-none translate-x-1.5 opacity-0 group-hover:pointer-events-auto group-hover:translate-x-0 group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:translate-x-0 group-focus-within:opacity-100"
                          }`}
                        >
                          {onSetStatus && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleToggleStatus(item)}
                              aria-label={`${finLabel}: ${titleText}`}
                              title={item.status === "finished" ? "Mark unfinished" : "Mark finished"}
                              className={`flex h-7 cursor-pointer items-center gap-1 rounded-full border-0 bg-transparent px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors hover:bg-row-hover ${
                                item.status === "finished" ? "text-accent" : "text-ink-muted hover:text-ink"
                              } ${focusRing}`}
                            >
                              <CheckCircleIcon size={14} />
                              <span>{finLabel}</span>
                            </button>
                          )}
                          {onSetInMemory && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleToggleMemory(item)}
                              aria-label={`${item.includeInMemory ? "Keep out of Echoes" : "Let Ink remember this"}: ${titleText}`}
                              title={item.includeInMemory ? "Keep out of Echoes" : "Let Ink remember this"}
                              className={`flex h-7 cursor-pointer items-center gap-1 rounded-full border-0 bg-transparent px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors hover:bg-row-hover ${
                                !item.includeInMemory ? "text-ink" : "text-ink-muted hover:text-ink"
                              } ${focusRing}`}
                            >
                              <MemoryDotIcon off={!item.includeInMemory} />
                              <span>{memLabel}</span>
                            </button>
                          )}
                          {onDelete && (
                            isConfirming ? (
                              <div className="flex items-center gap-1 pl-0.5">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleConfirmDelete(item)}
                                  className={`h-7 cursor-pointer rounded-full border-0 bg-danger px-2.5 text-[12px] font-medium whitespace-nowrap text-on-ink transition-opacity hover:opacity-90 ${focusRing}`}
                                >
                                  Delete?
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => setConfirmDeleteId(null)}
                                  className={`h-7 cursor-pointer rounded-full border-0 bg-transparent px-2 text-[12px] text-ink-muted hover:bg-row-hover hover:text-ink ${focusRing}`}
                                >
                                  Keep
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmDeleteId(item.id)}
                                aria-label={`Delete: ${titleText}`}
                                title="Delete piece"
                                className={`flex h-7 cursor-pointer items-center gap-1 rounded-full border-0 bg-transparent px-2 text-[12px] font-medium whitespace-nowrap text-danger transition-colors hover:bg-row-hover ${focusRing}`}
                              >
                                <TrashIcon size={14} />
                              </button>
                            )
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </FadeScroll>

      {wide && (
        <SideColumn>
          {!groups && <AllWritingSideSkeleton />}
          {groups && groups.length > 0 && <SeasonPainting reading={readingNow!} />}
          {groups && groups.length > 0 && (
            <nav aria-label="Seasons on this page" className="mt-6 flex min-h-0 flex-col">
              <div className="shrink-0 pb-2 text-[13px] text-ink-muted">Seasons</div>
              <FadeScroll ref={seasonList} className="relative -mx-1 min-h-0 px-1">
                <ul className="m-0 list-none border-l border-line p-0">
                  {groups.map((g) => {
                    const active = g.key === readingNow;
                    return (
                      <li key={g.key}>
                        {g.divider && <div className="pt-2.5 pb-1 pl-4 text-[12px] leading-4 text-ink-muted">{g.divider}</div>}
                        <PlaceLink label={g.label} active={active} onClick={() => jumpTo(g.key)} />
                      </li>
                    );
                  })}
                </ul>
              </FadeScroll>
            </nav>
          )}
          {import.meta.env.DEV && (
            <div className="mt-auto w-full max-w-[300px] shrink-0 pt-6">
              <AdSlot />
            </div>
          )}
        </SideColumn>
      )}
    </>
  );
}

function MoreDotsIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="1.75" />
      <circle cx="12" cy="12" r="1.75" />
      <circle cx="19" cy="12" r="1.75" />
    </svg>
  );
}

function MemoryDotIcon({ off }: { off: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="8" strokeDasharray={off ? "3 3" : undefined} />
      {!off && <circle cx="12" cy="12" r="2.5" fill="currentColor" stroke="none" />}
    </svg>
  );
}

function TrashIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7" />
    </svg>
  );
}

// The season label pinned to the top of the list. When the season being read changes it rolls
// to the new name (a later season comes up from below, an earlier one down from above).
function RollingSeason({ groups, reading, first }: { groups: SeasonGroup<LibraryItem>[]; reading: string; first: boolean }) {
  const [roll, setRoll] = useState<{ step: number; from: string | null; dir: "up" | "down" }>({ step: 0, from: null, dir: "up" });
  const shown = useRef(reading);
  useEffect(() => {
    if (reading === shown.current) return;
    const index = (key: string) => groups.findIndex((g) => g.key === key);
    const dir = index(reading) > index(shown.current) ? "up" : "down";
    setRoll((r) => ({ step: r.step + 1, from: shown.current, dir }));
    shown.current = reading;
  }, [reading, groups]);

  const label = (key: string | null) => {
    const g = groups.find((x) => x.key === key);
    return g ? `${g.text} · ${g.items.length}` : "";
  };

  return (
    <div
      aria-hidden="true"
      style={{ height: ROLL_BAR_HEIGHT }}
      className={`sticky top-0 z-20 -mx-3 box-border overflow-hidden border-b border-line/60 bg-[var(--glass-bg)] px-3 text-[13px] leading-[18px] text-ink-muted backdrop-blur-md ${first ? "mt-5" : "mt-1"}`}
    >
      {roll.from && roll.step > 0 && (
        <div key={`out-${roll.step}`} className={`absolute inset-x-3 top-2 ${roll.dir === "up" ? "season-roll-out-up" : "season-roll-out-down"}`}>
          {label(roll.from)}
        </div>
      )}
      <div
        key={`in-${roll.step}`}
        className={`absolute inset-x-3 top-2 ${roll.step > 0 ? (roll.dir === "up" ? "season-roll-in-up" : "season-roll-in-down") : ""}`}
      >
        {label(reading)}
      </div>
    </div>
  );
}

// A row's headline: the writer's title, else the piece's first line.
function headline(item: LibraryItem): string | null {
  return item.title ?? item.lines[0] ?? null;
}

// The quiet line under it: the next line of the piece (a notes page whose first line is its
// title heading moves on to the line after).
function excerpt(item: LibraryItem): string | null {
  const title = item.title?.trim();
  const rest = title ? item.lines.filter((line) => line.trim() !== title) : item.lines.slice(1);
  return rest[0] ?? null;
}

// "Today · English", "Aug · हिन्दी".
function meta(item: LibraryItem, now: Date = new Date()): string {
  return [when(new Date(item.createdAt), now), item.language ? LANGUAGE[item.language] : null]
    .filter(Boolean)
    .join(" · ");
}

function when(date: Date, now: Date): string {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(date)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString("en", sameYear ? { month: "short", day: "numeric" } : { month: "short", year: "numeric" });
}
