import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import type { PieceStatus, PieceStyle, RelatedNote } from "@ink/schemas";
import { clearOAuthReturnPath } from "../auth/helpers";
import { clearAllOnboardingDrafts } from "../onboarding/onboardingState";
import type { Account } from "../lib/account";
import { pieces } from "../lib/api";
import { bufferKey } from "../lib/buffer";
import { buffer, sync } from "../lib/localSave";
import { onSaved } from "../lib/savedEvents";
import { clearOverlayState, closeOverlayLocation, currentUrl, isSearchHistoryEntry, overlayHistoryState, pushLocation, replaceLocation, replaceUrl, useLocation } from "../lib/location";
import { clearBesideState, clearWriterBesideStates } from "../lib/reading";
import { allAddress, FILES, PROFILE, parseAllQuery, parsePieceQuery, parseRoute, pieceAddress, searchIsOpen, withPieceQuery, withSearch, type AllQuery, type HistoryVersionParam, type HistoryViewMode, type PieceQuery } from "../lib/route";
import { deviceTimeZone, groupBySeason, resolveSeasonSet, seasonText } from "../lib/seasons";
import { supabase } from "../lib/supabase";
import { NARROW_PAPER, READER_GAP, desktopLayout, sheetRoom } from "../lib/beside";
import { useViewportWidth } from "../lib/useViewportWidth";
import { useWide } from "../lib/layout";
import { useDocumentTitle } from "../lib/useDocumentTitle";
import { STYLE_ORDER, STYLE_PLURAL } from "../lib/styleFilter";
import { FadeScroll } from "../ui/FadeScroll";
import { MenuCount, MenuLabel, MenuRow } from "../ui/MenuRow";
import { RecentWritingSkeleton } from "../ui/Skeleton";
import { AllWriting } from "./AllWriting";
import { BesidePaper } from "./BesidePaper";
import { EchoesPanel } from "./EchoesPanel";
import { StyleIcon } from "./icons";
import { MarginNotices } from "./MarginNotices";
import { clearHistoryPdfPreviews, HistoryScreen } from "./HistoryScreen";
import { clearRoughSheetThumbnails } from "./RoughSheetThumbnail";
import { PicturesPage } from "./PicturesPage";
import { usePdfThumbnailCache } from "./pdfThumbnails";
import { NotHere } from "./NotHere";
import { PieceView } from "./PieceView";
import { Profile } from "./Profile";
import { SearchDialog } from "./SearchDialog";
import { clearSearchRecentState, readSearchRecentOpened } from "../lib/searchRecent";
import { UpdateNotice } from "./UpdateNotice";
import { Sidebar } from "./Sidebar";
import { ProductTour } from "../onboarding/ProductTour";
import { tourFor, type Stop } from "../onboarding/tourState";
import { useDesktopLayout } from "./useDesktopLayout";
import { clearLibraryCache, useLibrary } from "./useLibrary";
import { clearNoticedCache } from "./useNoticed";
import { clearStudyInputMode } from "./studySession";
import { usePieceDates } from "./usePieceDates";
import { newId } from "../lib/newId";
import { NOTE_SHOWN_MS } from "../ui/QuietNote";
import { useVisibleArea } from "../lib/visibleArea";
import { type PieceBridge } from "../lib/versionDiff";

type PhonePos = "menu" | "page" | "panel" | "reader";

// The track is menu · page · panel; each sheet is --phone-sheet-width wide (styles.css). The
// panel sits flush with the right edge, mirroring the menu on the left.
const PHONE_OFFSET: Record<PhonePos, string> = {
  menu: "0px",
  page: "calc(-1 * var(--phone-sheet-width))",
  panel: "calc(-2 * var(--phone-sheet-width))",
  // An older piece opened from the panel is one more screen after it, as wide as the phone.
  reader: "calc(-2 * var(--phone-sheet-width) - 100vw)"
};

const typingInPage = () => !!document.activeElement?.closest(".ProseMirror");
const EARLY_RELEASE_DISMISSED_KEY = "ink-early-release-dismissed";

// What the address says to show: a blank page, a piece to open, or All writing. A piece that
// cannot exist (`/p/nonsense`) is shown as not found, like someone else's piece; any other
// address the app does not know is "This page isn't here".
type Target = { id: string; open: boolean };
type View =
  | { kind: "piece"; target: Target }
  | { kind: "all"; season: string | null; filter: PieceStatus | null; style: PieceStyle | null }
  | { kind: "pictures" }
  | { kind: "profile" }
  | { kind: "unknown" };

const DEFAULT_ALL_QUERY: AllQuery = { season: null, filter: null, style: null };
const DEFAULT_PIECE_QUERY: PieceQuery = { focus: false, study: null, page: 1, history: false, version: null, view: "changes" };

function readRemembered(key: string): boolean | null {
  try {
    const value = localStorage.getItem(key);
    return value === null ? null : value === "1";
  } catch {
    return false;
  }
}
function remember(key: string, open: boolean) {
  try {
    localStorage.setItem(key, open ? "1" : "0");
  } catch {
    // Storage blocked: the menu just starts closed next time.
  }
}
function useRememberedOpen(key: string, startOpen = false) {
  const [open, setOpen] = useState(() => startOpen || readRemembered(key));
  const change = useCallback((value: boolean) => {
    remember(key, value);
    setOpen(value);
  }, [key]);
  return [open, change] as const;
}

function tourLayout(step: Stop, preferredMenu: boolean) {
  const menu = step === "library" || step === "search";
  const panel = step === "echoes";
  const position: PhonePos = menu ? "menu" : panel ? "panel" : "page";
  return { step, menu: menu || preferredMenu, panel, focus: false, position: position as PhonePos };
}

const SLIDE = "transition-[translate,opacity] duration-[360ms] ease-[cubic-bezier(0.2,0.7,0.2,1)] motion-reduce:transition-none";

