import type { PieceStatus } from "@ink/schemas";
import { useEffect, useRef, useState } from "react";
import { ALL_WRITING, PICTURES, PROFILE, allAddress } from "../lib/route";
import { groupByYear } from "../lib/seasons";
import { FadeScroll } from "../ui/FadeScroll";
import { SidebarSeasonsSkeleton } from "../ui/Skeleton";
import { MenuCount, MenuDivider, MenuFoot, MenuLabel, MenuRow } from "../ui/MenuRow";
import { ChevronIcon, CloseIcon, DocumentIcon, PencilIcon, PictureIcon, SearchIcon, SeasonIcon } from "./icons";

// Which screen is open. "write" is a new page (the only time Write is marked); "piece" is a saved
// piece, marked by its season instead.
export type Screen = "write" | "piece" | "all" | "pictures" | "profile";

export type SeasonLink = { key: string; label: string; divider: string | null; count: number };

type Props = {
  phone?: boolean;
  invitation?: { start: () => void; dismiss: () => void } | undefined;
  /** Who is signed in: the pen name, else the email. */
  name: string;
  screen: Screen;
  seasons: SeasonLink[];
  /** The season All writing is narrowed to. */
  activeSeason: string | null;
  /** Drafts or Finished, when All writing is narrowed to one of them (never together with a season). */
  activeFilter: PieceStatus | null;
  /** How many pieces are drafts and how many are finished. */
  counts: Record<PieceStatus, number>;
  /** How many pictures the writer has saved. */
  pictureCount?: number | null;
  /** The library has answered. Until then the counts and the seasons are not known, and say nothing. */
  loaded: boolean;
  showLibrary?: boolean;
  /** True when the library request failed. */
  failed?: boolean;
  onRetry?: () => void;
  onClose: () => void;
  onSearch: () => void;
  onWrite: () => void;
  onAll: () => void;
  onPictures: () => void;
  onSeason: (key: string) => void;
  onFilter: (status: PieceStatus) => void;
  onProfile: () => void;
};

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const YEARS_KEY = "ink-menu-years";
const EARLY_RELEASE_DISMISSED_KEY = "ink-early-release-dismissed";
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
const MOD_KEY = isMac ? "⌘" : "Ctrl";

// The earlier years the writer has opened, remembered on this device.
function readOpenYears(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(YEARS_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((y): y is string => typeof y === "string") : [];
  } catch {
    return [];
  }
}

