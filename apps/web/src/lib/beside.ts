// Reading an older piece beside the page (desktop, from the app's one breakpoint upwards).
//
// This is the one place that decides how the desktop screen is shared while a piece is being
// read: the page, the reading paper ("lite paper"), the menu and Echoes. Nothing is
// stored: the answer follows from the window's width and three facts, so resizing the window,
// opening the panel or closing the last tab always gives a consistent screen.
//
//  - The reading paper is always available. When the room is short the menu steps aside (the
//    writer's own open/closed choice is kept) and comes back when reading ends. If the writer opens
//    the menu meanwhile, the menu wins the room and the reading paper is put away, tabs kept; it
//    comes back as it was when the menu is closed.
//  - Both papers grow with the room, together: each goes from its smallest size to its ideal size
//    in step (one shared factor), then keeps filling what is left in the same proportion, so the
//    side sheets touch the window edges on a big screen and no ground is left empty.

export const SHEET_GAP = 24;
export const SHEET_MIN = 290;
export const SHEET_MAX = 360;
const SHEET_GROWS_FROM = 1448; // the window width where the sheets start to grow (and the paper stops at 820)
const SHEET_GROWTH = 0.15;
/** A side sheet's width: 290px up to 1448px wide, then growing with the window to 360px. Keep equal to --sheet-width in styles.css. */
export const sheetWidth = (viewport: number) => Math.round(Math.min(SHEET_MAX, Math.max(SHEET_MIN, SHEET_MIN + (viewport - SHEET_GROWS_FROM) * SHEET_GROWTH)));
/** A side sheet and its gap: the room a paper keeps clear on a side that has one. */
export const sheetRoom = (viewport: number) => sheetWidth(viewport) + SHEET_GAP;
export const READER_GAP = 24;
/** Below this window width, while reading, the menu and Echoes both step aside, so the page and the reading paper keep room for their words. */
export const PANEL_ASIDE_BELOW = 1280;
/** A paper narrower than this gets smaller side margins, so its words keep as much width as possible. */
export const NARROW_PAPER = 620;
/** Room kept clear at a window edge that has no sheet: flush with the viewport edge. */
export const EDGE = 0;
export const PAGE_MIN = 480;
export const PAGE_IDEAL = 820; // the page's width when it has the room; with more room it keeps growing (its text stays in a 640px column)
export const READER_MIN = 320;
export const READER_IDEAL = 560;
/** With the menu beside them the papers should keep at least this much; below it the menu steps aside (the papers are never just at their smallest). */
export const PAGE_COMFORT = 560;
export const READER_COMFORT = 380;

export type DesktopLayoutInput = {
  viewport: number;
  /** The writer's choice: the menu is open when there is room for it. */
  menuPreferred: boolean;
  /** Echoes is open on the right. */
  panelOpen: boolean;
  /** At least one older piece is open beside the page. */
  reading: boolean;
  /** The writer opened the menu while it had stepped aside: the reading paper is put away for now. */
  readerAway: boolean;
  /** Which sheet put the reading paper away; on a narrow window only that one is shown. */
  awayBy?: "menu" | "panel" | null;
  /** Flush edge-to-edge split (used in Focus mode: no outer ground strips or gaps between panes). */
  flush?: boolean;
};

export type DesktopLayout = {
  menuVisible: boolean;
  /** The menu is wanted but has stepped aside for the reading paper. */
  menuSteppedAside: boolean;
  /** Echoes is on screen. */
  panelVisible: boolean;
  /** The panel is wanted but has stepped aside for the reading paper (narrow windows only). */
  panelSteppedAside: boolean;
  /** Set while reading: the widths of the two papers and the room kept clear on each side. */
  reading: { page: number; reader: number; left: number; right: number } | null;
};

