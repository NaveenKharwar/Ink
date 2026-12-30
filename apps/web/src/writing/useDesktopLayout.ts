import type { RelatedNote } from "@ink/schemas";
import { useCallback, useEffect, useReducer, useRef } from "react";
import { desktopLayout, menuWouldTakeReadingRoom } from "../lib/beside";
import { NOT_READING, readBesideState, readingReducer, tabFor, writeBesideState, type ReadingState } from "../lib/reading";
import { useViewportWidth } from "../lib/useViewportWidth";

type Input = {
  /** The authenticated writer ID, used to scope persisted reading tabs in sessionStorage. */
  userId: string;
  /** The writer's own choice for the menu (remembered on the device). */
  menuPreferred: boolean;
  setMenuPreferred: (open: boolean) => void;
  panelOpen: boolean;
  /** The piece being written; none on screens that are not a piece. */
  pieceId: string | null;
};

type ScopedReading = { scope: string; state: ReadingState };

const scopeFor = (userId: string, pieceId: string | null) => (pieceId ? `${userId}:${pieceId}` : "");

function initialReading(userId: string, pieceId: string | null): ScopedReading {
  const scope = scopeFor(userId, pieceId);
  if (!pieceId) return { scope, state: NOT_READING };
  const saved = readBesideState(userId, pieceId);
  return {
    scope,
    state: saved.tabs.length > 0 ? { tabs: saved.tabs, active: saved.active, away: false, awayBy: null } : NOT_READING
  };
}

/**
 * How the desktop screen is shared between the menu, the page, the reading paper and the panel,
 * and the older pieces being read. Everything about it is here: the screen only reads the answer
 * and calls the actions. The sizes come from `desktopLayout` (lib/beside.ts), the tabs from
 * `readingReducer` (lib/reading.ts).
 */
export function useDesktopLayout({ userId, menuPreferred, setMenuPreferred, panelOpen, pieceId }: Input) {
  const viewport = useViewportWidth();
  const currentScope = scopeFor(userId, pieceId);
  const [scoped, dispatch] = useReducer(
    (current: ScopedReading, action: Parameters<typeof readingReducer>[1] & { scope?: string }): ScopedReading => {
      if (action.type === "hydrate") {
        const nextScope = action.scope ?? current.scope;
        return { scope: nextScope, state: readingReducer(NOT_READING, action) };
      }
      return { scope: current.scope, state: readingReducer(current.state, action) };
    },
    undefined,
    () => initialReading(userId, pieceId)
  );
  const hydratedScope = useRef(scoped.scope);

  // Hydrate saved tabs when switching writer or piece; never carry one piece's tabs to another.
  useEffect(() => {
    if (hydratedScope.current === currentScope) return;
    hydratedScope.current = currentScope;
    if (!pieceId) {
      dispatch({ type: "hydrate", scope: currentScope, tabs: [], active: null });
      return;
    }
    const saved = readBesideState(userId, pieceId);
    dispatch({ type: "hydrate", scope: currentScope, tabs: saved.tabs, active: saved.active });
  }, [userId, pieceId, currentScope]);

  const activeState = scoped.scope === currentScope ? scoped.state : NOT_READING;

  // Persist only when the reducer state belongs to the active (userId, pieceId) scope.
  useEffect(() => {
    if (!pieceId || scoped.scope !== currentScope) return;
    writeBesideState(userId, pieceId, { tabs: scoped.state.tabs, active: scoped.state.active });
  }, [userId, pieceId, currentScope, scoped.scope, scoped.state.tabs, scoped.state.active]);

  const reading = pieceId !== null && activeState.tabs.length > 0;
  const layout = desktopLayout({
    viewport,
    menuPreferred,
    panelOpen,
    reading,
    readerAway: activeState.away,
    awayBy: activeState.awayBy
  });

  // ☰ and ⌘\: asking for the menu while it has stepped aside puts the reading paper away (tabs
  // kept) instead of closing anything; closing the menu brings the paper back.
  // Whether the menu would take the room the reading paper is using. Judged from the window and
  // the panel, not from the menu's earlier state: it holds whether the menu was open or closed.
  const takesRoom = reading && menuWouldTakeReadingRoom(viewport, panelOpen);
  const openMenu = useCallback(() => {
    dispatch({ type: "menuOpened", takesRoom });
    setMenuPreferred(true);
  }, [takesRoom, setMenuPreferred]);
  const closeMenu = useCallback(() => {
    dispatch({ type: "menuClosed" });
    setMenuPreferred(false);
  }, [setMenuPreferred]);
  const menuVisible = layout.menuVisible;
  const toggleMenu = useCallback(() => (menuVisible ? closeMenu() : openMenu()), [menuVisible, closeMenu, openMenu]);

  return {
    layout,
    menuVisible,
    tabs: activeState.tabs,
    /** The tab being read (the first one if none is chosen yet). */
    active: activeState.active ?? activeState.tabs[0]?.id ?? null,
    read: useCallback((note: RelatedNote) => dispatch({ type: "open", tab: tabFor(note) }), []),
    select: useCallback((id: string) => dispatch({ type: "select", id }), []),
    close: useCallback((id: string) => dispatch({ type: "close", id }), []),
    stop: useCallback(() => dispatch({ type: "clear" }), []),
    openMenu,
    closeMenu,
    toggleMenu,
    /** The panel is wanted but has stepped aside for the reading paper. */
    panelSteppedAside: layout.panelSteppedAside,
    panelVisible: layout.panelVisible,
    /** Asking for the panel while it has stepped aside: it takes the room, the reading paper waits. */
    showPanel: useCallback(() => dispatch({ type: "panelOpened" }), []),
    /** The panel was closed: a reading paper that was waiting comes back. */
    panelClosed: useCallback(() => dispatch({ type: "panelClosed" }), [])
  };
}
