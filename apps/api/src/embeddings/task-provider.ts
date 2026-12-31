import { z } from "zod";
import { configurationId, type EmbeddingConfiguration, type EmbeddingTask, unitVector } from "./configuration.js";
import type { IndexedPassage } from "./versioned.js";
import { embeddingJson } from "./http.js";
import { isPrivateEmbedder } from "../env.js";

export interface TaskEmbeddingProvider {
  readonly configurationId: string;
  embed(task: EmbeddingTask, texts: string[], signal?: AbortSignal): Promise<number[][]>;
  passages(text: string, title: string | null, signal?: AbortSignal): Promise<IndexedPassage[]>;
}

export function taskEmbeddingProvider(baseUrl: string, configuration: EmbeddingConfiguration, secret: string, timeoutMs: number, trustedSameHostNames: string[] = []): TaskEmbeddingProvider {
  configuration = Object.freeze({ ...configuration });
  if (secret.length < 16 || !Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error("Invalid inference connection.");
  const destination = new URL(baseUrl);
  const host = destination.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const loopback = ["localhost", "127.0.0.1", "::1"].includes(host);
  const trustedHost = trustedSameHostNames.some((entry) => entry.includes(".") && (host === entry || host.endsWith(`.${entry}`)));
  if (destination.username || destination.password || !isPrivateEmbedder(baseUrl, trustedSameHostNames)
    || (destination.protocol !== "https:" && !loopback && !trustedHost)) throw new Error("Unapproved inference destination.");
  const id = configurationId(configuration);
  const vector = z.custom<number[]>(unitVector);
  const span = z.object({ task: z.enum(["document", "memory"]), start: z.number().int().nonnegative(), end: z.number().int().positive(), vector });
  async function request(path: string, input: unknown, signal?: AbortSignal): Promise<unknown> {
    try {
      const response = await fetch(new URL(path, baseUrl), {
        method: "POST", redirect: "error", headers: { "Content-Type": "application/json", "X-Embedder-Secret": secret },
        body: JSON.stringify(input), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs)
      });
      if (!response.ok) throw new Error("Inference unavailable.");
      return await embeddingJson(response);
    } catch {
      throw new Error("Inference unavailable.");
    }
  }
  return {
    configurationId: id,
    async embed(task, texts, signal) {
      if (!["query", "document", "memory"].includes(task) || texts.length < 1 || texts.length > 32
        || texts.some((text) => !text || text.length > configuration.maxCharacters)) throw new Error("Invalid embedding input.");
      const parsed = z.object({ configurationId: z.literal(id), task: z.literal(task), vectors: z.array(vector).length(texts.length) })
        .safeParse(await request("/embed-v2", { task, texts }, signal));
      if (!parsed.success) throw new Error("Invalid inference response.");
      return parsed.data.vectors;
    },
    async passages(text, title, signal) {
      if (!text || text.length > configuration.maxCharacters || (title?.length ?? 0) > 200) throw new Error("Invalid passage input.");
      const parsed = z.object({ configurationId: z.literal(id), passages: z.array(span).min(2).max(configuration.maxPassages * 2) })
        .safeParse(await request("/passages-v2", { text, title }, signal));
      if (!parsed.success) throw new Error("Invalid inference response.");
      return parsed.data.passages;
    }
  };
}
