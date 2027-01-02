import {
  fromBase64,
  listPiecesQuery,
  restorePieceVersionInput,
  searchQuery,
  syncPieceInput,
  toBase64,
  updatePieceInput,
  type LibraryResponse,
  type ListPiecesResponse,
  type PieceVersionsResponse,
  type SearchResponse,
  type SyncPieceOutput
} from "@ink/schemas";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { describeMatch, excerpt, isLoose, markLine, openingLines, searchWords } from "./fold.js";
import { InvalidStoredDocumentError, InvalidUpdateError, StudyLimitError } from "./merge.js";
import { describeNear, markNearLine, NEAR_POOL, nearest } from "./typo.js";
import type { EmbeddingQueue } from "../embeddings/queue.js";
import { MIN_CLOSE_SIMILARITY, type Meaning } from "../search/meaning.js";
import type { PiecesRepo } from "./repo.js";
import { tooMany, type RateLimits } from "../rate-limit.js";
import type { MemoryEngine } from "../memory/runtime.js";
import { blendSearch } from "../search/blend.js";
import { exactPassage } from "../embeddings/passages.js";
import { memoryEligible } from "../embeddings/eligibility.js";

const idParams = z.object({ id: z.string().uuid() });
const versionParams = z.object({ id: z.string().uuid(), versionId: z.string().uuid() });
const uuid = z.string().uuid();
const PG_TIMESTAMP = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?([+-]\d{2}(:?\d{2})?|Z)?$/;

type Cursor = { updatedAt: string; id: string };

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify([cursor.updatedAt, cursor.id])).toString("base64url");
}

export function decodeCursor(value: string): Cursor | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (!Array.isArray(parsed) || parsed.length !== 2) return null;
    const [updatedAt, id] = parsed;
    if (typeof updatedAt !== "string" || !PG_TIMESTAMP.test(updatedAt) || !uuid.safeParse(id).success) return null;
    return { updatedAt, id };
  } catch {
    return null;
  }
}

function invalid(reply: FastifyReply, error: z.ZodError) {
  return reply.code(400).send({
    error: "invalid_request",
    issues: error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }))
  });
}

const SEARCH_LIMIT = 20;
const CLOSE_LIMIT = 5;

const notFound = (reply: FastifyReply) => reply.code(404).send({ error: "not_found", message: "This piece doesn't exist." });

