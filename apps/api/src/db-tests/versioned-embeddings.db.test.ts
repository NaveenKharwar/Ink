import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { pgVersionedEmbeddings, prepareVersionedBatch, type SemanticSource } from "../embeddings/versioned.js";
import { testConfiguration } from "../embeddings/versioned.test.js";
import { preparedMemory } from "../embeddings/versioned-memory.js";
import { db, writer } from "./setup.js";
import { pgRelatedRepo } from "../related/repo.js";
import { pgPiecesRepo } from "../pieces/repo.js";
import { createMemoryEngine } from "../memory/runtime.js";

const unit = [1, ...Array(767).fill(0)];
const repository = pgVersionedEmbeddings(db, testConfiguration);
async function source(userId: string, text = "Synthetic first line\nRelevant exact fixture evidence 👩🏽‍💻") {
  const id = randomUUID();
  await db.query(
    `insert into pieces (id, user_id, content, text, status, memory_changed_at)
     values ($1, $2, '{"type":"doc"}', $3, 'finished', clock_timestamp() - interval '31 seconds')`,
    [id, userId, text]
  );
  return (await repository.pending(100)).find((p) => p.id === id)!;
}
const passages = (s: SemanticSource) => (["document", "memory"] as const).map((task) => ({ task, start: 0, end: s.text.length, vector: unit }));

test("target runtime indexes through guarded storage and reads exact prepared connections without inference", async () => {
  await repository.register();
  const a = await writer(), b = await writer();
  const first = await source(a, "Synthetic tree shelter\nएक पत्ता");
  const second = await source(a, "Synthetic stone bridge\nदूसरा किनारा");
  const foreign = await source(b, "Synthetic foreign fixture");
  let inference = 0;
  const engine = createMemoryEngine({
    configuration: testConfiguration,
    ranking: { semanticMinimum: 0.9, relatedMinimum: 0.9, sideMinimum: 0.95, noticedMinimum: 0.96, copyJaccard: 0.9, lexicalWeight: 1, semanticWeight: 2, rankOffset: 10 },
    requestTimeoutMs: 5000,
    approval: { reviewedAt: "2026-12-31T00:00:00Z", runtimeReportSha256: "a".repeat(64), relevanceReportSha256: "b".repeat(64) }
  }, {
    configurationId: repository.configurationId,
    embed: async () => [unit],
    passages: async (text) => { inference++; return passages({ text } as SemanticSource); }
  }, repository, preparedMemory(db, testConfiguration), pgPiecesRepo(db), pgRelatedRepo(db));
  for (const s of [first, second, foreign]) {
    assert.equal(await engine.processPiece(s.id), "embedded");
    assert.equal(await repository.isCurrent(s.userId, s.id, s.revision), true);
    assert.equal(await repository.indexed(s.id, s.revision), true);
  }
  assert.equal(await engine.processPiece(first.id), "unchanged");
  assert.equal(inference, 3);
  assert.equal((await engine.related(a, first.id))?.loose[0]?.lines.join("\n"), second.text);
  assert.equal(await engine.related(b, first.id), null);
  assert.equal(inference, 3);
  assert.equal((await engine.search(a, "fixture", new AbortController().signal)).length, 2);
  await pgRelatedRepo(db).dismiss(a, first.id, second.id);
  assert.deepEqual((await engine.related(a, first.id))?.loose, []);
  await db.query("update pieces set include_in_memory = false where id = $1", [second.id]);
  assert.equal(await repository.isCurrent(a, second.id, second.revision), false);
  assert.deepEqual((await engine.search(a, "fixture", new AbortController().signal)).map((m) => m.piece.id), [first.id]);
});

test("word-only rollback ignores retained legacy vectors", async () => {
  const a = await writer();
  const first = await source(a, "Synthetic rain courtyard");
  const second = await source(a, "Synthetic ocean window");
  const bge = JSON.stringify([1, ...Array(1023).fill(0)]);
  for (const s of [first, second]) {
    await db.query("insert into piece_embeddings (piece_id, user_id, embedding, text_hash, model) values ($1, $2, $3::extensions.vector, 'fixture', 'synthetic')", [s.id, a, bge]);
  }
  assert.ok((await pgRelatedRepo(db).candidates(a, first.id))?.others.some((row) => row.similarity === 1));
  assert.ok((await pgRelatedRepo(db, false).candidates(a, first.id))?.others.every((row) => row.similarity === null));
});

test("versioned publication isolates writers and configurations and returns exact source evidence", async () => {
  await repository.register();
  const [a, b] = [await writer(), await writer()];
  const first = await source(a);
  const second = await source(b);
  assert.ok(first && second);
  assert.equal(await repository.publish(first, passages(first)), true);
  assert.equal(await repository.publish(second, passages(second)), true);
  assert.deepEqual((await repository.search(a, unit, 0.9)).map((r) => r.pieceId), [first.id]);
  assert.equal((await repository.search(a, unit, 0.9))[0]?.text, first.text);
  const other = pgVersionedEmbeddings(db, { ...testConfiguration, version: 2 });
  await other.register();
  assert.deepEqual(await other.search(a, unit, 0.9), []);
  assert.ok((await other.pending(100)).some((p) => p.id === first.id));
  assert.equal((await db.query("select 1 from piece_embeddings where piece_id = $1", [first.id])).rowCount, 0);
});

