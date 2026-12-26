import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";

const MAX_SAMPLES_PER_ROUTE = 512;
const MAX_ROUTE_BUCKETS = 128;
const MAX_ERROR_CODES = 128;
const METRICS_WINDOW_MS = 60_000;
const MAX_METRICS_FAILED_PER_WINDOW = 10;
const MAX_METRICS_REQUESTS_PER_WINDOW = 60;

type RouteBucket = {
  count: number;
  s2xx: number;
  s4xx: number;
  s5xx: number;
  maxMs: number;
  samples: number[];
  cursor: number;
};

export type EmbedderMetricsSnapshot = {
  rssMb: number;
  inFlight: number;
  waitingHigh: number;
  waitingNormal: number;
};

export type DiagnosticsSnapshot = {
  asOf: string;
  uptimeSeconds: number;
  memory: { rssMb: number; heapUsedMb: number };
  totals: { requests: number; s2xx: number; s4xx: number; s5xx: number };
  errorCodes: Record<string, number>;
  routes: Record<string, { count: number; s2xx: number; s4xx: number; s5xx: number; p50Ms: number; p95Ms: number; maxMs: number }>;
  embedderQueuePending?: number | null;
  embedder?: EmbedderMetricsSnapshot | null;
};

export interface Diagnostics {
  recordRequest(method: string, routePattern: string, statusCode: number, durationMs: number): void;
  recordError(code: string): void;
  snapshot(): Promise<DiagnosticsSnapshot>;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]! * 10) / 10;
}

function safeEqualSecret(actual: string, expected: string): boolean {
  const a = createHash("sha256").update(actual).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * Privacy-scrubbed operational metrics collector. Tracks only route patterns (never piece IDs,
 * user IDs, query strings, or writing text), status classes, latencies, error codes, and process RAM.
 */
export function createDiagnostics(options: {
  startedAtMs?: number;
  now?: () => number;
  queuePending?: () => Promise<number | null>;
  embedderMetrics?: () => Promise<EmbedderMetricsSnapshot | null>;
} = {}): Diagnostics {
  const now = options.now ?? (() => Date.now());
  const startedAtMs = options.startedAtMs ?? now();
  const routes = new Map<string, RouteBucket>();
  const errorCodes = new Map<string, number>();
  const totals = { requests: 0, s2xx: 0, s4xx: 0, s5xx: 0 };

  return {
    recordRequest(method, routePattern, statusCode, durationMs) {
      const candidate = `${method.toUpperCase()} ${routePattern || "unmatched"}`;
      const key = routes.has(candidate) || routes.size < MAX_ROUTE_BUCKETS ? candidate : "OTHER";
      let bucket = routes.get(key);
      if (!bucket) {
        bucket = { count: 0, s2xx: 0, s4xx: 0, s5xx: 0, maxMs: 0, samples: [], cursor: 0 };
        routes.set(key, bucket);
      }
      const ms = Math.max(0, Number.isFinite(durationMs) ? durationMs : 0);
      bucket.count++;
      totals.requests++;
      if (statusCode >= 500) {
        bucket.s5xx++;
        totals.s5xx++;
      } else if (statusCode >= 400) {
        bucket.s4xx++;
        totals.s4xx++;
      } else if (statusCode >= 200 && statusCode < 400) {
        bucket.s2xx++;
        totals.s2xx++;
      }
      if (ms > bucket.maxMs) bucket.maxMs = Math.round(ms * 10) / 10;
      if (bucket.samples.length < MAX_SAMPLES_PER_ROUTE) {
        bucket.samples.push(ms);
      } else {
        bucket.samples[bucket.cursor] = ms;
        bucket.cursor = (bucket.cursor + 1) % MAX_SAMPLES_PER_ROUTE;
      }
    },

    recordError(code) {
      const candidate = code || "unknown";
      const clean = errorCodes.has(candidate) || errorCodes.size < MAX_ERROR_CODES ? candidate : "other";
      errorCodes.set(clean, (errorCodes.get(clean) ?? 0) + 1);
    },

    async snapshot() {
      const mem = process.memoryUsage();
      const routeSummary: DiagnosticsSnapshot["routes"] = {};
      for (const [key, bucket] of routes.entries()) {
        routeSummary[key] = {
          count: bucket.count,
          s2xx: bucket.s2xx,
          s4xx: bucket.s4xx,
          s5xx: bucket.s5xx,
          p50Ms: percentile(bucket.samples, 50),
          p95Ms: percentile(bucket.samples, 95),
          maxMs: bucket.maxMs
        };
      }
      const snapshot: DiagnosticsSnapshot = {
        asOf: new Date(now()).toISOString(),
        uptimeSeconds: Math.max(0, Math.floor((now() - startedAtMs) / 1000)),
        memory: {
          rssMb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
          heapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10
        },
        totals: { ...totals },
        errorCodes: Object.fromEntries(errorCodes.entries()),
        routes: routeSummary
      };
      if (options.queuePending) {
        snapshot.embedderQueuePending = await options.queuePending().catch(() => null);
      }
      if (options.embedderMetrics) {
        snapshot.embedder = await options.embedderMetrics().catch(() => null);
      }
      return snapshot;
    }
  };
}

/** Operator-only metrics route gated by a shared secret header and sliding-window throttle; never exposes writer data. */
export function registerMetricsRoute(app: FastifyInstance, secret: string, diagnostics: Diagnostics, now: () => number = () => Date.now()) {
  let windowStart = now();
  let requestsInWindow = 0;
  let failuresInWindow = 0;

  app.get("/api/internal/metrics", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const current = now();
    if (current - windowStart >= METRICS_WINDOW_MS) {
      windowStart = current;
      requestsInWindow = 0;
      failuresInWindow = 0;
    }
    if (requestsInWindow >= MAX_METRICS_REQUESTS_PER_WINDOW || failuresInWindow >= MAX_METRICS_FAILED_PER_WINDOW) {
      return reply.code(429).send({ error: "too_many_requests", message: "Too many metrics requests." });
    }
    requestsInWindow++;

    const header = request.headers["x-metrics-secret"];
    const supplied = typeof header === "string" ? header : "";
    if (!supplied || !safeEqualSecret(supplied, secret)) {
      failuresInWindow++;
      return reply.code(401).send({ error: "unauthorized", message: "Metrics secret required." });
    }
    return diagnostics.snapshot();
  });
}
