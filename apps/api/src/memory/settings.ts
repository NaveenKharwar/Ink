import { readFile, stat } from "node:fs/promises";
import { z } from "zod";
import { embeddingConfiguration } from "../embeddings/configuration.js";

const cutoff = z.number().min(0).max(1);
export const memorySettings = z.object({
  configuration: embeddingConfiguration,
  ranking: z.object({
    semanticMinimum: cutoff,
    relatedMinimum: cutoff,
    sideMinimum: cutoff,
    noticedMinimum: cutoff,
    copyJaccard: z.number().positive().max(1),
    lexicalWeight: z.number().positive(),
    semanticWeight: z.number().positive(),
    rankOffset: z.number().positive(),
    spike: z.object({
      minimum: cutoff,
      zScore: z.number().positive(),
      minPieces: z.number().int().min(2)
    }).strict().optional()
  }).strict(),
  requestTimeoutMs: z.number().int().positive().max(300_000),
  approval: z.object({
    reviewedAt: z.string().datetime({ offset: true }),
    runtimeReportSha256: z.string().regex(/^[a-f0-9]{64}$/),
    relevanceReportSha256: z.string().regex(/^[a-f0-9]{64}$/)
  }).strict()
}).strict();
export type MemorySettings = z.infer<typeof memorySettings>;

export async function readMemorySettings(path: string): Promise<MemorySettings> {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > 64_000) throw new Error();
    return memorySettings.parse(JSON.parse(await readFile(path, "utf8")));
  } catch {
    throw new Error("Invalid memory settings. A reviewed runtime and relevance configuration is required.");
  }
}
