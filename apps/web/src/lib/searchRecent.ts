export type OpenedSearchEntry = { id: string; at: number };

const RECENT_CLEARED_KEY = (userId: string) => `ink:search-recent-cleared:${userId}`;
const RECENT_OPENED_KEY = (userId: string) => `ink:search-recent-opened:${userId}`;

export function readSearchRecentOpened(userId?: string): OpenedSearchEntry[] {
  if (!userId) return [];
  try {
    const raw = localStorage.getItem(RECENT_OPENED_KEY(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is OpenedSearchEntry =>
        Boolean(item) && typeof item.id === "string" && typeof item.at === "number" && Number.isFinite(item.at) && item.at > 0
    );
  } catch {
    return [];
  }
}

export function recordSearchRecentOpen(userId: string | undefined, id: string) {
  if (!userId) return;
  try {
    const existing = readSearchRecentOpened(userId).filter((item) => item.id !== id);
    const next = [{ id, at: Date.now() }, ...existing].slice(0, 10);
    localStorage.setItem(RECENT_OPENED_KEY(userId), JSON.stringify(next));
  } catch {
    // Ignore unavailable storage.
  }
}

export function readSearchRecentClearedAt(userId?: string): number {
  if (!userId) return 0;
  try {
    const raw = localStorage.getItem(RECENT_CLEARED_KEY(userId));
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export function saveSearchRecentClearedAt(userId: string | undefined, timestamp: number) {
  if (!userId) return;
  try {
    localStorage.setItem(RECENT_CLEARED_KEY(userId), String(timestamp));
    localStorage.removeItem(RECENT_OPENED_KEY(userId));
  } catch {
    // Ignore unavailable storage.
  }
}

export function clearSearchRecentState(userId: string) {
  try {
    localStorage.removeItem(RECENT_CLEARED_KEY(userId));
    localStorage.removeItem(RECENT_OPENED_KEY(userId));
  } catch {
    // Ignore unavailable storage.
  }
}
