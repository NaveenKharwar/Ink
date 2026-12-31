import { createHash } from "node:crypto";
import { z } from "zod";

export const embeddingConfiguration = z.object({
  version: z.number().int().positive(),
  model: z.literal("google/embeddinggemma-2"),
  revision: z.string().regex(/^[a-f0-9]{40}$/),
  artifactSha256: z.string().regex(/^[a-f0-9]{64}$/),
  runtime: z.string().min(1).max(200),
  dimensions: z.literal(768),
  pooling: z.literal("mean-projection"),
  normalization: z.literal("l2"),
  precision: z.enum(["float32", "bfloat16"]),
  queryPrompt: z.string().min(1).max(500),
  documentPrompt: z.string().min(1).max(500),
  memoryPrompt: z.string().min(1).max(500),
  tokenBudget: z.number().int().min(32).max(8192),
  overlapTokens: z.number().int().nonnegative(),
  maxPassages: z.number().int().min(1).max(128),
  maxCharacters: z.number().int().min(1).max(200000),
  includeTitle: z.boolean(),
  aggregation: z.literal("passage-max"),
  eligibilityVersion: z.literal(1)
}).strict().refine((value) => value.overlapTokens < value.tokenBudget, "Invalid overlap.");

export type EmbeddingConfiguration = z.infer<typeof embeddingConfiguration>;
export type EmbeddingTask = "query" | "document" | "memory";

export function configurationId(input: EmbeddingConfiguration): string {
  const parsed = embeddingConfiguration.safeParse(input);
  if (!parsed.success) throw new Error("Invalid embedding configuration.");
  const ordered = Object.fromEntries(Object.entries(parsed.data).sort(([a], [b]) => a.localeCompare(b)));
  return createHash("sha256").update(JSON.stringify(ordered)).digest("hex");
}

export function unitVector(value: unknown): value is number[] {
  return Array.isArray(value) && value.length === 768 && value.every((n) => typeof n === "number" && Number.isFinite(n))
    && Math.abs(Math.hypot(...value) - 1) <= 0.01;
}