export function WritingScreen({ account, userId, invite = false, firstLanding = false }: {
  invite?: boolean;
  firstLanding?: boolean;
  account: Account;
  userId: string;
}) {
  // Desktop or phone, from the app's one breakpoint (lib/layout.ts).
  const wide = useWide();
  const loc = useLocation();
  const route = useMemo(() => parseRoute(loc.pathname), [loc.pathname]);
  const [blankId, setBlankId] = useState(() => newId());
  const [missingRouteId] = useState(() => newId());
  const allQuery = useMemo(() => (route.kind === "all" ? parseAllQuery(loc.search) : DEFAULT_ALL_QUERY), [route.kind, loc.search]);
  const pieceQuery = useMemo(() => (route.kind === "piece" || route.kind === "new" ? parsePieceQuery(loc.search) : DEFAULT_PIECE_QUERY), [route.kind, loc.search]);
  const view: View = useMemo(() => {
    if (route.kind === "all") return { kind: "all", ...allQuery };
    if (route.kind === "profile") return { kind: "profile" };
    if (route.kind === "pictures") return { kind: "pictures" };
    if (route.kind === "piece") return { kind: "piece", target: { id: route.id, open: true } };
    if (route.kind === "missing") return { kind: "piece", target: { id: missingRouteId, open: true } };
    if (route.kind === "unknown") return { kind: "unknown" };
    return { kind: "piece", target: { id: blankId, open: false } };
  }, [route, allQuery, blankId, missingRouteId]);
  const pdfThumbnails = usePdfThumbnailCache(userId);
  const progress = useMemo(() => tourFor(userId), [userId]);
  const [invited, setInvited] = useState(() => invite && progress.invited());
  // The first desktop landing reveals the menu without saving an open preference.
  const [savedMenu, rememberMenu] = useRememberedOpen("ink-menu-open", firstLanding && wide);
  const preferredMenu = savedMenu ?? false;
  const [tour, setTour] = useState(() => {
    const step = progress.resume();
    return step ? tourLayout(step, preferredMenu) : null;
  });
  // The walkthrough borrows the live controls. Only the normal shell owns device preferences.
  const [preferredPanel, rememberPanel] = useRememberedOpen(`ink:panel-open:${userId}`);
  const menuOpen = tour?.menu ?? preferredMenu;
  const [writingId, setWritingId] = useState<string | null>(null);
  const fresh = view.kind === "piece" && !view.target.open;
  const choosing = fresh && writingId !== view.target.id && !tour;
  const panelOpen = tour?.panel ?? (!choosing && (preferredPanel ?? fresh));
  const setMenuOpen = useCallback((menu: boolean) => {
    if (tour) setTour({ ...tour, menu });
    else rememberMenu(menu);
  }, [tour, rememberMenu]);
  const setPanelOpen = (panel: boolean) => {
    if (tour) setTour({ ...tour, panel });
    else rememberPanel(panel);
  };
  // Search open is in the address (`search`, never the words): opening it adds a history step, so
  // Back, Escape or × closes it; a refresh or a link opens it again, empty.
  const searchOpen = searchIsOpen(loc.search);
  const openSearch = useCallback(() => {
    if (!searchIsOpen(window.location.search)) {
      pushLocation(window.location.pathname + withSearch(window.location.search, true), overlayHistoryState("search"));
    }
  }, []);
  const closeSearch = useCallback(() => {
    closeOverlayLocation("search", window.location.pathname + withSearch(window.location.search, false));
  }, []);
  const [phonePos, setPhonePos] = useState<PhonePos>("page");
  const pos = tour?.position ?? phonePos;
  const setPos = (position: PhonePos) => {
    if (tour) setTour({ ...tour, position });
    else setPhonePos(position);
  };
  const pageMain = useRef<HTMLElement>(null);
  const mobileDrawer = useRef<HTMLDivElement>(null);
  const previousView = useRef<View["kind"]>(view.kind);
  useLayoutEffect(() => {
    const wasProfile = previousView.current === "profile";
    previousView.current = view.kind;
    if (tour || (!wide && pos !== "page") || (!wasProfile && view.kind !== "profile")) return;
    const target = pageMain.current?.querySelector("h1") ?? pageMain.current;
    if (target) {
      target.tabIndex = -1;
      target.focus({ preventScroll: true });
    }
  }, [pos, view.kind, wide, tour]);
  // The piece being written; the desktop layout and the older pieces being read belong to it.
  const openPieceId = view.kind === "piece" ? view.target.id : null;
  // A missing piece has no Echoes or menu mark.
  const [missingId, setMissingId] = useState<string | null>(null);
  const pieceMissing = openPieceId !== null && openPieceId === missingId;
  const pieceShown = view.kind === "piece" && !pieceMissing;
  // Focus mode is stored in `?focus=1` so refreshes restore it; switching pieces clears piece params.
  const focusMode = pieceQuery.focus;
  const setFocusMode = useCallback((next: boolean) => {
    replaceUrl(window.location.pathname + withPieceQuery(window.location.search, { focus: next }));
  }, []);
  const [focusPos, setFocusPos] = useState<"page" | "panel" | "reader">("page");
  const [focusPanelOpen, setFocusPanelOpen] = useState(true);
  useEffect(() => {
    setFocusPos("page");
    setFocusPanelOpen(true);
  }, [openPieceId, view.kind]);
  useEffect(() => {
    if (!focusMode) {
      setFocusPos("page");
      setFocusPanelOpen(true);
    }
  }, [focusMode]);
  const inFocus = (tour?.focus ?? focusMode) && pieceShown;
  useEffect(() => {
    if (tour || wide || inFocus || pos !== "menu") return;
    requestAnimationFrame(() => {
      mobileDrawer.current?.querySelector<HTMLElement>('button[aria-label="Close menu"]')?.focus({ preventScroll: true });
    });
  }, [wide, inFocus, pos, tour]);
  useEffect(() => {
    if (wide || inFocus || pos === "page") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.target instanceof Element && e.target.closest("[data-folio]")) || e.key !== "Escape" || searchOpen || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      if (document.querySelector('[role="dialog"]:not([data-mobile-drawer]):not([data-folio]), [role="listbox"], [role="menu"]')) return;
      e.preventDefault();
      const wasMenu = pos === "menu";
      setPos("page");
      if (wasMenu) {
        requestAnimationFrame(() => {
          pageMain.current?.querySelector<HTMLElement>('button[aria-label="Open menu"]')?.focus({ preventScroll: true });
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [wide, inFocus, pos, searchOpen, tour]);
  useEffect(() => {
    if (!inFocus) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.target instanceof Element && e.target.closest("[data-folio]")) || e.key !== "Escape" || searchOpen || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      if (document.querySelector('[role="dialog"]:not([data-folio]), [role="listbox"], [role="menu"], [role="group"][aria-label="Link"]')) return;
      e.preventDefault();
      if (focusPos === "reader") {
        setFocusPos(focusPanelOpen ? "panel" : "page");
      } else if (focusPos === "panel") {
        setFocusPos("page");
        requestAnimationFrame(() => {
          pageMain.current?.querySelector<HTMLElement>("[data-style-heading], .ProseMirror")?.focus({ preventScroll: true });
        });
      } else {
        if (tour) setTour({ ...tour, focus: false });
        else setFocusMode(false);
        requestAnimationFrame(() => {
          pageMain.current?.querySelector<HTMLElement>("[data-style-heading], .ProseMirror")?.focus({ preventScroll: true });
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inFocus, focusPos, focusPanelOpen, searchOpen, tour]);
  const echoesPieceId = pieceMissing || choosing ? null : openPieceId;
  const [savedPieceId, setSavedPieceId] = useState<string | null>(null);
  const [saveTick, setSaveTick] = useState(0);
  const [historyStatus, setHistoryStatus] = useState<{ pieceId: string; status: "loading" | "available" | "empty" | "error" } | null>(null);
  const hasHistory = openPieceId !== null && historyStatus?.pieceId === openPieceId && historyStatus.status === "available";
  const historyOpen = view.kind === "piece" && pieceShown && !tour && pieceQuery.history;
  const [pieceBridge, setPieceBridge] = useState<PieceBridge | null>(null);
  const openHistory = useCallback(() => {
    const nextSearch = withPieceQuery(window.location.search, { history: true, version: null, view: "changes" });
    pushLocation(window.location.pathname + nextSearch, overlayHistoryState("history"));
  }, []);
  const closeHistory = useCallback(() => {
    const fallback = window.location.pathname + withPieceQuery(window.location.search, { history: false, version: null, view: "changes" });
    closeOverlayLocation("history", fallback);
    requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>('button[aria-label="History"]') ?? document.querySelector<HTMLElement>('[data-tour="echoes"]');
      target?.focus({ preventScroll: true });
    });
  }, []);
  const setHistoryVersion = useCallback((version: HistoryVersionParam) => {
    replaceUrl(window.location.pathname + withPieceQuery(window.location.search, { history: true, version }));
  }, []);
  const setHistoryView = useCallback((mode: HistoryViewMode) => {
    replaceUrl(window.location.pathname + withPieceQuery(window.location.search, { history: true, view: mode }));
  }, []);
  useEffect(() => {
    if (!openPieceId) return;
    return onSaved(openPieceId, () => {
      setSavedPieceId(openPieceId);
      setSaveTick((n) => n + 1);
    });
  }, [openPieceId]);
  useDocumentTitle(
    pieceMissing ? "Not here" : { piece: "Writing", all: "All writing", pictures: "Files", profile: "Profile", unknown: "Not here" }[view.kind]
  );
  // How the desktop screen is shared (menu, page, reading paper, panel) and which older pieces are
  // being read: all of it in one place, see useDesktopLayout.
  const shell = useDesktopLayout({ userId, menuPreferred: menuOpen, setMenuPreferred: setMenuOpen, panelOpen, pieceId: openPieceId });
  const { tabs } = shell;
  // The older piece read last: when its words are no longer beside the page (the paper waits, or
  // reading ended) the panel shows that note chosen, so the writer sees which one it was.
  const [lastRead, setLastRead] = useState<string | null>(null);
  useEffect(() => {
    if (shell.active) setLastRead(shell.active);
  }, [shell.active]);
  useEffect(() => setLastRead(null), [openPieceId]);
  // A narrow paper gets smaller side margins so its words keep as much width as they can.
  const viewport = useViewportWidth();
  const focusReader = wide && inFocus && focusPos === "reader";
  const focusLayout = focusReader
    ? desktopLayout({ viewport, menuPreferred: false, panelOpen: focusPanelOpen, reading: tabs.length > 0, readerAway: false, flush: true })
    : null;
  const focusReading = focusLayout?.reading ?? null;
  const reading = inFocus ? focusReading : shell.layout.reading;
  // The reading paper stays mounted while hidden in Focus so its tabs and scroll position survive.
  const readerBox = reading ?? shell.layout.reading;
  const pageWidth = reading ? reading.page : viewport - 2 * sheetRoom(viewport);
  const narrowPage = pageWidth < NARROW_PAPER;
  const menuVisible = wide ? shell.menuVisible : menuOpen;
  const swipeStart = useRef<number | null>(null);
  const library = useLibrary(userId);
  const [showEarlyRelease, setShowEarlyRelease] = useState(() => {
    try {
      return localStorage.getItem(EARLY_RELEASE_DISMISSED_KEY) !== "1";
    } catch {
      return true;
    }
  });
  const dismissEarlyRelease = () => {
    setShowEarlyRelease(false);
    try { localStorage.setItem(EARLY_RELEASE_DISMISSED_KEY, "1"); } catch { /* Storage may be unavailable. */ }
  };
  const tourInMargin = wide && choosing && !inFocus && invited;
  const earlyReleaseInMargin = wide && choosing && !inFocus && showEarlyRelease;
  const pieceDates = usePieceDates(openPieceId, library.items);
  // Moving to another screen adds a step to the history; narrowing All writing again replaces the
  // step, so Back leaves the list instead of undoing each choice.
  const go = (address: string, replace = false) => {
    // Leaving from the search it opened takes that step's place, so Back returns to the page searched from.
    if (isSearchHistoryEntry()) replace = true;
    if (currentUrl() !== address) {
      if (replace) replaceLocation(address, null);
      else pushLocation(address, null);
    }
    setPos("page");
  };
  const newPiece = () => {
    setBlankId(newId());
    go("/");
  };
  const openPiece = (id: string) => go(pieceAddress(id));
  // All writing, narrowed to a season or Drafts or Finished. Already on it, the chosen style stays.
  const openAll = (season: string | null = null, filter: PieceStatus | null = null) => {
    const style = view.kind === "all" && (season || filter) ? view.style : null;
    narrowAll({ season, filter, style });
  };
  const narrowAll = (next: { season: string | null; filter: PieceStatus | null; style: PieceStyle | null }) =>
    go(allAddress(next), view.kind === "all");
  const openPictures = () => go(FILES);
  // Back to writing returns to where Profile was opened from (a blank page if opened directly).
  const beforeProfile = useRef<string | null>(null);
  const openProfile = () => {
    if (view.kind !== "profile") beforeProfile.current = currentUrl();
    go(PROFILE);
  };
  const leaveProfile = () => {
    const back = beforeProfile.current;
    if (back) go(back);
    else newPiece();
  };

  // An older piece to read: beside the page on desktop, the screen after the panel on a phone or in Focus.
  const openBeside = (note: RelatedNote) => {
    shell.read(note);
    if (inFocus) {
      setFocusPanelOpen(true);
      setFocusPos("reader");
    } else if (!wide) setPos("reader");
  };
  const closeTab = (id: string) => {
    if (inFocus) {
      if (wide) {
        shell.close(id);
        if (tabs.length <= 1) setFocusPos(focusPanelOpen ? "panel" : "page");
      } else {
        setFocusPos("panel");
      }
    } else if (wide) {
      shell.close(id);
    } else {
      // One piece at a time here: slide back to the panel first, then forget what was being read.
      setPos("panel");
      window.setTimeout(() => shell.stop(), 380);
    }
  };
  // The writer deleted the open piece: the list forgets it and a blank page opens.
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => setNote(null), NOTE_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [note]);
  const deleted = () => {
    if (openPieceId) clearBesideState(userId, openPieceId);
    library.refresh();
    newPiece();
    setNote("Piece deleted");
  };
  const readOlderPiece = (id: string) => {
    openPiece(id);
  };

  // The list is fetched again whenever it is about to be seen, so a piece written a moment ago is in it.
  // The desktop menu can stay open, so moving to another piece or screen fetches it too.
  const menuShown = wide ? menuVisible : pos === "menu";
  const { refresh } = library;
  const didMountRefresh = useRef(false);
  useEffect(() => {
    if (!didMountRefresh.current) {
      didMountRefresh.current = true;
      return;
    }
    if (menuShown || view.kind === "all" || view.kind === "profile" || searchOpen) refresh();
  }, [menuShown, view, searchOpen, refresh]);

  // Send what is still on the device before the token goes away (never wait more than 2s).
  const signOut = async () => {
    await Promise.race([sync.syncAll(userId).catch(() => undefined), new Promise((r) => setTimeout(r, 2000))]);
    // This device only: the writer's other devices stay signed in (a new password ends those).
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) {
      // Supabase can clear the browser's session even when its server returns an error.
      const session = await supabase.auth.getSession();
      if (session.error || session.data.session) return false;
    }
    // The next writer must not land on this one's piece, session views, or onboarding draft.
    clearLibraryCache(userId);
    clearNoticedCache(userId);
    clearWriterBesideStates(userId);
    clearStudyInputMode(userId);
    clearSearchRecentState(userId);
    clearHistoryPdfPreviews();
    clearRoughSheetThumbnails();
    clearAllOnboardingDrafts();
    clearOAuthReturnPath();
    replaceLocation("/", null);
    return true;
  };

  // Writing left on this device by an earlier visit (a crash, a closed tab, no connection)
  // goes up now, and again whenever the connection returns.
  useEffect(() => {
    const send = () => void sync.syncAll(userId);
    send();
    window.addEventListener("online", send);
    return () => window.removeEventListener("online", send);
  }, [userId]);

  // ⌘\ opens and closes the menu (when not in Focus), ⌘K opens search, from anywhere. ⌘B is always Bold.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key === "\\" && wide && !inFocus) {
        e.preventDefault();
        shell.toggleMenu();
      } else if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openSearch();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [wide, inFocus, shell.toggleMenu, openSearch]);

  // Seasons follow the device's time zone unless the writer chose a set in Profile.
  const timeZone = deviceTimeZone();
  const seasonSet = resolveSeasonSet(account.seasons, timeZone);
  const groups = useMemo(
    () => (library.items ? groupBySeason(library.items, new Date(), timeZone, seasonSet) : null),
    [library.items, timeZone, seasonSet]
  );
  const seasons = useMemo(
    () => (groups ?? []).map((g) => ({ key: g.key, label: g.label, divider: g.divider, count: g.items.length })),
    [groups]
  );
  const recent = useMemo(
    () =>
      (library.items ?? [])
        .filter((item) => {
          if (item.status !== "draft") return false;
          const hasTitle = Boolean(item.title?.trim());
          const hasBody = item.lines.some((line) => line.trim().length > 0);
          return hasTitle || hasBody;
        })
        .sort((a, b) => (a.updatedAt === b.updatedAt ? b.id.localeCompare(a.id) : b.updatedAt.localeCompare(a.updatedAt))),
    [library.items]
  );
  const searchRecent = useMemo(() => {
    const items = (library.items ?? []).filter(
      (item) => Boolean(item.title?.trim()) || item.lines.some((line) => line.trim().length > 0)
    );
    const byId = new Map(items.map((item) => [item.id, item]));
    const opened = searchOpen ? readSearchRecentOpened(userId) : [];
    const seen = new Set<string>();
    const list: typeof items = [];
    for (const entry of opened) {
      const item = byId.get(entry.id);
      if (item && !seen.has(item.id)) {
        seen.add(item.id);
        list.push(item);
      }
    }
    const byUpdated = [...items].sort((a, b) =>
      a.updatedAt === b.updatedAt ? b.id.localeCompare(a.id) : b.updatedAt.localeCompare(a.updatedAt)
    );
    for (const item of byUpdated) {
      if (list.length >= 5) break;
      if (!seen.has(item.id)) {
        seen.add(item.id);
        list.push(item);
      }
    }
    return list.slice(0, 5);
  }, [library.items, searchOpen, userId]);
  const recentLoading = wide && choosing && !inFocus && library.items === null && !library.failed;
  const recentByStyle = wide && choosing && !inFocus
    ? STYLE_ORDER.map((style) => ({
        style,
        items: recent.filter((item) => (item.style ?? "poem") === style).slice(0, 2)
      })).filter(({ items }) => items.length > 0)
    : [];

  const activeSeason = view.kind === "all" ? view.season : null;
  const activeFilter = view.kind === "all" ? view.filter : null;
  const counts = useMemo(() => {
    const items = library.items ?? [];
    return { draft: items.filter((i) => i.status === "draft").length, finished: items.filter((i) => i.status === "finished").length };
  }, [library.items]);
  // Drafts or Finished: the same seasons, with only those pieces in them.
  const filteredGroups = useMemo(
    () =>
      library.items && activeFilter
        ? groupBySeason(library.items.filter((i) => i.status === activeFilter), new Date(), timeZone, seasonSet)
        : null,
    [library.items, activeFilter, timeZone, seasonSet]
  );
  const seasonGroup = activeSeason ? groups?.find((g) => g.key === activeSeason) : null;
  // What All writing lists: every season, or only the chosen one (under its full name). Kept
  // stable between renders so the list's scroll tracking isn't rebuilt each time.
  const shownGroups = useMemo(
    () =>
      activeFilter
        ? filteredGroups
        : seasonGroup
          ? [{ ...seasonGroup, divider: null, label: seasonGroup.text }]
          : activeSeason && groups
            ? []
            : groups,
    [activeFilter, filteredGroups, seasonGroup, activeSeason, groups]
  );
  const pieceSeason = (id: string) => {
    const item = library.items?.find((i) => i.id === id);
    return item ? seasonText(new Date(item.createdAt), new Date(), timeZone, seasonSet) : "Now";
  };

  // One mark at a time. A saved piece is marked by the season it lives in (All writing, narrowed to
  // a season, marks that season). A new page that is not saved yet marks Write instead, and so
  // does nothing else; until the library has loaded a piece is not known to be new, so nothing is marked.
  const pieceSaved = openPieceId !== null && library.items ? library.items.some((i) => i.id === openPieceId) : null;
  const pieceAvailable = view.kind === "piece" && pieceShown && (view.target.open || pieceSaved === true || savedPieceId === openPieceId);
  // Show the History button whenever the piece has at least one saved version (including Finished).
  useEffect(() => {
    if (!pieceAvailable || !openPieceId || tour) {
      setHistoryStatus(null);
      return;
    }
    const controller = new AbortController();
    setHistoryStatus((current) =>
      current?.pieceId === openPieceId ? current : { pieceId: openPieceId, status: "loading" }
    );
    pieces
      .versions(openPieceId, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setHistoryStatus({ pieceId: openPieceId, status: res.items.length > 0 ? "available" : "empty" });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setHistoryStatus({ pieceId: openPieceId, status: "error" });
      });
    return () => controller.abort();
  }, [pieceAvailable, openPieceId, tour, saveTick]);

  // Clear invalid/empty history query params only after version availability settles.
  useEffect(() => {
    if (!pieceQuery.history || tour) return;
    if (view.kind !== "piece") return;
    if (pieceMissing) {
      replaceLocation(
        loc.pathname + withPieceQuery(loc.search, { focus: false, study: null, page: 1, history: false, version: null, view: "changes" }),
        clearOverlayState(window.history.state)
      );
      return;
    }
    if (!view.target.open && pieceSaved === false) {
      replaceLocation(
        loc.pathname + withPieceQuery(loc.search, { history: false, version: null, view: "changes" }),
        clearOverlayState(window.history.state, "history")
      );
      return;
    }
    if (historyStatus?.pieceId === openPieceId && historyStatus.status === "empty") {
      replaceLocation(
        loc.pathname + withPieceQuery(loc.search, { history: false, version: null, view: "changes" }),
        clearOverlayState(window.history.state, "history")
      );
    }
  }, [pieceQuery.history, tour, view.kind, view, pieceMissing, pieceSaved, historyStatus, openPieceId, loc.pathname, loc.search]);

  // Clean up piece-scoped params on missing/unauthorized pieces (preserve pathname).
  useEffect(() => {
    if (!pieceMissing) return;
    const cleaned = withPieceQuery(loc.search, { focus: false, study: null, page: 1, history: false, version: null, view: "changes" });
    if (cleaned !== loc.search) {
      replaceLocation(loc.pathname + cleaned, clearOverlayState(window.history.state));
    }
  }, [pieceMissing, loc.pathname, loc.search]);
  const menuSeason =
    view.kind === "all"
      ? view.season
      : pieceSaved
        ? (groups?.find((g) => g.items.some((i) => i.id === openPieceId))?.key ?? null)
        : null;
  // A page that isn't here marks nothing in the menu, like a piece before the library has loaded.
  const menuScreen =
    view.kind === "unknown" || pieceMissing
      ? ("piece" as const)
      : view.kind === "piece"
        ? pieceSaved === false
          ? ("write" as const)
          : ("piece" as const)
        : view.kind;

  const visit = (step: Stop) => {
    if (step !== "library" && step !== "search" && !pieceShown) {
      if (view.kind === "profile" && beforeProfile.current && parseRoute(new URL(beforeProfile.current, "https://ink.local").pathname).kind === "piece") leaveProfile();
      else newPiece();
    }
    progress.save(step);
    setFocusPos("page");
    setTour(tourLayout(step, preferredMenu));
  };
  const dismiss = () => {
    progress.finish("dismissed");
    setInvited(false);
  };
  const endTour = (complete: boolean) => {
    progress.save(null);
    progress.finish(complete ? "completed" : "dismissed");
    setInvited(false);
    setTour(null);
    setPhonePos("page");
    requestAnimationFrame(() => {
      const main = pageMain.current;
      if (!main) return;
      const target = main.querySelector<HTMLElement>("[data-style-heading], .ProseMirror") ?? main.querySelector<HTMLElement>("h1[tabindex], button[aria-label='Open menu']") ?? main;
      if (target === main) target.tabIndex = -1;
      target.focus({ preventScroll: true });
    });
  };
  const sidebarProps = {
    showLibrary: tour?.step === "library",
    name: account.penName ?? account.email,
    screen: menuScreen,
    seasons,
    activeSeason: menuSeason,
    activeFilter,
    counts,
    loaded: library.items !== null,
    failed: library.failed,
    onRetry: library.refresh,
    onSearch: openSearch,
    onWrite: newPiece,
    onAll: () => openAll(),
    onPictures: openPictures,
    onSeason: (key: string) => openAll(key),
    onFilter: (status: PieceStatus) => openAll(null, status),
    onProfile: openProfile,
    notices: !wide
      ? {
          showTour: invited,
          showEarlyRelease,
          onTour: () => visit("styles"),
          onDismissTour: () => {
            pageMain.current?.querySelector<HTMLElement>("[data-style-heading], .ProseMirror")?.focus({ preventScroll: true });
            dismiss();
          },
          onDismissEarlyRelease: () => {
            pageMain.current?.querySelector<HTMLElement>("[data-style-heading], .ProseMirror")?.focus({ preventScroll: true });
            dismissEarlyRelease();
          }
        }
      : undefined
  };

  const onMenu = () => {
    if (wide) shell.openMenu();
    else setPos("menu");
  };
  const page =
    view.kind === "profile" ? (
      <Profile
        account={account}
        userId={userId}
        items={library.items}
        wide={wide}
        showMenuButton={!wide || !menuVisible}
        onMenu={onMenu}
        onBack={leaveProfile}
        onTour={() => visit("styles")}
        onSignOut={signOut}
      />
    ) : view.kind === "pictures" ? (
      <PicturesPage
        userId={userId}
        pdfThumbnails={pdfThumbnails}
        wide={wide}
        showMenuButton={!wide || !menuVisible}
        onMenu={onMenu}
        seasonOf={(createdAt) => seasonText(new Date(createdAt), new Date(), deviceTimeZone(), seasonSet)}
        onOpenPiece={openPiece}
      />
    ) : view.kind === "unknown" ? (
      <NotHere what="page" showMenuButton={!wide || !menuVisible} onMenu={onMenu} onWrite={newPiece} />
    ) : view.kind === "all" ? (
      <AllWriting
        userId={userId}
        wide={wide}
        showMenuButton={!wide || !menuVisible}
        onMenu={onMenu}
        seasonSet={seasonSet}
        groups={shownGroups}
        fresh={library.fresh}
        narrowedTo={seasonGroup ? { label: seasonGroup.text, clear: `Show all seasons, not only ${seasonGroup.text}` } : activeFilter ? { label: activeFilter === "draft" ? "Drafts" : "Finished", clear: `Show all writing, not only ${activeFilter === "draft" ? "drafts" : "finished pieces"}` } : null}
        onClearNarrowing={() => narrowAll({ season: null, filter: null, style: view.style })}
        style={view.style}
        onStyle={(style) => narrowAll({ season: view.season, filter: view.filter, style })}
        onOpen={openPiece}
        onSetStatus={async (id, status) => {
          const prev = library.items?.find((x) => x.id === id)?.status;
          library.patchItem(id, { status });
          try {
            await pieces.setStatus(id, status);
          } catch {
            if (prev) library.patchItem(id, { status: prev });
            library.refresh();
          }
        }}
        onSetInMemory={async (id, includeInMemory) => {
          const prev = library.items?.find((x) => x.id === id)?.includeInMemory;
          library.patchItem(id, { includeInMemory });
          try {
            await pieces.setInMemory(id, includeInMemory);
          } catch {
            if (prev !== undefined) library.patchItem(id, { includeInMemory: prev });
            library.refresh();
          }
        }}
        onDelete={async (id) => {
          await pieces.remove(id);
          await buffer.remove(bufferKey(userId, id)).catch(() => undefined);
          library.removeItem(id);
          shell.close(id);
          library.refresh();
        }}
      />
    ) : (() => {
      const pieceExists = pieceShown && (view.target.open || pieceSaved === true || savedPieceId === openPieceId);
      const rightPanelOpen = inFocus
        ? (focusReader ? !!focusLayout?.panelVisible : focusPos === "panel")
        : wide
          ? shell.panelVisible
          : pos === "panel";
      const openPanel = () => {
        if (inFocus) {
          if (focusReader) {
            const fits = desktopLayout({ viewport, menuPreferred: false, panelOpen: true, reading: tabs.length > 0, readerAway: false, flush: true }).panelVisible;
            setFocusPanelOpen(true);
            if (!fits) setFocusPos("panel");
          } else {
            setFocusPos("panel");
          }
        } else if (!wide) setPos("panel");
        else if (shell.panelSteppedAside) shell.showPanel();
        else setPanelOpen(true);
      };
      const closePanel = () => {
        if (inFocus) {
          if (focusReader) setFocusPanelOpen(false);
          else setFocusPos("page");
        } else if (!wide) setPos("page");
        else {
          shell.panelClosed();
          setPanelOpen(false);
        }
      };
      return (
      <PieceView
        key={view.target.id}
        touring={!!tour}
        previewStyles={tour?.step === "styles"}
        open={view.target.open}
        onWrite={newPiece}
        onMissing={setMissingId}
        pieceId={view.target.id}
        note={note}
        userId={userId}
        wide={wide}
        defaultCoverStyle={account.coverStyle}
        season={pieceSeason(view.target.id)}
        dates={pieceDates}
        showMenuButton={!wide || !menuVisible}
        panelOpen={rightPanelOpen}
        onPanelToggle={() => {
          if (rightPanelOpen) closePanel();
          else openPanel();
        }}
        historyOpen={historyOpen}
        onHistoryToggle={
          pieceExists && hasHistory && !tour
            ? () => (historyOpen ? closeHistory() : openHistory())
            : undefined
        }
        onBridgeChange={setPieceBridge}
        onWritingChange={setWritingId}
        onMenu={onMenu}
        inFocus={inFocus}
        onFocusChange={(focus) => {
          if (!tour) return setFocusMode(focus);
          setTour({ ...tour, focus });
          requestAnimationFrame(() => pageMain.current?.querySelector<HTMLElement>('[data-tour="focus"]:not([inert] *)')?.focus({ preventScroll: true }));
        }}
      />
      );
    })();

  const search = searchOpen && (
    <SearchDialog wide={wide} recent={searchRecent} seasonSet={seasonSet} userId={userId} onOpen={openPiece} onClose={closeSearch} onAllWriting={() => openAll()} />
  );

  // Phone: the part of the screen actually showing (the keyboard can cover the rest).
  const visible = useVisibleArea(!wide);

  // Unified shell: keeping <main key="page-main"> at child index 0 of the stage div preserves
  // the PieceView and TipTap editor instance across the 1200px breakpoint and Focus mode.
  const useTrack = !wide;
  const effectivePos: PhonePos = inFocus ? focusPos : pos;
  const order: PhonePos[] = pieceShown && !choosing ? ["menu", "page", "panel"] : ["menu", "page"];
  const readerShown = !wide && view.kind === "piece" && tabs.length > 0;
  const desktopPanelShown = wide && !choosing && pieceShown && (!inFocus ? shell.panelVisible : focusReader ? !!focusLayout?.panelVisible : focusPos === "panel");
  const effectiveMenuVisible = wide && !inFocus && menuVisible;

  const onPointerDown = (e: PointerEvent) => {
    if (!e.currentTarget.contains(e.target as Node)) { swipeStart.current = null; return; }
    swipeStart.current = useTrack && !inFocus && e.pointerType === "touch" && !typingInPage() && !searchOpen ? e.clientX : null;
  };
  const onPointerUp = (e: PointerEvent) => {
    if (!e.currentTarget.contains(e.target as Node)) { swipeStart.current = null; return; }
    if (swipeStart.current == null) return;
    const dx = e.clientX - swipeStart.current;
    swipeStart.current = null;
    if (Math.abs(dx) < 50) return;
    const at = Math.max(0, order.indexOf(pos));
    setPos(order[Math.min(order.length - 1, Math.max(0, at + (dx < 0 ? 1 : -1)))]!);
  };

  return (
    <div
      className={
        useTrack
          ? "fixed inset-x-0 top-0 h-dvh touch-pan-y overflow-clip bg-surface"
          : "fixed inset-0"
      }
      style={useTrack && visible?.keyboard ? { top: visible.top, height: visible.height } : undefined}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
    >
      <div
        inert={searchOpen || historyOpen}
        className={
          useTrack
            ? "absolute top-0 left-0 flex h-full transition-transform duration-[360ms] ease-[cubic-bezier(0.2,0.7,0.2,1)] motion-reduce:transition-none"
            : inFocus && !reading
              ? "absolute inset-0 flex justify-center transition-[padding-right] duration-[280ms] ease-[cubic-bezier(0.2,0.7,0.2,1)] motion-reduce:transition-none"
              : "absolute inset-0 flex justify-center"
        }
        style={
          useTrack
            ? {
                height: "calc(100% - var(--tour-space, 0px))",
                width: readerShown ? "calc(200vw + 2 * var(--phone-sheet-width))" : "calc(100vw + 2 * var(--phone-sheet-width))",
                transform: `translateX(${PHONE_OFFSET[effectivePos]})`
              }
            : reading
              ? { paddingLeft: reading.left, paddingRight: reading.right }
              : inFocus
                ? { paddingRight: desktopPanelShown ? "var(--sheet-width)" : 0 }
                : undefined
        }
      >
        <main
          key="page-main"
          ref={pageMain}
          className={
            useTrack
              ? "relative flex h-full w-screen shrink-0 flex-col overflow-clip bg-surface"
              : inFocus
                ? "relative box-border flex h-full shrink-0 flex-col overflow-hidden bg-surface"
                : reading && reading.left === 0
                  ? "relative box-border flex h-full shrink-0 flex-col overflow-hidden border-r border-line bg-surface"
                  : "relative box-border flex h-full shrink-0 flex-col overflow-hidden border-x border-line bg-surface"
          }
          style={
            useTrack
              ? undefined
              : {
                  width: reading ? reading.page : inFocus ? "100%" : "var(--paper-width)",
                  ...(narrowPage ? ({ "--page-gutter": "24px" } as React.CSSProperties) : null)
                }
          }
        >
          <div inert={useTrack && effectivePos !== "page"} className="flex h-full flex-col">
            {page}
            <UpdateNotice userId={userId} />
          </div>
          {useTrack && effectivePos !== "page" && (
            <button
              type="button"
              aria-label="Back to the page"
              onClick={() => {
                if (inFocus) {
                  setFocusPos("page");
                  requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-tour="echoes"]')?.focus());
                } else {
                  setPos("page");
                }
              }}
              className="absolute inset-0 z-10 cursor-pointer border-0 bg-scrim p-0"
            />
          )}
        </main>

        {/* Desktop reading paper stays mounted (hidden in Focus except while reading in Focus) so scroll survives. */}
        {wide && readerBox && (
          <div
            className={inFocus && !focusReader ? "hidden" : "h-full shrink-0"}
            style={{ marginLeft: focusReader ? 0 : READER_GAP, width: readerBox.reader }}
          >
            <BesidePaper
              flush={focusReader || readerBox.right === 0}
              narrow={readerBox.reader < 400}
              tabs={tabs}
              active={shell.active ?? tabs[0]!.id}
              seasonSet={seasonSet}
              onSelect={shell.select}
              onClose={closeTab}
              onUnavailable={shell.close}
              onOpenPiece={readOlderPiece}
            />
          </div>
        )}

        {/* Track sheets for phone, tablet (<1200px), and Focus mode on any screen width. */}
        {useTrack && (
          <>
            <div
              ref={mobileDrawer}
              data-mobile-drawer
              inert={inFocus || effectivePos !== "menu"}
              role={effectivePos === "menu" ? "dialog" : undefined}
              aria-modal={effectivePos === "menu" && !tour ? true : undefined}
              aria-label={effectivePos === "menu" ? "Navigation" : undefined}
              className="-order-1 h-full"
            >
              <Sidebar phone {...sidebarProps} onClose={() => setPos("page")} />
            </div>
            <div inert={effectivePos !== "panel" || choosing} className="h-full">
              <EchoesPanel
                key={echoesPieceId ?? "none"}
                touring={!!tour}
                phone
                shown={effectivePos === "panel"}
                pieceId={echoesPieceId}
                dates={pieceDates}
                exists={pieceShown && (view.target.open || pieceSaved === true || savedPieceId === openPieceId)}
                seasonSet={seasonSet}
                onClose={() => {
                  if (inFocus) {
                    setFocusPos("page");
                    requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-tour="echoes"]')?.focus());
                  } else {
                    setPos("page");
                  }
                }}
                onOpenBeside={openBeside}
                userId={userId}
                onDeleted={deleted}
                onOpenHistory={
                  hasHistory && !tour
                    ? () => {
                        setPos("page");
                        openHistory();
                      }
                    : undefined
                }
              />
            </div>
            {readerShown && (
              <div inert={effectivePos !== "reader"} className="h-full">
                <BesidePaper
                  phone
                  tabs={tabs}
                  active={shell.active ?? tabs[0]!.id}
                  seasonSet={seasonSet}
                  onSelect={shell.select}
                  onClose={closeTab}
                  onUnavailable={shell.close}
                  onOpenPiece={readOlderPiece}
                />
              </div>
            )}
          </>
        )}
      </div>

      {wide && !inFocus && (
        <div
          inert={searchOpen || historyOpen || !effectiveMenuVisible}
          className={`fixed top-3 bottom-3 left-0 z-30 flex rounded-r-panel shadow-[var(--shadow-side-l)] ${SLIDE} ${
            effectiveMenuVisible ? "translate-x-0 opacity-100" : "pointer-events-none -translate-x-[calc(var(--sheet-width)+12px)] opacity-0"
          }`}
        >
          <Sidebar {...sidebarProps} onClose={shell.closeMenu} />
        </div>
      )}
      {(recentLoading || tourInMargin || earlyReleaseInMargin || recentByStyle.length > 0) && (
        <aside
          aria-label={recentByStyle.length === 0 ? (recentLoading ? "Recent drafts" : tourInMargin ? "Getting started" : "Early release") : undefined}
          aria-labelledby={recentByStyle.length > 0 ? "where-you-left-off" : undefined}
          inert={searchOpen || historyOpen}
          className="fixed top-14 right-0 bottom-3 z-20 flex w-[var(--sheet-width)] flex-col overflow-hidden px-3 pt-4 pb-4"
        >
          {recentLoading && (
            <div className="min-h-0 grow pb-3">
              <RecentWritingSkeleton />
            </div>
          )}
          {!recentLoading && recentByStyle.length > 0 && (
            <FadeScroll scrollbar="scrolling" className="-mx-3 min-h-0 grow px-3 pb-3">
              <MenuLabel><span id="where-you-left-off">Where you left off</span></MenuLabel>
              <div className="mt-0.5 flex flex-col gap-3.5">
                {recentByStyle.map(({ style, items }) => (
                  <section key={style} aria-labelledby={`recent-${style}`}>
                    <div className="flex items-center gap-3 px-3 py-1.5 text-[0.875rem] font-medium text-ink">
                      <span className="flex w-4 shrink-0 justify-center text-ink-muted">
                        <StyleIcon style={style} size={15} />
                      </span>
                      <h3 id={`recent-${style}`} className="m-0 min-w-0 grow text-[0.875rem] font-medium leading-5 text-ink">{STYLE_PLURAL[style]}</h3>
                      <MenuCount>{items.length}</MenuCount>
                    </div>
                    <ul className="m-0 mt-0.5 ml-[19px] flex list-none flex-col gap-0.5 border-l border-line pl-2">
                      {items.map((item) => (
                        <li key={item.id}>
                          <MenuRow href={pieceAddress(item.id)} onClick={() => openPiece(item.id)} className="min-h-8 wide:min-h-8">
                            <span className="block truncate font-serif text-[0.875rem] leading-5">{item.title?.trim() || item.lines.find((line) => line.trim()) || "Untitled"}</span>
                          </MenuRow>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            </FadeScroll>
          )}
          {(tourInMargin || earlyReleaseInMargin) && (
            <div className="mt-auto shrink-0">
              <MarginNotices
                showTour={tourInMargin}
                showEarlyRelease={earlyReleaseInMargin}
                withTopDivider={recentLoading || recentByStyle.length > 0}
                onTour={() => visit("styles")}
                onDismissTour={() => {
                  pageMain.current?.querySelector<HTMLElement>("[data-style-heading]")?.focus({ preventScroll: true });
                  dismiss();
                }}
                onDismissEarlyRelease={() => {
                  pageMain.current?.querySelector<HTMLElement>("[data-style-heading]")?.focus({ preventScroll: true });
                  dismissEarlyRelease();
                }}
              />
            </div>
          )}
        </aside>
      )}
      {wide && (
        <div
          inert={searchOpen || historyOpen || !desktopPanelShown}
          className={`fixed right-0 z-30 flex ${
            inFocus
              ? "top-0 bottom-0"
              : "top-3 bottom-3 rounded-l-panel shadow-[var(--shadow-side-r)]"
          } ${SLIDE} ${
            desktopPanelShown ? "translate-x-0 opacity-100" : "pointer-events-none translate-x-[calc(var(--sheet-width)+12px)] opacity-0"
          }`}
        >
          <EchoesPanel
            key={echoesPieceId ?? "none"}
            touring={!!tour}
            fullHeight={inFocus}
            shown={desktopPanelShown && !historyOpen}
            chosen={desktopPanelShown && !reading ? lastRead : null}
            pieceId={echoesPieceId}
            exists={pieceShown && (view.target.open || pieceSaved === true || savedPieceId === openPieceId)}
            seasonSet={seasonSet}
            reading={reading ? shell.tabs.map((t) => t.id) : []}
            onClose={() => {
              if (inFocus) {
                if (focusReader) {
                  setFocusPanelOpen(false);
                } else {
                  setFocusPos("page");
                  requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-tour="echoes"]')?.focus());
                }
              } else {
                shell.panelClosed();
                setPanelOpen(false);
              }
            }}
            onOpenBeside={openBeside}
            userId={userId}
            onDeleted={deleted}
          />
        </div>
      )}

      {historyOpen && echoesPieceId && !tour && (
        <HistoryScreen
          pieceId={echoesPieceId}
          userId={userId}
          pdfThumbnails={pdfThumbnails}
          exists={pieceShown && (view.target.open || pieceSaved === true || savedPieceId === openPieceId)}
          wide={wide}
          saveTick={saveTick}
          pieceBridge={pieceBridge}
          suspended={searchOpen}
          versionParam={pieceQuery.version}
          viewMode={pieceQuery.view}
          onVersionChange={setHistoryVersion}
          onViewChange={setHistoryView}
          onQuietNote={setNote}
          onExit={closeHistory}
        />
      )}

      {tour && !searchOpen && (
        <ProductTour step={tour.step} wide={wide} panel={effectivePos === "panel"} onStep={visit} onEnd={endTour} />
      )}
      {search}
    </div>
  );
}