// The menu: search, Write, All writing, Pictures and the seasons, with the account at the foot.
// Desktop: a side sheet from the left edge. Phone: the left side of the sliding track.
export function Sidebar(props: Props) {
  const { phone = false, name, screen, seasons, activeSeason, activeFilter, counts, pictureCount = null, loaded, failed = false, onRetry, onClose, onSearch, onWrite, onAll, onPictures, onSeason, onFilter, onProfile } = props;
  const [openYears, setOpenYears] = useState(readOpenYears);
  const [justOpenedYear, setJustOpenedYear] = useState<string | null>(null);
  const [showEarlyRelease, setShowEarlyRelease] = useState(() => {
    try {
      return localStorage.getItem(EARLY_RELEASE_DISMISSED_KEY) !== "1";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(YEARS_KEY, JSON.stringify(openYears));
    } catch {
      // Storage blocked: the years start folded next time.
    }
  }, [openYears]);
  // Arriving at a season of a folded year (from All writing, a piece, search) opens that year.
  const activeYear = activeSeason?.split("-")[0];
  useEffect(() => {
    if (activeYear) setOpenYears((years) => (years.includes(activeYear) ? years : [...years, activeYear]));
  }, [activeYear]);
  // Opening a year adds rows below the one tapped, often past the bottom of the list; bring the
  // year to the top so the writer sees what opened (it just stops where the list ends).
  const list = useRef<HTMLDivElement>(null);
  const showYear = (row: HTMLElement) =>
    requestAnimationFrame(() => {
      const box = list.current;
      if (!box) return;
      const top = box.scrollTop + row.getBoundingClientRect().top - box.getBoundingClientRect().top - 8;
      box.scrollTo({ top, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    });
  const toggleYear = (year: string, open: boolean) => {
    setJustOpenedYear(open ? null : year);
    setOpenYears((years) => (open ? years.filter((y) => y !== year) : [...years.filter((y) => y !== year), year]));
  };

  const totalWriting = counts.draft + counts.finished;
  const initial = (name.trim()[0] ?? "I").toUpperCase();

  return (
    <nav
      aria-label="Main"
      tabIndex={-1}
      className={`box-border flex h-full shrink-0 flex-col overflow-y-auto bg-sheet px-3 py-4 outline-none ${
        phone ? "w-[var(--phone-sheet-width)] border-r border-line" : "w-[var(--sheet-width)] rounded-r-panel border border-l-0 border-line"
      }`}
    >
      {/* The top stays put: Ink, close/hide, Search and Write. Only the list below scrolls. */}
      <div className="shrink-0">
        <div className="flex items-center justify-between px-2 pt-0.5 pb-3">
          <div className="font-display text-[1.5rem] leading-none font-medium">Ink</div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            title={phone ? "Close menu" : `Hide menu (${MOD_KEY}\\)`}
            className={`relative flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-ink-muted transition-colors duration-150 hover:bg-row-hover hover:text-ink motion-reduce:transition-none before:absolute before:-inset-1.5 before:content-[''] ${focusRing}`}
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <MenuRow
          data-tour="search"
          field
          icon={<SearchIcon />}
          onClick={onSearch}
          trailing={<kbd className="hidden rounded-sm border border-line-strong bg-ground px-1.5 font-sans text-[0.75rem] text-ink-muted [@media(pointer:fine)]:inline">{MOD_KEY} K</kbd>}
        >
          <span className="text-ink-muted">Search</span>
        </MenuRow>

        <div className="mt-1.5">
          <MenuRow icon={<PencilIcon />} onClick={onWrite} selected={screen === "write"}>
            Write
          </MenuRow>
        </div>
      </div>

      <MenuDivider className="mt-2.5" />
      <FadeScroll data-tour="library" ref={list} scrollbar="scrolling" className={`-mx-3 grow px-3 pt-2.5 pb-2 ${props.showLibrary ? "min-h-[min(270px,100%)]" : "min-h-16"}`}>
        <MenuLabel>Library</MenuLabel>
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
          <li>
            <MenuRow
              href={ALL_WRITING}
              icon={<DocumentIcon />}
              onClick={onAll}
              selected={screen === "all" && !activeSeason && !activeFilter}
              trailing={loaded && totalWriting > 0 && <MenuCount>{totalWriting}</MenuCount>}
            >
              All writing
            </MenuRow>
          </li>
          {/* Drafts and Finished narrow All writing, in an indented sub-list so active pills wrap cleanly. */}
          <li>
            <ul className="m-0 ml-4 flex list-none flex-col gap-0.5 border-l border-line py-0.5 pl-2">
              {(["draft", "finished"] as const).map((status) => {
                const active = screen === "all" && activeFilter === status;
                return (
                  <li key={status}>
                    <MenuRow
                      href={allAddress({ filter: status })}
                      selected={active}
                      onClick={() => onFilter(status)}
                      trailing={loaded && counts[status] > 0 && <MenuCount>{counts[status]}</MenuCount>}
                    >
                      {status === "draft" ? "Drafts" : "Finished"}
                    </MenuRow>
                  </li>
                );
              })}
            </ul>
          </li>
          <li>
            <MenuRow
              href={PICTURES}
              icon={<PictureIcon size={17} />}
              onClick={onPictures}
              selected={screen === "pictures"}
              trailing={pictureCount !== null && pictureCount > 0 && <MenuCount>{pictureCount}</MenuCount>}
            >
              Pictures
            </MenuRow>
          </li>
        </ul>

        {!loaded && !failed && (
          <>
            <MenuDivider className="my-2.5" />
            <SidebarSeasonsSkeleton />
          </>
        )}
        {!loaded && failed && (
          <>
            <MenuDivider className="my-2.5" />
            <div className="px-3 py-2 text-[0.8125rem] leading-5 text-ink-muted">
              <p className="m-0">Couldn’t load seasons.</p>
              {onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className={`mt-1 cursor-pointer border-0 bg-transparent p-0 text-[0.8125rem] font-medium text-accent underline underline-offset-2 ${focusRing}`}
                >
                  Try again
                </button>
              )}
            </div>
          </>
        )}
        {loaded && seasons.length > 0 && (
          <>
            <MenuDivider className="my-2.5" />
            <MenuLabel>Seasons</MenuLabel>
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
              {groupByYear(seasons).map((group) => {
                // This year's seasons are always listed. An earlier year is one quiet row that opens in
                // place (arriving at a season in a folded year opens that year).
                const open = group.thisYear || openYears.includes(group.year);
                const animate = !group.thisYear && justOpenedYear === group.year;
                const yearListId = `season-year-${group.year}`;
                return (
                  <li key={group.year} className="flex flex-col gap-0.5">
                    {!group.thisYear && (
                      <MenuRow
                        tone={open ? "ink" : "muted"}
                        selected={false}
                        icon={
                          <span className={`inline-flex transition-transform duration-150 motion-reduce:transition-none ${open ? "rotate-0" : "-rotate-90"}`}>
                            <ChevronIcon size={14} />
                          </span>
                        }
                        onClick={(e) => {
                          toggleYear(group.year, open);
                          if (!open) showYear(e.currentTarget);
                        }}
                        aria-expanded={open}
                        aria-controls={yearListId}
                        className={open ? "font-medium" : ""}
                        trailing={<MenuCount>{group.items.reduce((n, s) => n + s.count, 0)}</MenuCount>}
                      >
                        {group.year}
                      </MenuRow>
                    )}
                    {open && (
                      <ul
                        id={yearListId}
                        className={`m-0 flex list-none flex-col gap-0.5 ${
                          group.thisYear ? "p-0" : `ml-4 border-l border-line pl-2 ${animate ? "year-open" : ""}`
                        }`}
                      >
                        {group.items.map((s) => {
                          const active = s.key === activeSeason;
                          return (
                            <li key={s.key}>
                              <MenuRow
                                href={allAddress({ season: s.key })}
                                icon={<SeasonIcon name={s.key.split("-")[1] ?? ""} />}
                                onClick={() => onSeason(s.key)}
                                selected={active}
                                trailing={<MenuCount>{s.count}</MenuCount>}
                              >
                                {s.label}
                              </MenuRow>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </FadeScroll>

      {showEarlyRelease && (
        <div className="shrink-0">
          <MenuDivider className="mb-2.5" />
          <div className="flex items-center justify-between gap-1 px-2 py-1.5">
            <div className="min-w-0">
              <div className="text-[13.5px] font-medium text-ink">Early release</div>
              <div className="text-[12px] leading-4 text-ink-muted">All current features are free to use.</div>
            </div>
            <button type="button" aria-label="Dismiss early release note" onClick={(event) => {
              event.currentTarget.closest("nav")?.querySelector<HTMLElement>('[href="/profile"]')?.focus();
              setShowEarlyRelease(false);
              try { localStorage.setItem(EARLY_RELEASE_DISMISSED_KEY, "1"); } catch { /* Storage may be unavailable. */ }
            }} className={`touch-44 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-ink-muted hover:text-ink ${focusRing}`}>
              <CloseIcon />
            </button>
          </div>
        </div>
      )}

      {props.invitation && (
        <div className="shrink-0">
          <MenuDivider className="mb-2.5" />
          <div className="flex items-center justify-between gap-1 rounded-md px-2 py-1.5 hover:bg-row-hover">
            <button type="button" onClick={props.invitation.start}
              className={`flex min-h-11 min-w-0 grow cursor-pointer flex-col justify-center rounded-md border-0 bg-transparent p-0 text-left wide:min-h-0 ${focusRing}`}>
              <span className="text-[13.5px] font-medium text-ink">Take a quick tour</span>
              <span className="text-[12px] leading-4 text-ink-muted">5 quiet stops · 1 min</span>
            </button>
            <button type="button" aria-label="Dismiss tour invitation" onClick={(event) => {
              event.currentTarget.closest("nav")?.querySelector<HTMLElement>('[href="/profile"]')?.focus();
              props.invitation?.dismiss();
            }} className={`touch-44 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-ink-muted hover:text-ink ${focusRing}`}>
              <CloseIcon />
            </button>
          </div>
        </div>
      )}

      {/* The way to the profile: quiet monogram, the writer's name, "Profile" under it, and a chevron. */}
      <MenuFoot>
        <MenuRow
          href={PROFILE}
          tall
          selected={screen === "profile"}
          onClick={onProfile}
          icon={
            <span aria-hidden className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-line bg-surface-hover font-sans text-[0.75rem] font-medium text-ink-muted">
              {initial}
            </span>
          }
          trailing={
            <span className="shrink-0 -rotate-90 text-ink-muted">
              <ChevronIcon size={16} />
            </span>
          }
        >
          <span className="block truncate text-[0.875rem] font-medium leading-5">{name}</span>
          <span className="block text-[0.75rem] font-normal leading-4 text-ink-muted">Profile</span>
        </MenuRow>
      </MenuFoot>
    </nav>
  );
}