test("edits, opt-out and deletion reject stale publications and remove target evidence", async () => {
  await repository.register();
  const a = await writer();
  const s = await source(a);
  assert.equal(await repository.publish(s, passages(s)), true);
  await db.query("update pieces set text = 'Synthetic changed fixture' where id = $1", [s.id]);
  assert.deepEqual(await repository.search(a, unit, 0.9), []);
  assert.equal(await repository.publish(s, passages(s)), false);
  const out = await source(a);
  await db.query("update pieces set include_in_memory = false where id = $1", [out.id]);
  assert.equal(await repository.publish(out, passages(out)), false);
  const deleted = await source(a);
  assert.equal(await repository.publish(deleted, passages(deleted)), true);
  await db.query("delete from pieces where id = $1", [deleted.id]);
  assert.equal((await db.query("select 1 from piece_semantic_passages where piece_id = $1", [deleted.id])).rowCount, 0);
});

test("publication validates all passages before replacing a ready revision", async () => {
  await repository.register();
  const a = await writer();
  const s = await source(a);
  assert.equal(await repository.publish(s, passages(s)), true);
  const invalid = passages(s);
  invalid[1]!.vector = Array(768).fill(0);
  await assert.rejects(repository.publish(s, invalid));
  await assert.rejects(repository.publish(s, [
    ...Array.from({ length: testConfiguration.maxPassages + 1 }, () => passages(s)[0]!),
    passages(s)[1]!
  ]));
  assert.equal((await repository.search(a, unit, 0.9)).length, 1);
  assert.ok(!(await repository.pending(100)).some((p) => p.id === s.id));
  assert.equal(await repository.publish({ ...s, userId: await writer() }, passages(s)), false);
});

test("bounded backfill resumes after interruption without touching writing timestamps", async () => {
  await repository.register();
  const a = await writer();
  const first = await source(a);
  const second = await source(a);
  const before = (await db.query("select id, updated_at::text from pieces where user_id = $1 order by id", [a])).rows;
  const ownBatch = {
    ...repository,
    pending: async (limit = 20) => (await repository.pending(100)).filter((s) => s.userId === a).slice(0, limit)
  };
  const abort = new AbortController();
  const provider = {
    configurationId: repository.configurationId,
    embed: async () => [unit],
    passages: async (text: string) => {
      abort.abort();
      return passages({ text } as SemanticSource);
    }
  };
  const interrupted = await prepareVersionedBatch(ownBatch, provider, 1, abort.signal);
  assert.equal(interrupted.published, 0);
  const resumed = await prepareVersionedBatch(ownBatch, {
    ...provider, passages: async (text: string) => passages({ text } as SemanticSource)
  }, 1);
  assert.equal(resumed.published, 1);
  const pending = await repository.pending(100);
  assert.equal(pending.filter((p) => p.id === first.id || p.id === second.id).length, 1);
  assert.deepEqual((await db.query("select id, updated_at::text from pieces where user_id = $1 order by id", [a])).rows, before);
});

test("failed preparation backs off without storing private exception text", async () => {
  await repository.register();
  const a = await writer();
  const s = await source(a);
  const marker = "SYNTHETIC_PRIVATE_FAILURE_386";
  const scoped = { ...repository, pending: async () => [s] };
  const result = await prepareVersionedBatch(scoped, {
    configurationId: repository.configurationId,
    embed: async () => [unit],
    passages: async () => { throw new Error(marker); }
  }, 1);
  assert.equal(result.failed, 1);
  assert.ok(!(await repository.pending(100)).some((p) => p.id === s.id));
  const row = (await db.query("select * from piece_semantic_indexes where piece_id = $1", [s.id])).rows[0];
  assert.equal(row.retry_count, 1);
  assert.ok(!JSON.stringify(row).includes(marker));
  await db.query("update pieces set text = text || ' revision' where id = $1", [s.id]);
  assert.equal((await db.query("select 1 from piece_semantic_indexes where piece_id = $1", [s.id])).rowCount, 0);
});

