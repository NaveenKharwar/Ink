import assert from "node:assert/strict";
import { test } from "node:test";
import type { Piece } from "@ink/schemas";
import type { TaskEmbeddingProvider } from "../embeddings/task-provider.js";
import type { Evidence, SemanticSource } from "../embeddings/versioned.js";
import { createMemoryEngine, sharedQueries } from "./runtime.js";
import { memorySettings, type MemorySettings } from "./settings.js";
import { testConfiguration } from "../embeddings/versioned.test.js";
import { configurationId } from "../embeddings/configuration.js";

const unit = [1, ...Array(767).fill(0)];
const settings: MemorySettings = {
  configuration: testConfiguration,
  ranking: { semanticMinimum: 0.9, relatedMinimum: 0.9, sideMinimum: 0.95, noticedMinimum: 0.96, copyJaccard: 0.9, lexicalWeight: 1, semanticWeight: 2, rankOffset: 10 },
  requestTimeoutMs: 5000,
  approval: { reviewedAt: "2026-12-31T00:00:00Z", runtimeReportSha256: "a".repeat(64), relevanceReportSha256: "b".repeat(64) }
};
const provider: TaskEmbeddingProvider = {
  configurationId: configurationId(testConfiguration),
  embed: async () => [unit],
  passages: async (text) => (["document", "memory"] as const).map((task) => ({ task, start: 0, end: text.length, vector: unit }))
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
const turn = () => new Promise<void>((resolve) => queueMicrotask(resolve));

test("query inference coalesces within a writer, never across writers, and releases after success", async () => {
  const gate = deferred<number[][]>();
  let calls = 0;
  const query = sharedQueries({ ...provider, embed: async (task) => { assert.equal(task, "query"); calls++; return gate.promise; } });
  const signal = new AbortController().signal;
  const first = query("a", "synthetic", signal);
  const second = query("a", "synthetic", signal);
  const third = query("b", "synthetic", signal);
  await turn();
  assert.equal(calls, 2);
  gate.resolve([unit]);
  assert.deepEqual(await Promise.all([first, second, third]), [unit, unit, unit]);
  await query("a", "synthetic", signal);
  assert.equal(calls, 3);
});

test("one cancelled reader leaves shared inference alive; the final reader cancels it", async () => {
  const gate = deferred<number[][]>();
  let upstream: AbortSignal | undefined;
  const query = sharedQueries({ ...provider, embed: async (_task, _texts, signal) => { upstream = signal; return gate.promise; } });
  const a = new AbortController(), b = new AbortController();
  const first = query("a", "synthetic", a.signal);
  const second = query("a", "synthetic", b.signal);
  const rejected = assert.rejects(first, /cancelled/);
  await turn();
  a.abort();
  await rejected;
  assert.equal(upstream?.aborted, false);
  const lastRejected = assert.rejects(second, /cancelled/);
  b.abort();
  await lastRejected;
  assert.equal(upstream?.aborted, true);
  gate.resolve([unit]);
  await assert.rejects(query("a", "synthetic", a.signal), /cancelled/);
});

test("query capacity is bounded and failures release capacity without leaking provider errors", async () => {
  const gate = deferred<number[][]>();
  let calls = 0;
  const query = sharedQueries({ ...provider, embed: async () => { calls++; return calls === 1 ? gate.promise : [unit]; } }, 1);
  const signal = new AbortController().signal;
  const first = query("a", "private query", signal);
  const failed = assert.rejects(first, { message: "Query embedding unavailable." });
  await assert.rejects(query("b", "other query", signal), /capacity/);
  gate.reject(new Error("private provider payload"));
  await failed;
  assert.deepEqual(await query("a", "private query", signal), unit);
});

function fixture() {
  const now = new Date().toISOString();
  const piece: Piece = {
    id: "piece", title: null, text: "Synthetic exact source\nनदी के किनारे", content: { type: "doc" },
    status: "finished", includeInMemory: true, language: "hi-Latn", style: "poem", isFragment: true, createdAt: now, updatedAt: now
  };
  const source: SemanticSource = { id: piece.id, userId: "writer", revision: "1", title: null, text: piece.text, status: piece.status, includeInMemory: true, changedAt: new Date(Date.now() - 31_000).toISOString() };
  const evidence: Evidence = { pieceId: piece.id, revision: "1", start: 0, end: piece.text.length, text: piece.text, similarity: 0.99 };
  let current = true, inference = 0, failures = 0, publications = 0;
  let loaded: SemanticSource | null = source;
  const index = {
    configurationId: provider.configurationId,
    isCurrent: async () => current,
    search: async () => [evidence],
    load: async () => loaded,
    indexed: async () => false,
    publish: async () => { publications++; return current; },
    failed: async () => { failures++; },
    pending: async () => [source]
  };
  const inferenceProvider: TaskEmbeddingProvider = { ...provider, passages: async (text, title) => { inference++; return provider.passages(text, title); } };
  const pieces = { get: async (userId: string, id: string) => userId === "writer" && id === piece.id ? piece : null };
  const engine = createMemoryEngine(settings, inferenceProvider, index, async () => [], pieces, { latest: async () => piece.id });
  return { engine, piece, evidence, source, index, inferenceProvider, pieces,
    expire: () => { current = false; }, load: (value: SemanticSource | null) => { loaded = value; },
    counts: () => ({ inference, failures, publications }) };
}

test("target search uses exact current passages regardless of metadata and filters stale, opted-out or foreign pieces", async () => {
  const f = fixture(), signal = new AbortController().signal;
  assert.equal((await f.engine.search("writer", "query", signal))[0]?.evidence.text, f.piece.text);
  assert.deepEqual(await f.engine.search("other", "query", signal), []);
  f.evidence.end--;
  assert.deepEqual(await f.engine.search("writer", "query", signal), []);
  f.evidence.end++;
  f.piece.includeInMemory = false;
  assert.deepEqual(await f.engine.search("writer", "query", signal), []);
  f.piece.includeInMemory = true;
  f.expire();
  assert.deepEqual(await f.engine.search("writer", "query", signal), []);
  assert.equal(f.counts().inference, 0);
});

test("target reads do not index; quiet admission fails closed and finished short writing is eligible", async () => {
  const f = fixture();
  await f.engine.related("writer", f.piece.id);
  await f.engine.noticed("writer");
  assert.equal(f.counts().inference, 0);
  assert.equal(await f.engine.related("other", f.piece.id), null);
  for (const changedAt of ["invalid", new Date().toISOString(), new Date(Date.now() + 60_000).toISOString()]) {
    f.load({ ...f.source, changedAt });
    assert.equal(await f.engine.processPiece(f.piece.id), "deferred");
  }
  assert.equal(f.counts().inference, 0);
  f.load({ ...f.source, text: "एक नदी", status: "finished" });
  assert.equal(await f.engine.processPiece(f.piece.id), "embedded");
  assert.equal(f.counts().inference, 1);
  f.load({ ...f.source, text: "एक नदी", status: "draft" });
  assert.equal(await f.engine.processPiece(f.piece.id), "removed");
  assert.equal(f.counts().inference, 1);
  f.load({ ...f.source, includeInMemory: false });
  assert.equal(await f.engine.processPiece(f.piece.id), "removed");
  f.load(null);
  assert.equal(await f.engine.processPiece(f.piece.id), "gone");
  assert.equal(f.counts().inference, 1);
});

test("failed target inference records backoff and stale publication never counts as embedded", async () => {
  const f = fixture();
  const failed = createMemoryEngine(settings, { ...provider, passages: async () => { throw new Error("private text"); } },
    f.index, async () => [], f.pieces, { latest: async () => f.piece.id });
  await assert.rejects(failed.processPiece(f.piece.id), { message: "Memory indexing failed." });
  assert.equal(f.counts().failures, 1);
  f.expire();
  assert.equal(await f.engine.processPiece(f.piece.id), "stale");
  assert.equal(f.counts().publications, 1);
});

test("activation settings require explicit calibration and evidence references", () => {
  assert.equal(memorySettings.safeParse(settings).success, true);
  assert.equal(memorySettings.safeParse({ ...settings, approval: undefined }).success, false);
  assert.equal(memorySettings.safeParse({ ...settings, ranking: { ...settings.ranking, semanticMinimum: -1 } }).success, false);
  assert.equal(memorySettings.safeParse({ ...settings, requestTimeoutMs: 0 }).success, false);
});

test("target surfaces preserve strong short finished evidence, unseen Forgotten ordering and Noticed branches", async () => {
  const f = fixture();
  const old = new Date(Date.now() - 400 * 86_400_000).toISOString();
  const make = (id: string, text: string, language: Piece["language"], similarity: number) => {
    const piece: Piece = { ...f.piece, id, text, language, createdAt: old, updatedAt: old };
    const evidence: Evidence = { ...f.evidence, pieceId: id, text, end: text.length, similarity };
    return { piece, evidence };
  };
  const shown = make("shown", "A stone beneath the bridge", "hi", 0.99);
  const unseen = make("unseen", "A lantern over the harbour", "hi", 0.98);
  let candidates = [shown, unseen];
  let queryCalls = 0;
  const engine = createMemoryEngine(settings, {
    ...provider, embed: async () => { queryCalls++; return [unit]; }, passages: async () => { throw new Error("reads must not index"); }
  }, f.index,
  async (_user, _piece, minimum, forgotten) => (forgotten ? [...candidates].reverse() : candidates)
    .filter((match) => match.evidence.similarity >= minimum)
    .map((match) => ({ current: f.evidence, other: match.evidence })),
  { get: async (userId, id) => userId !== "writer" ? null : id === f.piece.id ? f.piece : candidates.find((match) => match.piece.id === id)?.piece ?? null },
  { latest: async () => f.piece.id });
  assert.deepEqual((await engine.related("writer", f.piece.id))?.forgotten.map((note) => note.id), ["unseen", "shown"]);
  assert.equal((await engine.noticed("writer"))?.kind, "repeats");
  candidates = [shown];
  f.piece.language = "en";
  assert.equal((await engine.noticed("writer"))?.kind, "returns");
  f.piece.language = "hi-Latn";
  assert.equal((await engine.noticed("writer"))?.kind, "returns");
  f.piece.language = "mixed";
  assert.equal((await engine.noticed("writer"))?.kind, "returns");
  shown.evidence.similarity = 0.91;
  const weakSide = await engine.related("writer", f.piece.id);
  assert.deepEqual(weakSide?.forgotten, []);
  assert.deepEqual(weakSide?.loose, []);
  assert.deepEqual(weakSide?.related.map((note) => note.id), ["shown"]);
  assert.equal(queryCalls, 0);
});

test("hybrid spike settings forward to index search and lower fusion floor only to the spike minimum", async () => {
  const f = fixture();
  let seenSpike: unknown = null;
  const spike = { minimum: 0.64, zScore: 3.5, minPieces: 15 };
  const engine = createMemoryEngine(
    { ...settings, ranking: { ...settings.ranking, semanticMinimum: 0.72, spike } },
    provider,
    {
      ...f.index,
      search: async (_user, _vector, _min, _limit, sp) => {
        seenSpike = sp;
        return [{ ...f.evidence, similarity: 0.68 }];
      }
    },
    async () => [],
    { get: async (userId, id) => (userId === "writer" && id === f.piece.id ? f.piece : null) },
    { latest: async () => f.piece.id }
  );
  assert.equal(engine.fusion.semanticMinimum, 0.64);
  const found = await engine.search("writer", "vehicle insurance", new AbortController().signal);
  assert.deepEqual(seenSpike, spike);
  assert.equal(found.length, 1);
  assert.equal(found[0]?.evidence.similarity, 0.68);
});

test("loadEnv defaults MEMORY_MODE to gemma and enforces secret and production quiet window", async () => {
  const { loadEnv } = await import("../env.js");
  const base = { DATABASE_URL: "postgres://postgres:postgres@127.0.0.1:5432/ink", SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_SERVICE_ROLE_KEY: "local-key" };
  assert.equal(loadEnv(base).MEMORY_MODE, "gemma");
  assert.throws(() => loadEnv({ ...base, EMBEDDER_URL: "http://127.0.0.1:8001" }), /Gemma requires private inference authentication/);
  assert.equal(
    loadEnv({ ...base, NODE_ENV: "development", EMBEDDER_URL: "http://127.0.0.1:8001", EMBEDDER_SECRET: "test-secret-01234567", EMBED_QUIET_SECONDS: "1" }).EMBED_QUIET_SECONDS,
    1
  );
  assert.throws(
    () => loadEnv({ ...base, NODE_ENV: "production", EMBEDDER_URL: "http://127.0.0.1:8001", EMBEDDER_SECRET: "test-secret-01234567", EMBED_QUIET_SECONDS: "1" }),
    /30-second quiet window/
  );
});

test("processPiece respects quietSeconds instead of hardcoding 30 seconds", async () => {
  const f = fixture();
  let published = 0;
  const source = {
    id: f.piece.id,
    userId: "writer",
    title: "Recent edit",
    text: "Enough words here to embed cleanly inside the memory engine.",
    status: "finished" as const,
    includeInMemory: true,
    changedAt: new Date(Date.now() - 2_000).toISOString(),
    revision: "rev-1"
  };
  const engine = createMemoryEngine(
    settings,
    { ...provider, passages: async () => [{ task: "memory", text: source.text, start: 0, end: source.text.length, vector: unit }] },
    {
      ...f.index,
      load: async () => source,
      indexed: async () => false,
      publish: async () => { published++; return true; }
    },
    async () => [],
    { get: async () => null },
    { latest: async () => null }
  );

  // Default 30s quiet window defers a 2-second-old edit.
  assert.equal(await engine.processPiece(source.id), "deferred");
  assert.equal(published, 0);

  // Explicit quietSeconds=1 (as used in CI) embeds it immediately once 1s has elapsed.
  assert.equal(await engine.processPiece(source.id, 1), "embedded");
  assert.equal(published, 1);
});
