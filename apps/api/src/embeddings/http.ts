import { z } from "zod";
import type { EmbedderMetricsSnapshot } from "../diagnostics.js";
import { EMBEDDING_DIMENSIONS, type EmbeddingProvider } from "./provider.js";

const responseSchema = z.object({
  model: z.string(),
  vectors: z.array(z.array(z.number()).length(EMBEDDING_DIMENSIONS))
});

const metricsSchema = z.object({
  rss_mb: z.number(),
  in_flight: z.number().int().nonnegative(),
  waiting_high: z.number().int().nonnegative(),
  waiting_normal: z.number().int().nonnegative()
});

export type EmbedPriority = "high" | "normal";

export async function embeddingJson(response: Response): Promise<unknown> {
  const maximum = 8_000_000;
  if (Number(response.headers.get("content-length")) > maximum) {
    await response.body?.cancel();
    throw new Error("Invalid inference response size.");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Empty inference response.");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > maximum) {
        await reader.cancel();
        throw new Error("Invalid inference response size.");
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } finally {
    reader.releaseLock();
  }
}

/** Calls the embedder service (apps/embedder). */
export function httpEmbeddingProvider(
  baseUrl: string,
  model = "BAAI/bge-m3",
  timeoutMs = 60_000,
  secret?: string,
  priority: EmbedPriority = "normal"
): EmbeddingProvider {
  const url = new URL("/embed", baseUrl);
  return {
    model,
    async embed(texts, signal, requestId) {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (secret) headers["X-Embedder-Secret"] = secret;
      if (priority === "high") headers["X-Embedder-Priority"] = "high";
      if (requestId) headers["X-Request-Id"] = requestId;
      let res: Response;
      try {
        res = await fetch(url, {
          method: "POST",
          redirect: "error",
          headers,
          body: JSON.stringify({ texts }),
          signal: signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]) : AbortSignal.timeout(timeoutMs)
        });
      } catch {
        throw new Error("Embedder request failed.");
      }
      if (!res.ok) throw new Error(`Embedder answered ${res.status}.`);
      let payload: unknown;
      try {
        payload = await embeddingJson(res);
      } catch {
        throw new Error("Embedder returned an invalid response.");
      }
      const parsed = responseSchema.safeParse(payload);
      if (!parsed.success) throw new Error("Embedder returned an invalid response.");
      const { vectors, model: returnedModel } = parsed.data;
      if (returnedModel !== model) throw new Error("Embedder configuration mismatch.");
      if (vectors.length !== texts.length) throw new Error("Embedder returned the wrong number of vectors.");
      if (vectors.some((vector) => vector.some((value) => !Number.isFinite(value)) || Math.abs(Math.hypot(...vector) - 1) > 0.01)) {
        throw new Error("Embedder returned an invalid unit vector.");
      }
      return vectors;
    }
  };
}

/** Fetches privacy-scrubbed embedder runtime metrics (RAM and queue depth; never text). */
export async function fetchEmbedderMetrics(
  baseUrl: string,
  secret?: string,
  timeoutMs = 3_000
): Promise<EmbedderMetricsSnapshot | null> {
  const url = new URL("/metrics", baseUrl);
  const headers: Record<string, string> = {};
  if (secret) headers["X-Embedder-Secret"] = secret;
  try {
    const res = await fetch(url, { method: "GET", redirect: "error", headers, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const parsed = metricsSchema.safeParse(await res.json());
    if (!parsed.success) return null;
    return {
      rssMb: parsed.data.rss_mb,
      inFlight: parsed.data.in_flight,
      waitingHigh: parsed.data.waiting_high,
      waitingNormal: parsed.data.waiting_normal
    };
  } catch {
    return null;
  }
}
