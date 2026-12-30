import type { RelatedNote } from "@ink/schemas";
import { isUuid } from "./route";

// Older pieces the writer is reading while they write: desktop tabs beside the page, or the one
// screen after the panel on a phone. Kept as one state that changes only through `readingReducer`,
// so the rules (which tab is open, when the paper is put away) live in one place.

export type BesideTab = { id: string; title: string; createdAt: string };

export type ReadingState = {
  tabs: BesideTab[];
  /** The tab being read; null when there are none. */
  active: string | null;
  /** The writer asked for the menu and it has no room beside the reading paper: the paper waits, tabs kept. */
  away: boolean;
  /** Which sheet put the paper away; on a narrow window only that sheet comes back, never both. */
  awayBy: "menu" | "panel" | null;
};

export const NOT_READING: ReadingState = { tabs: [], active: null, away: false, awayBy: null };

export type ReadingAction =
  | { type: "open"; tab: BesideTab }
  | { type: "select"; id: string }
  | { type: "close"; id: string }
  | { type: "clear" }
  | { type: "hydrate"; tabs: BesideTab[]; active: string | null }
  /** The menu was asked for; `takesRoom` says it has no room beside the reading paper (see lib/beside.ts). */
  | { type: "menuOpened"; takesRoom: boolean }
  | { type: "menuClosed" }
  /** The panel was asked for while it had stepped aside for the reading paper: the paper waits, tabs kept. */
  | { type: "panelOpened" }
  | { type: "panelClosed" };

/** The tab an older note opens as: its title, else the start of its first line. */
export function tabFor(note: Pick<RelatedNote, "id" | "title" | "lines" | "createdAt">): BesideTab {
  return { id: note.id, title: note.title?.trim() || note.lines[0]?.slice(0, 32) || "Untitled", createdAt: note.createdAt };
}

export function readingReducer(state: ReadingState, action: ReadingAction): ReadingState {
  switch (action.type) {
    case "open":
      // Asking to read a piece always shows the paper, whatever put it away.
      return {
        tabs: state.tabs.some((t) => t.id === action.tab.id) ? state.tabs : [...state.tabs, action.tab],
        active: action.tab.id,
        away: false,
        awayBy: null
      };
    case "select":
      return state.tabs.some((t) => t.id === action.id) ? { ...state, active: action.id } : state;
    case "close": {
      const tabs = state.tabs.filter((t) => t.id !== action.id);
      if (tabs.length === 0) return NOT_READING;
      return { ...state, tabs, active: state.active === action.id ? tabs[tabs.length - 1]!.id : state.active };
    }
    case "clear":
      return state === NOT_READING ? state : NOT_READING;
    case "hydrate": {
      if (action.tabs.length === 0) return state === NOT_READING ? state : NOT_READING;
      const active = action.active && action.tabs.some((t) => t.id === action.active) ? action.active : action.tabs[0]!.id;
      return { tabs: action.tabs, active, away: false, awayBy: null };
    }
    case "menuOpened":
      return action.takesRoom ? { ...state, away: true, awayBy: "menu" } : state;
    case "menuClosed":
      return state.away && state.awayBy !== "panel" ? { ...state, away: false, awayBy: null } : state;
    case "panelOpened":
      return state.tabs.length ? { ...state, away: true, awayBy: "panel" } : state;
    case "panelClosed":
      return state.away && state.awayBy !== "menu" ? { ...state, away: false, awayBy: null } : state;
  }
}

const BESIDE_PREFIX = "ink:beside:";
const MAX_BESIDE_TABS = 20;
const MAX_TAB_TITLE = 200;

export type PersistedBeside = { tabs: BesideTab[]; active: string | null };

export function besideStorageKey(userId: string, pieceId: string): string {
  return `${BESIDE_PREFIX}${userId}:${pieceId}`;
}

function defaultSessionStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function sanitizeTab(raw: unknown): BesideTab | null {
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as Record<string, unknown>;
  if (!isUuid(candidate.id as string | undefined)) return null;
  const id = (candidate.id as string).toLowerCase();
  const title = typeof candidate.title === "string" && candidate.title.trim()
    ? candidate.title.trim().slice(0, MAX_TAB_TITLE)
    : "Untitled";
  const createdAt = typeof candidate.createdAt === "string" && Number.isFinite(Date.parse(candidate.createdAt))
    ? candidate.createdAt
    : "";
  if (!createdAt) return null;
  return { id, title, createdAt };
}

export function readBesideState(
  userId: string,
  pieceId: string,
  storage: Pick<Storage, "getItem"> | null = defaultSessionStorage()
): PersistedBeside {
  if (!storage || !userId || !pieceId) return { tabs: [], active: null };
  try {
    const raw = storage.getItem(besideStorageKey(userId, pieceId));
    if (!raw) return { tabs: [], active: null };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return { tabs: [], active: null };
    const data = parsed as Record<string, unknown>;
    if (!Array.isArray(data.tabs)) return { tabs: [], active: null };
    const seen = new Set<string>();
    const tabs: BesideTab[] = [];
    for (const item of data.tabs) {
      const tab = sanitizeTab(item);
      if (!tab || seen.has(tab.id)) continue;
      seen.add(tab.id);
      tabs.push(tab);
      if (tabs.length >= MAX_BESIDE_TABS) break;
    }
    if (tabs.length === 0) return { tabs: [], active: null };
    const rawActive = typeof data.active === "string" ? data.active.toLowerCase() : null;
    const active = rawActive && seen.has(rawActive) ? rawActive : tabs[0]!.id;
    return { tabs, active };
  } catch {
    return { tabs: [], active: null };
  }
}

export function writeBesideState(
  userId: string,
  pieceId: string,
  state: PersistedBeside,
  storage: Pick<Storage, "setItem" | "removeItem"> | null = defaultSessionStorage()
): void {
  if (!storage || !userId || !pieceId) return;
  const key = besideStorageKey(userId, pieceId);
  try {
    if (state.tabs.length === 0) {
      storage.removeItem(key);
      return;
    }
    const payload: PersistedBeside = {
      tabs: state.tabs.slice(0, MAX_BESIDE_TABS).map((tab) => ({
        id: tab.id.toLowerCase(),
        title: tab.title.slice(0, MAX_TAB_TITLE),
        createdAt: tab.createdAt
      })),
      active: state.active ? state.active.toLowerCase() : state.tabs[0]!.id.toLowerCase()
    };
    storage.setItem(key, JSON.stringify(payload));
  } catch {
    // Ignore unavailable or full storage.
  }
}

export function clearBesideState(
  userId: string,
  pieceId: string,
  storage: Pick<Storage, "removeItem"> | null = defaultSessionStorage()
): void {
  if (!storage || !userId || !pieceId) return;
  try {
    storage.removeItem(besideStorageKey(userId, pieceId));
  } catch {
    // Ignore unavailable storage.
  }
}

export function clearWriterBesideStates(
  userId: string,
  storage: Pick<Storage, "length" | "key" | "removeItem"> | null = defaultSessionStorage()
): void {
  if (!storage || !userId) return;
  const prefix = `${BESIDE_PREFIX}${userId}:`;
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key && key.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch {
    // Ignore unavailable storage.
  }
}