export function registerPieceRoutes(app: FastifyInstance, repo: PiecesRepo, embeddings: EmbeddingQueue, limits: RateLimits, meaning?: Meaning, memory?: MemoryEngine) {

  // Writing goes through here: the piece is created by its first sync, and two devices'
  // edits merge (Yjs), so neither overwrites the other.
  app.post("/api/pieces/:id/sync", { bodyLimit: 2_000_064 }, async (request, reply) => {
    const params = idParams.safeParse(request.params);
    if (!params.success) return notFound(reply);
    const body = syncPieceInput.safeParse(request.body);
    if (!body.success) return invalid(reply, body.error);

    let update: Uint8Array | null;
    let stateVector: Uint8Array;
    try {
      update = body.data.update ? fromBase64(body.data.update) : null;
      stateVector = fromBase64(body.data.stateVector);
    } catch {
      return reply.code(400).send({ error: "invalid_request", message: "The update is not valid." });
    }

    let outcome;
    try {
      outcome = await repo.sync(request.userId, params.data.id, {
        update,
        stateVector
      });
    } catch (err) {
      if (err instanceof InvalidUpdateError) {
        return reply.code(400).send({ error: "invalid_request", message: "The update is not valid." });
      }
      if (err instanceof StudyLimitError) {
        return reply.code(413).send({ error: "study_limit", message: "This piece exceeds the Study Space sync limit." });
      }
      if (err instanceof InvalidStoredDocumentError) {
        request.log.error({ pieceId: params.data.id }, "Stored piece could not be read");
        return reply.code(409).send({ error: "stored_document_unreadable", message: "This piece could not be opened. The stored copy is unchanged." });
      }
      throw err;
    }
    if (!outcome) return notFound(reply);
    if (body.data.update) void embeddings.enqueue(params.data.id);
    const response: SyncPieceOutput = { update: toBase64(outcome.update), stateVector: toBase64(outcome.stateVector), piece: outcome.piece };
    return response;
  });

  app.get("/api/pieces", async (request, reply) => {
    const query = listPiecesQuery.safeParse(request.query);
    if (!query.success) return invalid(reply, query.error);

    let after: Cursor | undefined;
    if (query.data.cursor) {
      const decoded = decodeCursor(query.data.cursor);
      if (!decoded) return reply.code(400).send({ error: "invalid_request", message: "The cursor is not valid." });
      after = decoded;
    }

    const page = await repo.list(request.userId, { limit: query.data.limit, after });
    const response: ListPiecesResponse = { items: page.items, nextCursor: page.next ? encodeCursor(page.next) : null };
    return response;
  });

  // The whole library in one light list: what the menu's seasons and All writing need.
  app.get("/api/library", async (request) => {
    const rows = await repo.library(request.userId);
    const response: LibraryResponse = {
      items: rows.map(({ id, title, text, status, language, style, isFragment, includeInMemory, createdAt, updatedAt }) => ({
        id, title, status, lines: openingLines(text), language, style, isFragment, includeInMemory, createdAt, updatedAt
      }))
    };
    return response;
  });

  // Search over the writer's own pieces only: the words first, then pieces close in meaning.
  app.get("/api/search", async (request, reply) => {
    const query = searchQuery.safeParse(request.query);
    if (!query.success) return invalid(reply, query.error);
    if (!(await limits.allow(request.userId, "searches"))) return tooMany(reply);
    const words = searchWords(query.data.q);
    let rows = words.even.length ? await repo.search(request.userId, words, SEARCH_LIMIT) : [];
    // Nothing holds the words as typed: look again allowing a typo ("moonlihgt" finds "moonlight").
    const typed = rows.length === 0 && words.even.length > 0;
    if (typed) rows = await nearest(await repo.nearPool(request.userId, NEAR_POOL), words, SEARCH_LIMIT);
    const wordResults: SearchResponse["items"] = rows.map(({ id, title, text, language, style, status, isFragment, createdAt, updatedAt }) => {
      const markedTitle = title ? (typed ? markNearLine(title, words) : markLine(title, words, isLoose(language))) : null;
      return {
        id, language, style, status, isFragment, createdAt, updatedAt,
        titleMatch: markedTitle?.marks.length ? excerpt(markedTitle) : null,
        ...(typed ? describeNear(text, words) : describeMatch(text, query.data.q, isLoose(language)))
      };
    });

    // Without an embedder, or when it can't be reached, the writer just gets the words. The words
    // are quick and meaning is not (it waits for the embedder), so the dialog can ask for each alone:
    // `part=words` skips meaning, `part=close` leaves the words out of the answer (they are still
    // looked up, to keep them out of the close pieces).
    let close: SearchResponse["close"] = [];
    let blended: SearchResponse["blended"];
    if (memory && query.data.part !== "words") {
      const gone = new AbortController();
      reply.raw.once("close", () => { if (!reply.raw.writableEnded) gone.abort(); });
      try {
        const matches = await memory.search(request.userId, query.data.q, gone.signal);
        const semantic = new Map<string, SearchResponse["items"][number]>();
        const evidence = [];
        for (const match of matches) {
          const own = await repo.get(request.userId, match.piece.id);
          if (!own || !memoryEligible(own) || own.updatedAt !== match.piece.updatedAt || exactPassage(own.text, match.evidence) !== match.evidence.text) continue;
          const { id, language, style, status, isFragment, createdAt, updatedAt } = own;
          evidence.push(match.evidence);
          semantic.set(id, {
            id, language, style, status, isFragment, createdAt, updatedAt, firstLine: { text: match.evidence.text, marks: [] }, match: null,
            titleMatch: wordResults.find((row) => row.id === id)?.titleMatch ?? null,
            evidence: { start: match.evidence.start, end: match.evidence.end, revision: match.evidence.revision }
          });
        }
        const lexical = new Map(wordResults.map((row) => [row.id, row]));
        const ranking = blendSearch(wordResults.map((row) => row.id), evidence, memory.fusion);
        blended = ranking.flatMap((hit) => {
          const row = semantic.get(hit.id) ?? lexical.get(hit.id);
          return row ? [row] : [];
        });
        close = blended.filter((row) => !lexical.has(row.id));
      } catch {
        request.log.warn("Search by meaning is unavailable; answering with words only.");
        blended = wordResults;
      }
    } else if (meaning && words.even.length && query.data.part !== "words") {
      try {
        // A search the writer has moved on from (the dialog drops it) stops waiting for the embedder.
        const gone = new AbortController();
        request.raw.once("close", () => { if (!reply.raw.writableEnded) gone.abort(); });
        const [vector] = await meaning.embedder.embed([query.data.q], gone.signal, request.id);
        const found = vector ? await meaning.repo.closeTo(request.userId, vector, rows.map((r) => r.id), MIN_CLOSE_SIMILARITY, CLOSE_LIMIT) : [];
        close = found.map(({ id, text, language, style, isFragment, createdAt, updatedAt }) => ({
          id, language, style, isFragment, createdAt, updatedAt, firstLine: { text: openingLines(text)[0] ?? "", marks: [] }, match: null, titleMatch: null
        }));
      } catch (err) {
        request.log.warn({ err }, "Search by meaning is unavailable; answering with words only.");
      }
    }

    const response: SearchResponse = {
      items: query.data.part === "close" ? [] : wordResults,
      close,
      ...(blended ? { blended } : {})
    };
    return reply.header("Cache-Control", "no-store").send(response);
  });

  app.get("/api/pieces/:id", async (request, reply) => {
    const params = idParams.safeParse(request.params);
    if (!params.success) return notFound(reply);
    const piece = await repo.get(request.userId, params.data.id);
    return piece ?? notFound(reply);
  });

  app.patch("/api/pieces/:id", async (request, reply) => {
    const params = idParams.safeParse(request.params);
    if (!params.success) return notFound(reply);
    const body = updatePieceInput.safeParse(request.body);
    if (!body.success) return invalid(reply, body.error);

    const updated = await repo.update(request.userId, params.data.id, body.data);
    if (!updated) return notFound(reply);
    void embeddings.enqueue(params.data.id);
    return updated;
  });

  // Gone for good: no trash, no undo.
  app.delete("/api/pieces/:id", async (request, reply) => {
    const params = idParams.safeParse(request.params);
    if (!params.success) return notFound(reply);
    if (!(await repo.remove(request.userId, params.data.id))) return notFound(reply);
    return reply.code(204).send();
  });

  app.get("/api/pieces/:id/versions", async (request, reply) => {
    const params = idParams.safeParse(request.params);
    if (!params.success) return notFound(reply);
    const items = await repo.listVersions(request.userId, params.data.id);
    if (!items) return notFound(reply);
    const response: PieceVersionsResponse = { items };
    return response;
  });

  app.post("/api/pieces/:id/versions", async (request, reply) => {
    const params = idParams.safeParse(request.params);
    if (!params.success) return notFound(reply);
    const ok = await repo.snapshotVersion(request.userId, params.data.id);
    if (!ok) return notFound(reply);
    return reply.code(204).send();
  });

  app.post("/api/pieces/:id/versions/:versionId/restore", async (request, reply) => {
    const params = versionParams.safeParse(request.params);
    if (!params.success) return notFound(reply);
    const body = restorePieceVersionInput.safeParse(request.body ?? {});
    if (!body.success) return invalid(reply, body.error);

    let stateVector: Uint8Array = new Uint8Array([0]);
    if (body.data.stateVector) {
      try {
        stateVector = fromBase64(body.data.stateVector);
      } catch {
        return reply.code(400).send({ error: "invalid_request", message: "The state vector is not valid." });
      }
    }

    let outcome;
    try {
      outcome = await repo.restoreVersion(request.userId, params.data.id, params.data.versionId, stateVector);
    } catch (err) {
      if (err instanceof InvalidUpdateError) {
        return reply.code(400).send({ error: "invalid_request", message: "The state vector is not valid." });
      }
      if (err instanceof StudyLimitError) {
        return reply.code(413).send({ error: "study_limit", message: "This piece exceeds the Study Space sync limit." });
      }
      if (err instanceof InvalidStoredDocumentError) {
        request.log.error({ pieceId: params.data.id }, "Stored piece could not be read");
        return reply.code(409).send({ error: "stored_document_unreadable", message: "This piece could not be opened. The stored copy is unchanged." });
      }
      throw err;
    }
    if (!outcome) return notFound(reply);
    void embeddings.enqueue(params.data.id);
    const response: SyncPieceOutput = { update: toBase64(outcome.update), stateVector: toBase64(outcome.stateVector), piece: outcome.piece };
    return response;
  });
}
