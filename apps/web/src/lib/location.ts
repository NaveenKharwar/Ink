import { useSyncExternalStore } from "react";

export type LocationSnapshot = {
  pathname: string;
  search: string;
};

export type OverlayKind = "search" | "history" | "study" | "files-pdf" | "files-picture";

export type OverlayHistoryState = {
  inkOverlay: OverlayKind;
  inkOverlayId?: string;
};

const listeners = new Set<() => void>();
let listeningToPop = false;
let cachedKey = "";
let cachedSnapshot: LocationSnapshot = { pathname: "/", search: "" };

function notify() {
  for (const listener of listeners) listener();
}

function getSnapshot(): LocationSnapshot {
  if (typeof window === "undefined") return cachedSnapshot;
  const pathname = window.location.pathname;
  const search = window.location.search;
  const key = `${pathname}\0${search}`;
  if (key !== cachedKey) {
    cachedKey = key;
    cachedSnapshot = { pathname, search };
  }
  return cachedSnapshot;
}

const serverSnapshot: LocationSnapshot = { pathname: "/", search: "" };

export function subscribeLocation(listener: () => void): () => void {
  listeners.add(listener);
  if (typeof window !== "undefined" && !listeningToPop) {
    window.addEventListener("popstate", notify);
    listeningToPop = true;
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== "undefined" && listeningToPop) {
      window.removeEventListener("popstate", notify);
      listeningToPop = false;
    }
  };
}

/** Current pathname and search string, updated for popstate, pushLocation, and replaceLocation. */
export function useLocation(): LocationSnapshot {
  return useSyncExternalStore(subscribeLocation, getSnapshot, () => serverSnapshot);
}

export function currentUrl(): string {
  return typeof window === "undefined" ? "/" : `${window.location.pathname}${window.location.search}`;
}

export function pushLocation(url: string, state: unknown = null): void {
  if (typeof window === "undefined") return;
  if (currentUrl() === url) return;
  window.history.pushState(state, "", url);
  notify();
}

export function replaceLocation(url: string, state?: unknown): void {
  if (typeof window === "undefined") return;
  const nextState = state === undefined ? window.history.state : state;
  if (currentUrl() === url && nextState === window.history.state) return;
  window.history.replaceState(nextState, "", url);
  notify();
}

/** Replaces the current URL in place while preserving unrelated history state fields. */
export function replaceUrl(url: string): void {
  if (typeof window === "undefined") return;
  if (currentUrl() === url) return;
  window.history.replaceState(window.history.state, "", url);
  notify();
}

export function overlayHistoryState(kind: OverlayKind, id?: string): OverlayHistoryState {
  return id ? { inkOverlay: kind, inkOverlayId: id.toLowerCase() } : { inkOverlay: kind };
}

export function isOverlayHistoryEntry(state: unknown, kind: OverlayKind, id?: string): boolean {
  if (!state || typeof state !== "object") return false;
  const record = state as Partial<OverlayHistoryState>;
  if (record.inkOverlay !== kind) return false;
  if (id === undefined) return true;
  return record.inkOverlayId === id.toLowerCase();
}

export function isSearchHistoryEntry(state: unknown = typeof window !== "undefined" ? window.history.state : null): boolean {
  return isOverlayHistoryEntry(state, "search");
}

/**
 * Closes an overlay using browser Back only when the current history entry is known to have been
 * pushed for that exact overlay; otherwise clears its parameters in place with replaceState.
 */
export function closeOverlayLocation(kind: OverlayKind, fallbackUrl: string, id?: string): void {
  if (typeof window === "undefined") return;
  if (isOverlayHistoryEntry(window.history.state, kind, id)) {
    window.history.back();
    return;
  }
  replaceLocation(fallbackUrl, clearOverlayState(window.history.state, kind));
}

export function clearOverlayState(state: unknown, kind?: OverlayKind): unknown {
  if (!state || typeof state !== "object") return null;
  const record = state as Record<string, unknown>;
  if (!("inkOverlay" in record)) return state;
  if (kind && record.inkOverlay !== kind) return state;
  const next = { ...record };
  delete next.inkOverlay;
  delete next.inkOverlayId;
  return Object.keys(next).length > 0 ? next : null;
}