function share(viewport: number, menuShown: boolean, panelOpen: boolean, flush = false) {
  const left = menuShown ? (flush ? sheetWidth(viewport) : sheetRoom(viewport)) : EDGE;
  const right = panelOpen ? (flush ? sheetWidth(viewport) : sheetRoom(viewport)) : EDGE;
  const gap = flush ? 0 : READER_GAP;
  const free = viewport - left - right - gap;
  const least = PAGE_MIN + READER_MIN;
  const ideal = PAGE_IDEAL + READER_IDEAL;
  // 0 at the smallest sizes, 1 at the ideal ones; both papers move by the same share.
  const t = Math.min(1, Math.max(0, (free - least) / (ideal - least)));
  // Past the ideal sizes the papers keep filling what is left (in the same proportion), so the
  // sheets touch the window edges and no ground is left empty; their text stays in its own column.
  const page = free > ideal ? Math.round((free * PAGE_IDEAL) / ideal) : Math.round(PAGE_MIN + t * (PAGE_IDEAL - PAGE_MIN));
  const reader = free >= least ? free - page : READER_MIN;
  return {
    page,
    reader,
    left,
    right,
    fits: free >= least,
    // Roomy enough that a sheet beside them is not paid for in cramped words.
    roomy: free >= least && page >= PAGE_COMFORT && reader >= READER_COMFORT
  };
}

export function desktopLayout({ viewport, menuPreferred, panelOpen, reading, readerAway, awayBy = null, flush = false }: DesktopLayoutInput): DesktopLayout {
  if (!reading) return { menuVisible: menuPreferred, menuSteppedAside: false, panelVisible: panelOpen, panelSteppedAside: false, reading: null };

  // A narrow window has no room for a sheet beside the reading paper: both sheets step aside while
  // reading and the papers take their room. Asking for a sheet then gives it the room and the
  // reading paper waits (tabs kept); closing the sheet brings the paper back.
  if (viewport < PANEL_ASIDE_BELOW) {
    if (readerAway && (menuPreferred || panelOpen)) {
      // Only the sheet that was asked for: the menu and the panel never both appear at once.
      const menuFirst = awayBy === "menu" || (awayBy === null && menuPreferred);
      const menuVisible = menuFirst ? menuPreferred : false;
      const panelVisible = menuFirst ? false : panelOpen;
      return { menuVisible, menuSteppedAside: menuPreferred && !menuVisible, panelVisible, panelSteppedAside: panelOpen && !panelVisible, reading: null };
    }
    const alone = share(viewport, false, false, flush);
    return {
      menuVisible: false,
      menuSteppedAside: menuPreferred,
      panelVisible: false,
      panelSteppedAside: panelOpen,
      reading: { page: alone.page, reader: alone.reader, left: alone.left, right: alone.right }
    };
  }

  const withMenu = menuPreferred ? share(viewport, true, panelOpen, flush) : null;
  if (withMenu?.roomy) return { menuVisible: true, menuSteppedAside: false, panelVisible: panelOpen, panelSteppedAside: false, reading: withMenu };
  // No room for both, and the writer asked for the menu: it wins, the reading paper waits.
  if (menuPreferred && readerAway) return { menuVisible: true, menuSteppedAside: false, panelVisible: panelOpen, panelSteppedAside: false, reading: null };
  const without = share(viewport, false, panelOpen, flush);
  return {
    menuVisible: false,
    menuSteppedAside: menuPreferred,
    panelVisible: panelOpen,
    panelSteppedAside: false,
    reading: { page: without.page, reader: without.reader, left: without.left, right: without.right }
  };
}

/**
 * Whether the menu, if the writer asks for it now, would have no room beside the reading paper
 * (so it would take the room and the paper would be put away). Used when the menu is asked for,
 * whatever its remembered state was.
 */
export function menuWouldTakeReadingRoom(viewport: number, panelOpen: boolean): boolean {
  return viewport < PANEL_ASIDE_BELOW || !share(viewport, true, panelOpen).roomy;
}
