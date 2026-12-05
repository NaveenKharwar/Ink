import type { Buffer } from "./buffer";

export const VERSION_POLL_MS = 5 * 60 * 1000;
export const MAX_BACKOFF_STEPS = 4;
const UPDATED_FROM_KEY = "ink:updated-from";

export type ReloadHandoff = {
  from: string;
  to: string;
};

/** Extracts the runtime version string from `/config.js` without evaluating script text. */
export function parseConfigVersion(configJs: string): string | null {
  const match = configJs.match(/\bversion\s*:\s*["']([A-Za-z0-9._-]+)["']/);
  return match?.[1] ?? null;
}

export function currentAppVersion(): string {
  return window.__INK_CONFIG__?.version || "development";
}

export async function fetchDeployedVersion(fetchFn: typeof fetch = fetch): Promise<string | null> {
  const res = await fetchFn(`/version.json?_=${Date.now()}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Version check failed (${res.status})`);
  const data = (await res.json()) as { version?: unknown };
  return typeof data.version === "string" && data.version.trim() ? data.version.trim() : null;
}

export async function fetchReleaseNotes(version: string, fetchFn: typeof fetch = fetch): Promise<string[]> {
  try {
    const res = await fetchFn("/release-notes.json", { cache: "no-store" });
    if (!res.ok) return [];
    const data = (await res.json()) as Record<string, unknown>;
    const list = data?.[version];
    if (!Array.isArray(list)) return [];
    return list.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
  } catch {
    return [];
  }
}

export function saveReloadHandoff(handoff: ReloadHandoff, storage: Pick<Storage, "setItem"> = sessionStorage): void {
  try {
    storage.setItem(UPDATED_FROM_KEY, JSON.stringify(handoff));
  } catch {
    // Private browsing or full storage should not block reloading.
  }
}

export function peekReloadHandoff(
  currentVersion: string,
  storage: Pick<Storage, "getItem"> = sessionStorage,
  allowSimulated = false
): ReloadHandoff | null {
  try {
    const raw = storage.getItem(UPDATED_FROM_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ReloadHandoff>;
    if (typeof parsed.from !== "string" || typeof parsed.to !== "string") return null;
    if (!allowSimulated && parsed.from === currentVersion) return null;
    return { from: parsed.from, to: allowSimulated ? parsed.to : currentVersion };
  } catch {
    return null;
  }
}

export function clearReloadHandoff(storage: Pick<Storage, "removeItem"> = sessionStorage): void {
  try {
    storage.removeItem(UPDATED_FROM_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function consumeReloadHandoff(
  currentVersion: string,
  storage: Pick<Storage, "getItem" | "removeItem"> = sessionStorage,
  allowSimulated = false
): ReloadHandoff | null {
  const handoff = peekReloadHandoff(currentVersion, storage, allowSimulated);
  if (handoff) clearReloadHandoff(storage);
  return handoff;
}

/**
 * Flushes any locally buffered writing for `userId` before reloading.
 * Returns `"reloaded"` when safe to reload, or `"unsynced"` if local writing could not reach the server yet.
 */
export async function flushAndReload(opts: {
  userId: string;
  buffer: Pick<Buffer, "unsynced">;
  syncAll: (userId: string) => Promise<{ synced: number; failed: number }>;
  fromVersion: string;
  toVersion: string;
  reload: () => void;
  storage?: Pick<Storage, "setItem">;
}): Promise<"reloaded" | "unsynced"> {
  const before = await opts.buffer.unsynced(opts.userId);
  if (before.length > 0) {
    const result = await opts.syncAll(opts.userId);
    if (result.failed > 0) return "unsynced";
    const after = await opts.buffer.unsynced(opts.userId);
    if (after.length > 0) return "unsynced";
  }
  saveReloadHandoff({ from: opts.fromVersion, to: opts.toVersion }, opts.storage);
  opts.reload();
  return "reloaded";
}

export type VersionMonitorDeps = {
  currentVersion: string;
  fetchVersion: () => Promise<string | null>;
  isOnline: () => boolean;
  onUpdateReady: (nextVersion: string) => void;
  baseIntervalMs?: number;
};

/**
 * Creates a poll controller that backs off on repeated failures, skips offline checks,
 * and keeps an already-detected update available until the page reloads.
 */
export function createVersionMonitor(deps: VersionMonitorDeps) {
  const baseMs = deps.baseIntervalMs ?? VERSION_POLL_MS;
  let failures = 0;
  let detected: string | null = null;
  let inFlight = false;

  async function check(): Promise<string | null> {
    if (inFlight) return detected;
    if (!deps.isOnline()) return detected;
    inFlight = true;
    try {
      const remote = await deps.fetchVersion();
      failures = 0;
      if (remote && remote !== deps.currentVersion) {
        detected = remote;
        deps.onUpdateReady(remote);
      }
    } catch {
      failures = Math.min(MAX_BACKOFF_STEPS, failures + 1);
    } finally {
      inFlight = false;
    }
    return detected;
  }

  function nextDelayMs(): number {
    return baseMs * 2 ** failures;
  }

  return {
    check,
    nextDelayMs,
    failureCount: () => failures,
    detectedVersion: () => detected
  };
}
