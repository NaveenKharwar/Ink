import type { LibraryItem } from "@ink/schemas";
import { useCallback, useEffect, useState } from "react";
import { pieces } from "../lib/api";

export type Library = {
  /** Null until the first answer arrives. */
  items: LibraryItem[] | null;
  refresh: () => void;
  patchItem: (id: string, patch: Partial<Pick<LibraryItem, "status" | "includeInMemory">>) => void;
  removeItem: (id: string) => void;
};

/**
 * The writer's whole library, light (first two lines per piece). Fetched once, and again
 * whenever `refresh` is called: when the menu or All writing opens, so a piece written
 * a moment ago is there.
 */
export function useLibrary(): Library {
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    pieces.library().then(
      (res) => {
        if (cancelled) return;
        setItems(res.items);
      },
      () => undefined
    );
    return () => {
      cancelled = true;
    };
  }, [tick]);

  const refresh = useCallback(() => setTick((n) => n + 1), []);
  const patchItem = useCallback((id: string, patch: Partial<Pick<LibraryItem, "status" | "includeInMemory">>) => {
    setItems((prev) => (prev ? prev.map((item) => (item.id === id ? { ...item, ...patch } : item)) : prev));
  }, []);
  const removeItem = useCallback((id: string) => {
    setItems((prev) => (prev ? prev.filter((item) => item.id !== id) : prev));
  }, []);
  return { items, refresh, patchItem, removeItem };
}
