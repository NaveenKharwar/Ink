import { textHash } from "./hash.js";
import type { EmbeddingProvider } from "./provider.js";
import type { EmbeddingsRepo } from "./repo.js";
import { memoryEligible } from "./eligibility.js";

export type EmbedOutcome = "embedded" | "unchanged" | "removed" | "gone" | "stale" | "deferred";

/**
 * Brings one piece's vector up to date. Pieces kept out of memory, or with no text, have no vector.
 * Throws when the provider can't be reached, so the queue retries. `force` makes the vector again
 * even when the text has not changed (after the way vectors are made changes).
 */
export async function embedPiece(repo: EmbeddingsRepo, provider: EmbeddingProvider, pieceId: string, { force = false, quietSeconds = 0, now = Date.now() } = {}): Promise<EmbedOutcome> {
  const piece = await repo.load(pieceId);
  if (!piece) return "gone";
  const text = [piece.title, piece.text].filter(Boolean).join("\n\n").trim();
  if (!memoryEligible(piece)) {
    await repo.remove(pieceId, piece.sourceRevision);
    return "removed";
  }
  const changed = Date.parse(piece.sourceUpdatedAt ?? "");
  if (quietSeconds > 0 && (!Number.isFinite(changed) || now - changed < quietSeconds * 1000)) return "deferred";
  const hash = textHash(text);
  if (piece.storedHash === hash && piece.storedModel === provider.model && !force) {
    await repo.touch(pieceId, piece.sourceUpdatedAt); // checked against this source version
    return "unchanged";
  }
  const [vector] = await provider.embed([text]);
  if (!vector) throw new Error("Embedder returned no vector.");
  const saved = await repo.save(pieceId, piece.userId, provider.model, vector, hash, piece.sourceUpdatedAt, piece.sourceRevision);
  return saved ? "embedded" : "stale";
}
