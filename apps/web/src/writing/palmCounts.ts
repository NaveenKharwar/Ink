export type PalmCounts = { contacts: number; completed: number; cancelled: number; undo: number };
export type PalmCountsChoice = "yes" | "no";
export type PalmInputMode = "finger" | "pen" | "mouse" | "unknown";
const KEY = "ink-palm-counts-v2";
const DISMISSED_KEY = "ink-palm-counts-dismissed-v1";
export const palmCountsEnabled = window.__INK_CONFIG__?.palmCountsEnabled ?? __PALM_COUNTS_ENABLED__;

export function palmCountsCategories(userAgent: string) {
  const deviceFamily = /android/i.test(userAgent) ? "android" : /iphone|ipad|ipod/i.test(userAgent) ? "ios" : "other";
  const browserFamily = /firefox|fxios/i.test(userAgent) ? "firefox" : /chrome|crios|chromium|edg|opr/i.test(userAgent) ? "chromium" : /safari/i.test(userAgent) ? "safari" : "other";
  return { deviceFamily, browserFamily, filterVersion: "v2" } as const;
}

export function readPalmCountsChoice(userId: string): PalmCountsChoice | null {
  try {
    const value = localStorage.getItem(`${KEY}:${userId}`);
    return value === "yes" || value === "no" ? value : null;
  } catch { return null; }
}

export function savePalmCountsChoice(userId: string, value: PalmCountsChoice): boolean {
  try { const key = `${KEY}:${userId}`; localStorage.setItem(key, value); return localStorage.getItem(key) === value; } catch { return false; }
}

export function readPalmCountsDismissed(userId: string): boolean {
  try {
    return localStorage.getItem(`${DISMISSED_KEY}:${userId}`) === "1";
  } catch { return false; }
}

export function savePalmCountsDismissed(userId: string): void {
  try { localStorage.setItem(`${DISMISSED_KEY}:${userId}`, "1"); } catch { /* ignore */ }
}

export function sendPalmCounts(userId: string, counts: PalmCounts, inputMode: PalmInputMode) {
  if (!palmCountsEnabled || readPalmCountsChoice(userId) !== "yes" || counts.contacts === 0) return;
  const bound = (value: number) => Math.max(0, Math.min(5000, Math.floor(value)));
  const bounded = { contacts: bound(counts.contacts), completed: bound(counts.completed), cancelled: bound(counts.cancelled), undo: bound(counts.undo), inputMode, ...palmCountsCategories(navigator.userAgent) };
  void fetch("/api/experiments/palm", { method: "POST", credentials: "omit", referrerPolicy: "no-referrer", headers: { "content-type": "application/json" }, body: JSON.stringify(bounded), keepalive: true }).catch(() => undefined);
}
