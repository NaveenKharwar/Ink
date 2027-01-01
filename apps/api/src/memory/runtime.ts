import type { Noticed, Piece, RelatedNote, RelatedResponse } from "@ink/schemas";
import { memoryEligible } from "../embeddings/eligibility.js";
import type { EmbedOutcome } from "../embeddings/embed-piece.js";
import { exactPassage } from "../embeddings/passages.js";
import type { TaskEmbeddingProvider } from "../embeddings/task-provider.js";
import type { pgVersionedEmbeddings, Evidence } from "../embeddings/versioned.js";
import type { preparedMemory, PreparedConnection } from "../embeddings/versioned-memory.js";
import type { PiecesRepo } from "../pieces/repo.js";
import type { RelatedRepo } from "../related/repo.js";
import { FORGOTTEN_AFTER_DAYS, LOOSE_MAX_CHARS } from "../related/rank.js";
import type { Fusion } from "../search/blend.js";
import type { MemorySettings } from "./settings.js";

export type SemanticMatch = { piece: Piece; evidence: Evidence };
export interface MemoryEngine {
  fusion: Fusion;
  search(userId: string, query: string, signal: AbortSignal): Promise<SemanticMatch[]>;
  related(userId: string, pieceId: string): Promise<RelatedResponse | null>;
  noticed(userId: string): Promise<Noticed | null>;
  processPiece(pieceId: string, quietSeconds?: number): Promise<EmbedOutcome>;
  findStale(limit: number): Promise<string[]>;
}

export function sharedQueries(provider: TaskEmbeddingProvider, maximum = 128) {
  type Entry = { controller: AbortController; promise: Promise<number[][]>; readers: number };
  const pending = new Map<string, Entry>();
  return async (userId: string, query: string, signal: AbortSignal): Promise<number[]> => {
    if (signal.aborted) throw new Error("Search cancelled.");
    const key = JSON.stringify([userId, provider.configurationId, query]);
    let entry = pending.get(key);
    if (!entry) {
      if (pending.size >= maximum) throw new Error("Search capacity reached.");
      const controller = new AbortController();
      entry = { controller, readers: 0, promise: Promise.resolve().then(() => provider.embed("query", [query], controller.signal)) };
      const created = entry;
      pending.set(key, created);
      void created.promise.finally(() => { if (pending.get(key) === created) pending.delete(key); }).catch(() => {});
    }
    const current = entry;
    current.readers++;
    return new Promise<number[]>((resolve, reject) => {
      let done = false;
      const finish = (error?: Error, vector?: number[]) => {
        if (done) return;
        done = true;
        signal.removeEventListener("abort", abort);
        current.readers--;
        if (!current.readers) {
          current.controller.abort();
          if (pending.get(key) === current) pending.delete(key);
        }
        if (error || !vector) reject(error ?? new Error("Query embedding unavailable."));
        else resolve(vector);
      };
      const abort = () => finish(new Error("Search cancelled."));
      signal.addEventListener("abort", abort, { once: true });
      current.promise.then((vectors) => finish(undefined, vectors[0]), () => finish(new Error("Query embedding unavailable.")));
    });
  };
}

function words(text: string): Set<string> {
  return new Set([...new Intl.Segmenter("und", { granularity: "word" }).segment(text.normalize("NFC").toLowerCase())]
    .filter((part) => part.isWordLike).map((part) => part.segment));
}

function nearCopy(a: string, b: string, threshold: number): boolean {
  const left = words(a), right = words(b);
  const intersection = [...left].filter((word) => right.has(word)).length;
  const union = new Set([...left, ...right]).size;
  return union === 0 || intersection / union >= threshold;
}

