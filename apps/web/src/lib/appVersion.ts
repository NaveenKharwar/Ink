import type { Buffer } from "./buffer";

export const VERSION_POLL_MS = 5 * 60 * 1000;
export const MAX_BACKOFF_STEPS = 4;
export const RELOAD_SYNC_TIMEOUT_MS = 10_000;
const UPDATED_FROM_KEY = "ink:updated-from";
const LAST_SEEN_VERSION_PREFIX = "ink:last-seen-version:";

export type ReloadHandoff = {
  from: string;
  to: string;
};

export type ReleaseEntry = {
  version: string;
  notes: string[];
};

/** Parses a plain `MAJOR.MINOR.PATCH` version string (ignoring an optional leading `v`). */
export function parseSemver(version: string): [number, number, number] | null {
  const match = version.trim().match(/^v?(\d+)\.(\d+)\.(\d+)$/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** Compares two semver strings. Returns `> 0` when `a` is newer than `b`, `0` when equal or unparseable. */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa[i]! !== pb[i]!) return pa[i]! - pb[i]!;
  }
  return 0;
}

function getLocalStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function readLastSeenVersion(
  userId: string,
  storage: Pick<Storage, "getItem"> | null = getLocalStorage()
): string | null {
  if (!userId || !storage) return null;
  try {
    const value = storage.getItem(`${LAST_SEEN_VERSION_PREFIX}${userId}`);
    return value && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

export function writeLastSeenVersion(
  userId: string,
  version: string,
  storage: Pick<Storage, "setItem"> | null = getLocalStorage()
): void {
  if (!userId || !version.trim() || !storage) return;
  try {
    storage.setItem(`${LAST_SEEN_VERSION_PREFIX}${userId}`, version.trim());
  } catch {
    // Private browsing or full storage should not break the app.
  }
}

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

export async function fetchAllReleaseNotes(fetchFn: typeof fetch = fetch): Promise<Record<string, string[]>> {
  try {
    const res = await fetchFn("/release-notes.json", { cache: "no-store" });
    if (!res.ok) return {};
    const data = (await res.json()) as Record<string, unknown>;
    if (!data || typeof data !== "object") return {};
    const out: Record<string, string[]> = {};
    for (const [key, value] of Object.entries(data)) {
      if (!Array.isArray(value)) continue;
      const lines = value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
      if (lines.length > 0) out[key] = lines;
    }
    return out;
  } catch {
    return {};
  }
}

export async function fetchReleaseNotes(version: string, fetchFn: typeof fetch = fetch): Promise<string[]> {
  const all = await fetchAllReleaseNotes(fetchFn);
  return all[version] ?? [];
}

/**
 * Collects every release with notes strictly newer than `fromVersion` up to and including `toVersion`,
 * ordered newest first so writers returning after multiple releases see everything they missed.
 */
export function collectMissedReleases(
  allNotes: Record<string, string[]>,
  fromVersion: string,
  toVersion: string
): ReleaseEntry[] {
  if (!parseSemver(fromVersion) || !parseSemver(toVersion)) return [];
  if (compareSemver(toVersion, fromVersion) <= 0) return [];
  return Object.entries(allNotes)
    .filter(([version, notes]) => {
      if (!parseSemver(version) || notes.length === 0) return false;
      return compareSemver(version, fromVersion) > 0 && compareSemver(version, toVersion) <= 0;
    })
    .sort(([a], [b]) => compareSemver(b, a))
    .map(([version, notes]) => ({ version, notes }));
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
 * Returns `"reloaded"` when safe to reload, `"unsynced"` if local writing could not reach the server
 * in time, or `"error"` if reading the local buffer threw.
 */
export async function flushAndReload(opts: {
  userId: string;
  buffer: Pick<Buffer, "unsynced">;
  syncAll: (userId: string) => Promise<{ synced: number; failed: number }>;
  fromVersion: string;
  toVersion: string;
  reload: () => void;
  storage?: Pick<Storage, "setItem">;
  timeoutMs?: number;
}): Promise<"reloaded" | "unsynced" | "error"> {
  const timeoutMs = opts.timeoutMs ?? RELOAD_SYNC_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const work = async (): Promise<"reloaded" | "unsynced"> => {
      const before = await opts.buffer.unsynced(opts.userId);
      if (before.length > 0) {
        const result = await opts.syncAll(opts.userId);
        if (result.failed > 0) return "unsynced";
        const after = await opts.buffer.unsynced(opts.userId);
        if (after.length > 0) return "unsynced";
      }
      return "reloaded";
    };

    const timedOut = new Promise<"unsynced">((resolve) => {
      timer = setTimeout(() => resolve("unsynced"), timeoutMs);
    });

    const outcome = await Promise.race([work(), timedOut]);
    if (outcome !== "reloaded") return outcome;
  } catch {
    return "error";
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }

  saveReloadHandoff({ from: opts.fromVersion, to: opts.toVersion }, opts.storage);
  opts.reload();
  return "reloaded";
}

export function triggerReload(loc: Pick<Location, "reload" | "replace" | "href"> = window.location): void {
  try {
    loc.reload();
  } catch {
    loc.replace(loc.href);
  }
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
