import type { Noticed } from "@ink/schemas";
import { useEffect, useState } from "react";
import { pieces } from "../lib/api";

const cacheKey = (userId: string) => `ink:noticed:${userId}`;

function readCache(userId: string): Noticed | null {
  try {
    const raw = sessionStorage.getItem(cacheKey(userId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && "kind" in parsed ? (parsed as Noticed) : null;
  } catch {
    return null;
  }
}

function writeCache(userId: string, value: Noticed | null) {
  try {
    if (value) sessionStorage.setItem(cacheKey(userId), JSON.stringify(value));
    else sessionStorage.removeItem(cacheKey(userId));
  } catch {
    // Ignore storage errors.
  }
}

export function clearNoticedCache(userId: string) {
  try {
    sessionStorage.removeItem(cacheKey(userId));
  } catch {
    // Ignore storage errors.
  }
}

/**
 * The remark under the All writing title. Hydrates immediately from the session cache when
 * available and refreshes silently in the background; nothing close or a failed ask shows nothing,
 * with no loader and no error.
 */
export function useNoticed(userId: string): Noticed | null {
  const [noticed, setNoticed] = useState<Noticed | null>(() => readCache(userId));
  useEffect(() => {
    setNoticed(readCache(userId));
    const controller = new AbortController();
    pieces.noticed(controller.signal).then(
      (res) => {
        if (controller.signal.aborted) return;
        const next = res?.noticed ?? null;
        setNoticed(next);
        writeCache(userId, next);
      },
      () => undefined
    );
    return () => controller.abort();
  }, [userId]);
  return noticed;
}
