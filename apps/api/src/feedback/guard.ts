import { createHash } from "node:crypto";
import type { FeedbackInput } from "@ink/schemas";

export const DEFAULT_GLOBAL_DAILY_MAX = 30;
export const DEFAULT_GLOBAL_WINDOW_MS = 24 * 60 * 60_000;
export const DEFAULT_DEDUPE_WINDOW_MS = 5 * 60_000;
export const DEFAULT_DEDUPE_MAX_ENTRIES = 1000;

export type FeedbackGuardOptions = {
  /** Best-effort in-memory global daily cap across all accounts (resets on process restart). */
  globalMax?: number;
  globalWindowMs?: number;
  /** Duplicate suppression window after confirmed mailer acceptance. */
  dedupeWindowMs?: number;
  /** Maximum entries retained in bounded in-memory deduplication storage. */
  maxEntries?: number;
  now?: () => number;
};

export type DeliveryResult =
  | { status: "delivered" }
  | { status: "rate-limited" }
  | { status: "quota-reached" }
  | { status: "failed"; code: number; error: string; message: string };

/**
 * Computes an opaque deduplication key covering all delivery-relevant fields:
 * userId, submission kind, topic (if feedback), message or research note, and contact permission.
 */
export function feedbackDedupeKey(userId: string, input: FeedbackInput): string {
  const canonical =
    input.kind === "feedback"
      ? JSON.stringify([userId, input.kind, input.topic, input.message, input.allowContact])
      : JSON.stringify([userId, input.kind, input.note ?? "", input.allowContact]);
  return createHash("sha256").update(canonical).digest("hex");
}

/**
 * Process-local safeguard for feedback delivery:
 * 1. Bounded global daily counter (best-effort; resets on process restart because `rate_limits`
 *    has a foreign key to `auth.users` and cannot store a global row without a schema migration).
 * 2. Bounded in-memory deduplication with expiration and concurrent in-flight coalescing.
 *    Entries are marked delivered only after the mailer confirms acceptance; failed deliveries
 *    release their global slot and remain retryable.
 */
export function createFeedbackGuard(options: FeedbackGuardOptions = {}) {
  const globalMax = options.globalMax ?? DEFAULT_GLOBAL_DAILY_MAX;
  const globalWindowMs = options.globalWindowMs ?? DEFAULT_GLOBAL_WINDOW_MS;
  const dedupeWindowMs = options.dedupeWindowMs ?? DEFAULT_DEDUPE_WINDOW_MS;
  const maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_DEDUPE_MAX_ENTRIES);
  const now = options.now ?? Date.now;

  let windowStart = now();
  let globalUsed = 0;

  const delivered = new Map<string, number>();
  const inFlight = new Map<string, Promise<DeliveryResult>>();

  function pruneDelivered(t: number) {
    for (const [key, expiresAt] of delivered) {
      if (expiresAt <= t) delivered.delete(key);
    }
  }

  function refreshGlobalWindow(t: number) {
    if (t - windowStart >= globalWindowMs) {
      windowStart = t;
      globalUsed = 0;
    }
  }

  return {
    isDelivered(key: string): boolean {
      const t = now();
      const expiresAt = delivered.get(key);
      if (expiresAt === undefined) return false;
      if (expiresAt <= t) {
        delivered.delete(key);
        return false;
      }
      return true;
    },

    getInFlight(key: string): Promise<DeliveryResult> | undefined {
      return inFlight.get(key);
    },

    /** Returns false when in-flight tracking is at capacity for a new key, preventing eviction of active pending deliveries. */
    canTrackInFlight(key: string): boolean {
      return inFlight.has(key) || inFlight.size < maxEntries;
    },

    /** Registers an in-flight delivery promise so concurrent identical requests coalesce without evicting active entries. */
    trackInFlight(key: string, promise: Promise<DeliveryResult>): void {
      inFlight.set(key, promise);
      const clear = () => {
        if (inFlight.get(key) === promise) inFlight.delete(key);
      };
      void promise.then(clear, clear);
    },

    /** Marks a key as delivered ONLY after the mailer confirms acceptance. */
    markDelivered(key: string): void {
      const t = now();
      pruneDelivered(t);
      if (delivered.has(key)) delivered.delete(key);
      while (delivered.size >= maxEntries) {
        const oldest = delivered.keys().next().value;
        if (oldest === undefined) break;
        delivered.delete(oldest);
      }
      delivered.set(key, t + dedupeWindowMs);
    },

    /** Reserves a slot in the global daily window before calling the mailer. */
    reserveGlobal(): boolean {
      const t = now();
      refreshGlobalWindow(t);
      if (globalUsed >= globalMax) return false;
      globalUsed += 1;
      return true;
    },

    /** Releases a reserved global slot when delivery fails before acceptance. */
    releaseGlobal(): void {
      const t = now();
      refreshGlobalWindow(t);
      if (globalUsed > 0) globalUsed -= 1;
    },

    /** Exposed for tests to verify bounded storage invariants. */
    stats() {
      return { deliveredSize: delivered.size, inFlightSize: inFlight.size, globalUsed };
    }
  };
}

export type FeedbackGuard = ReturnType<typeof createFeedbackGuard>;
