import type { LibraryItem } from "@ink/schemas";
import { useCallback, useEffect, useState } from "react";
import { pieces } from "../lib/api";

export type Library = {
  /** Null until the first answer arrives (or cached for this session). */
  items: LibraryItem[] | null;
  /** True once a fresh library response has arrived from the server. */
  fresh: boolean;
  /** True when the latest library fetch failed. */
  failed: boolean;
  refresh: () => void;
  patchItem: (id: string, patch: Partial<Pick<LibraryItem, "status" | "includeInMemory">>) => void;
  removeItem: (id: string) => void;
};

const cacheKey = (userId: string) => `ink:library:${userId}`;

function readCache(userId: string): LibraryItem[] | null {
  try {
    const raw = sessionStorage.getItem(cacheKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LibraryItem[]) : null;
  } catch {
    return null;
  }
}

function writeCache(userId: string, items: LibraryItem[]) {
  try {
    sessionStorage.setItem(cacheKey(userId), JSON.stringify(items));
  } catch {
    // Ignore storage quota / private-browsing errors.
  }
}

export function clearLibraryCache(userId: string) {
  try {
    sessionStorage.removeItem(cacheKey(userId));
  } catch {
    // Ignore storage errors.
  }
}

/**
 * The writer's whole library, light (first two lines per piece). Hydrates immediately from
 * the session cache when available, and refreshes silently in the background.
 */
export function useLibrary(userId: string): Library {
  const [items, setItems] = useState<LibraryItem[] | null>(() => readCache(userId));
  const [fresh, setFresh] = useState(false);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    setItems(readCache(userId));
    setFresh(false);
    setFailed(false);
  }, [userId]);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    pieces.library().then(
      (res) => {
        if (cancelled) return;
        setItems(res.items);
        setFresh(true);
        setFailed(false);
        writeCache(userId, res.items);
      },
      () => {
        if (!cancelled) setFailed(true);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [userId, tick]);

  const refresh = useCallback(() => setTick((n) => n + 1), []);
  const patchItem = useCallback(
    (id: string, patch: Partial<Pick<LibraryItem, "status" | "includeInMemory">>) => {
      setItems((prev) => {
        if (!prev) return prev;
        const next = prev.map((item) => (item.id === id ? { ...item, ...patch } : item));
        writeCache(userId, next);
        return next;
      });
    },
    [userId]
  );
  const removeItem = useCallback(
    (id: string) => {
      setItems((prev) => {
        if (!prev) return prev;
        const next = prev.filter((item) => item.id !== id);
        writeCache(userId, next);
        return next;
      });
    },
    [userId]
  );
  return { items, fresh, failed, refresh, patchItem, removeItem };
}