test("prepared memory is script-neutral in both directions and reads do not consume Forgotten rest", async () => {
  await repository.register();
  const user = await writer();
  const hindi = await source(user, "सिंथेटिक परीक्षण की पंक्ति");
  const roman = await source(user, "Synthetic parikshan ki pankti");
  const foreign = await source(await writer(), "Synthetic other writer");
  for (const s of [hindi, roman, foreign]) assert.equal(await repository.publish(s, passages(s)), true);
  const memory = preparedMemory(db, testConfiguration);
  assert.deepEqual((await memory(user, hindi.id, 0.9)).map((p) => p.other.pieceId), [roman.id]);
  assert.deepEqual((await memory(user, roman.id, 0.9)).map((p) => p.other.pieceId), [hindi.id]);
  await db.query("update pieces set created_at = now() - interval '200 days', updated_at = now() - interval '190 days' where id = $1", [roman.id]);
  assert.equal((await memory(user, hindi.id, 0.9, true)).length, 1);
  assert.equal((await memory(user, hindi.id, 0.9, true)).length, 1);
  assert.equal((await db.query("select 1 from forgotten_shown where piece_id = $1", [roman.id])).rowCount, 0);
  await db.query("insert into forgotten_shown (user_id, piece_id, shown_for) values ($1, $2, $3)", [user, roman.id, foreign.id]);
  assert.equal((await memory(user, hindi.id, 0.9, true)).length, 0);
  await db.query("insert into related_dismissals (user_id, piece_id, other_id) values ($1, $2, $3)", [user, hindi.id, roman.id]);
  assert.equal((await memory(user, hindi.id, 0.9)).length, 0);
  await db.query("delete from related_dismissals where user_id = $1", [user]);
  await db.query("update pieces set include_in_memory = false where id = $1", [roman.id]);
  assert.equal((await memory(user, hindi.id, 0.9)).length, 0);
});

test("semantic evidence selects a relevant late passage instead of opening lines", async () => {
  await repository.register();
  const user = await writer();
  const prefix = "Synthetic unrelated opening fixture.\n".repeat(100);
  const text = prefix + "Exact late evidence cafe\u0301 👩🏽‍💻";
  const s = await source(user, text);
  const orthogonal = [0, 1, ...Array(766).fill(0)];
  assert.equal(await repository.publish(s, [
    { task: "document", start: 0, end: prefix.length, vector: orthogonal },
    { task: "document", start: prefix.length, end: text.length, vector: unit },
    { task: "memory", start: prefix.length, end: text.length, vector: unit }
  ]), true);
  const found = await repository.search(user, unit, 0.9);
  assert.equal(found[0]?.text, "Exact late evidence cafe\u0301 👩🏽‍💻");
  assert.equal(found[0]?.start, prefix.length);
});

test("Forgotten prioritizes unshown eligible writing before limiting prepared candidates", async () => {
  await repository.register();
  const user = await writer();
  const current = await source(user, "Synthetic current source");
  const shown = await source(user, "Synthetic shown old source");
  const unseen = await source(user, "Synthetic unshown old source");
  await repository.publish(current, passages(current));
  await repository.publish(shown, passages(shown));
  const slightlyDifferent = [0.98, Math.sqrt(1 - 0.98 ** 2), ...Array(766).fill(0)];
  await repository.publish(unseen, passages(unseen).map((passage) => ({ ...passage, vector: slightlyDifferent })));
  await db.query("update pieces set created_at = now() - interval '200 days', updated_at = now() - interval '190 days' where id = any($1::uuid[])", [[shown.id, unseen.id]]);
  await pgRelatedRepo(db).markShown(user, current.id, [shown.id]);
  const memory = preparedMemory(db, testConfiguration);
  assert.equal((await memory(user, current.id, 0.9, false, 1))[0]?.other.pieceId, shown.id);
  assert.equal((await memory(user, current.id, 0.9, true, 1))[0]?.other.pieceId, unseen.id);
});

test("hybrid z-score spike admits a standout piece only on writer-scoped archives meeting minPieces", async () => {
  await repository.register();
  const user = await writer();
  const other = await writer();
  const queryVec = [1, ...Array(767).fill(0)];
  const standoutVec = [0.68, Math.sqrt(1 - 0.68 ** 2), ...Array(766).fill(0)];
  const baselineVec = [0.2, Math.sqrt(1 - 0.2 ** 2), ...Array(766).fill(0)];
  const spike = { minimum: 0.64, zScore: 2.5, minPieces: 10 };

  const standout = await source(user, "Standout short-query piece");
  await repository.publish(standout, passages(standout).map((p) => ({ ...p, vector: standoutVec })));
  for (let i = 0; i < 4; i++) {
    const bg = await source(user, `Writer background piece ${i}`);
    await repository.publish(bg, passages(bg).map((p) => ({ ...p, vector: baselineVec })));
  }
  // Foreign writer's pieces must never inflate this writer's piece count or stats.
  for (let i = 0; i < 12; i++) {
    const foreign = await source(other, `Other writer piece ${i}`);
    await repository.publish(foreign, passages(foreign).map((p) => ({ ...p, vector: baselineVec })));
  }
  assert.deepEqual(await repository.search(user, queryVec, 0.72, 20, spike), []);

  // Once the writer's own archive reaches minPieces, the standout piece spikes above z >= 2.5.
  for (let i = 4; i < 10; i++) {
    const bg = await source(user, `Writer background piece ${i}`);
    await repository.publish(bg, passages(bg).map((p) => ({ ...p, vector: baselineVec })));
  }
  const found = await repository.search(user, queryVec, 0.72, 20, spike);
  assert.deepEqual(found.map((e) => e.pieceId), [standout.id]);
});
