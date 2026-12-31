import type { Evidence } from "../embeddings/versioned.js";

export type Fusion = { lexicalWeight: number; semanticWeight: number; rankOffset: number; semanticMinimum: number };
export type BlendedHit = { id: string; score: number; lexical: boolean; evidence: Evidence | null };

export function blendSearch(lexicalIds: string[], semantic: Evidence[], tuning: Fusion): BlendedHit[] {
  if (![tuning.lexicalWeight, tuning.semanticWeight, tuning.rankOffset, tuning.semanticMinimum].every(Number.isFinite)
    || tuning.lexicalWeight <= 0 || tuning.semanticWeight <= 0 || tuning.rankOffset <= 0
    || tuning.semanticMinimum < -1 || tuning.semanticMinimum > 1) throw new Error("Invalid search calibration.");
  const hits = new Map<string, BlendedHit>();
  for (const [rank, id] of [...new Set(lexicalIds)].entries()) {
    hits.set(id, { id, score: tuning.lexicalWeight / (tuning.rankOffset + rank + 1), lexical: true, evidence: null });
  }
  const admitted = new Map<string, Evidence>();
  for (const evidence of semantic) {
    if (!Number.isFinite(evidence.similarity) || evidence.similarity < tuning.semanticMinimum || !evidence.text
      || evidence.end <= evidence.start || !evidence.revision) continue;
    const existing = admitted.get(evidence.pieceId);
    if (!existing || existing.similarity < evidence.similarity) admitted.set(evidence.pieceId, evidence);
  }
  const ranked = [...admitted.values()].sort((a, b) => b.similarity - a.similarity || a.pieceId.localeCompare(b.pieceId));
  for (const [rank, evidence] of ranked.entries()) {
    const existing = hits.get(evidence.pieceId);
    hits.set(evidence.pieceId, {
      id: evidence.pieceId, score: (existing?.score ?? 0) + tuning.semanticWeight / (tuning.rankOffset + rank + 1),
      lexical: existing?.lexical ?? false, evidence
    });
  }
  return [...hits.values()].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

export function retainSearchSelection(selectedId: string | null, visibleIds: string[]): string | null {
  return selectedId !== null && visibleIds.includes(selectedId) ? selectedId : null;
}