export function createMemoryEngine(
  settings: MemorySettings,
  provider: TaskEmbeddingProvider,
  index: Pick<ReturnType<typeof pgVersionedEmbeddings>, "configurationId" | "isCurrent" | "search" | "load" | "indexed" | "publish" | "failed" | "pending">,
  pairs: ReturnType<typeof preparedMemory>,
  pieces: Pick<PiecesRepo, "get">,
  related: Pick<RelatedRepo, "latest">
): MemoryEngine {
  if (provider.configurationId !== index.configurationId) throw new Error("Memory configuration mismatch.");
  const ranking = Object.freeze({ ...settings.ranking });
  const queryVector = sharedQueries(provider);
  const fresh = async (userId: string, evidence: Evidence): Promise<SemanticMatch | null> => {
    const piece = await pieces.get(userId, evidence.pieceId);
    if (!piece || !piece.includeInMemory || !memoryEligible(piece) || exactPassage(piece.text, evidence) !== evidence.text
      || !(await index.isCurrent(userId, piece.id, evidence.revision))) return null;
    return { piece, evidence };
  };
  const connections = async (userId: string, pieceId: string, minimum: number) => {
    const current = await pieces.get(userId, pieceId);
    if (!current || !memoryEligible(current)) return { current, matches: [] as Array<{ piece: Piece; evidence: Evidence; pair: PreparedConnection }> };
    const matches: Array<{ piece: Piece; evidence: Evidence; pair: PreparedConnection }> = [];
    for (const pair of await pairs(userId, pieceId, minimum, false, 100)) {
      if (exactPassage(current.text, pair.current) !== pair.current.text || !(await index.isCurrent(userId, pieceId, pair.current.revision))) break;
      const match = await fresh(userId, pair.other);
      if (!match || nearCopy(current.text, match.piece.text, ranking.copyJaccard)
        || matches.some((existing) => nearCopy(existing.piece.text, match.piece.text, ranking.copyJaccard))) continue;
      matches.push({ ...match, pair });
    }
    return { current, matches };
  };
  const toNote = ({ piece, evidence }: SemanticMatch): RelatedNote => ({
    id: piece.id, title: piece.title, language: piece.language, style: piece.style,
    createdAt: piece.createdAt, updatedAt: piece.updatedAt, lines: evidence.text.split("\n")
  });
  const semanticFloor = ranking.spike ? Math.min(ranking.semanticMinimum, ranking.spike.minimum) : ranking.semanticMinimum;
  return {
    fusion: { lexicalWeight: ranking.lexicalWeight, semanticWeight: ranking.semanticWeight, rankOffset: ranking.rankOffset, semanticMinimum: semanticFloor },
    async search(userId, query, signal) {
      const vector = await queryVector(userId, query, signal);
      if (signal.aborted) return [];
      const found: SemanticMatch[] = [];
      for (const evidence of await index.search(userId, vector, ranking.semanticMinimum, 20, ranking.spike)) {
        if (signal.aborted) return [];
        const match = await fresh(userId, evidence);
        if (match) found.push(match);
      }
      return found;
    },
    async related(userId, pieceId) {
      const { current, matches } = await connections(userId, pieceId, Math.min(ranking.relatedMinimum, ranking.sideMinimum));
      if (!current) return null;
      const response: RelatedResponse = { related: [], forgotten: [], loose: [], looked: memoryEligible(current), keptOut: !current.includeInMemory, usingWords: false };
      if (!response.looked) return response;
      const old = new Map((await pairs(userId, pieceId, ranking.sideMinimum, true, 100)).map((pair, position) => [pair.other.pieceId, position]));
      const taken = new Set<string>();
      const cutoff = Date.now() - FORGOTTEN_AFTER_DAYS * 86_400_000;
      for (const match of [...matches].sort((a, b) => (old.get(a.piece.id) ?? Infinity) - (old.get(b.piece.id) ?? Infinity))) {
        if (old.has(match.piece.id) && match.evidence.similarity >= ranking.sideMinimum && Date.parse(match.piece.createdAt) < cutoff && Date.parse(match.piece.updatedAt) < cutoff && response.forgotten.length < 2) {
          response.forgotten.push(toNote(match)); taken.add(match.piece.id);
        }
      }
      for (const match of matches) {
        if (taken.has(match.piece.id)) continue;
        if (match.piece.text.trim().length <= LOOSE_MAX_CHARS && match.evidence.similarity >= ranking.sideMinimum && response.loose.length < 2) {
          response.loose.push(toNote(match)); taken.add(match.piece.id);
        }
      }
      response.related = matches.filter((match) => !taken.has(match.piece.id) && match.evidence.similarity >= ranking.relatedMinimum).slice(0, 5).map(toNote);
      return response;
    },
    async noticed(userId) {
      const latest = await related.latest(userId);
      if (!latest) return null;
      const { current, matches } = await connections(userId, latest, ranking.noticedMinimum);
      if (!current || Date.parse(current.updatedAt) < Date.now() - 30 * 86_400_000) return null;
      if (matches.length >= 2) {
        const close = matches.slice(0, 2).sort((a, b) => a.piece.createdAt.localeCompare(b.piece.createdAt));
        return { kind: "repeats", note: toNote(close[0]!), dates: [current.createdAt, ...close.map((match) => match.piece.createdAt)].sort() };
      }
      if (current.language && current.language !== "mixed") {
        const cross = matches.find((item) => item.piece.language !== null && item.piece.language !== "mixed" && item.piece.language !== current.language);
        if (cross) return { kind: "crosses", note: toNote(cross), other: { language: current.language, createdAt: current.createdAt } };
      }
      const old = new Set((await pairs(userId, latest, ranking.noticedMinimum, true, 100)).map((pair) => pair.other.pieceId));
      const match = matches.find((item) => old.has(item.piece.id));
      return match ? { kind: "returns", note: toNote(match) } : null;
    },
    async processPiece(pieceId, quietSeconds = 30) {
      const source = await index.load(pieceId);
      if (!source) return "gone";
      if (!source.includeInMemory) return "removed";
      const changedAt = Date.parse(source.changedAt);
      if (quietSeconds > 0 && (!Number.isFinite(changedAt) || Date.now() - changedAt < quietSeconds * 1000)) return "deferred";
      if (await index.indexed(source.id, source.revision)) return "unchanged";
      try {
        const passages = memoryEligible(source) ? await provider.passages(source.text, source.title) : [];
        return await index.publish(source, passages, quietSeconds) ? (passages.length ? "embedded" : "removed") : "stale";
      } catch {
        await index.failed(source);
        throw new Error("Memory indexing failed.");
      }
    },
    async findStale(limit) { return (await index.pending(limit)).map((source) => source.id); }
  };
}
