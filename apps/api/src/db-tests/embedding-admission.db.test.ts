import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PgBoss } from "pg-boss";
import { admitEmbedding, embeddingJobDatabase, withEmbeddingWorker, EMBEDDING_QUEUE } from "../embeddings/admission.js";
import { embedPiece } from "../embeddings/embed-piece.js";
import { fakeEmbeddingProvider } from "../embeddings/fake.js";
import { startEmbeddingQueue, sweepStale } from "../embeddings/queue.js";
import { setTimeout as delay } from "node:timers/promises";
import { pgEmbeddingsRepo } from "../embeddings/repo.js";
import { db, piece, writer } from "./setup.js";

test("embedding admission serializes concurrent sends, deduplicates and recovers capacity", { timeout: 30_000 }, async () => {
  const database = embeddingJobDatabase(db);
  const boss = new PgBoss({ db: database.db });
  boss.on("error", () => {});
  await boss.start();
  await boss.createQueue(EMBEDDING_QUEUE);
  const prefix = randomUUID();
  const ids = Array.from({ length: 12 }, (_, i) => `${prefix}-${i}`);
  const send = (id: string, max: number) => admitEmbedding(db, id, (client) => database.withClient(client, () =>
    boss.sendDebounced(EMBEDDING_QUEUE, { pieceId: id }, {
      db: { executeSql: (text, values) => client.query(text, values as unknown[]) },
      group: { id: EMBEDDING_QUEUE }
    }, 30, id)), max);
  try {
    const before = Number((await db.query(
      "select count(*) from pgboss.job where name = $1 and state in ('created', 'retry', 'active')", [EMBEDDING_QUEUE]
    )).rows[0].count);
    const results = await Promise.all(ids.map((id) => send(id, before + 3)));
    assert.equal(results.filter((r) => r === "queued").length, 3);
    assert.equal(results.filter((r) => r === "full").length, 9);
    const queued = (await db.query(
      "select id, singleton_key from pgboss.job where name = $1 and singleton_key = any($2::text[])", [EMBEDDING_QUEUE, ids]
    )).rows;
    assert.equal(queued.length, 3);
    assert.equal(await send(queued[0].singleton_key, before + 3), "duplicate");
    await boss.cancel(EMBEDDING_QUEUE, queued[0].id);
    const deferred = ids[results.findIndex((r) => r === "full")]!;
    assert.equal(await send(deferred, before + 3), "queued");
    const failedId = `${prefix}-failed`;
    await assert.rejects(admitEmbedding(db, failedId, async () => { throw new Error("synthetic send failure"); }, before + 4), /synthetic send failure/);
    assert.equal(await send(failedId, before + 4), "queued");
  } finally {
    await boss.stop({ graceful: true });
    await db.query("delete from pgboss.job where name = $1 and singleton_key like $2", [EMBEDDING_QUEUE, `${prefix}%`]);
  }
});

test("concurrent background workers execute one at a time and release the gate after failure", { timeout: 30_000 }, async () => {
  let active = 0;
  let peak = 0;
  await Promise.all(Array.from({ length: 4 }, () => withEmbeddingWorker(db, async () => {
    active++;
    peak = Math.max(peak, active);
    try {
      await db.query("select pg_sleep(0.01)");
    } finally {
      active--;
    }
  })));
  assert.equal(peak, 1);
  await assert.rejects(withEmbeddingWorker(db, async () => { throw new Error("synthetic worker failure"); }), /synthetic worker failure/);
  assert.equal(await withEmbeddingWorker(db, async () => "recovered"), "recovered");
});

test("a saved piece deferred at capacity is recovered by the stale sweep", { timeout: 30_000 }, async () => {
  const user = await writer();
  const first = await piece(user, [["Synthetic first piece"]]);
  const deferred = await piece(user, [["Synthetic deferred piece"]]);
  await db.query("update pieces set status = 'finished' where id = any($1::uuid[])", [[first, deferred]]);
  const repo = pgEmbeddingsRepo(db);
  const database = embeddingJobDatabase(db);
  const boss = new PgBoss({ db: database.db });
  boss.on("error", () => {});
  await boss.start();
  await boss.createQueue(EMBEDDING_QUEUE);
  const enqueue = (id: string) => admitEmbedding(db, id, (client) => database.withClient(client, () =>
    boss.sendDebounced(EMBEDDING_QUEUE, { pieceId: id }, {
      db: { executeSql: (text, values) => client.query(text, values as unknown[]) }
    }, 30, id)), 1);
  const processOne = async (expected: string) => {
    const jobs = await boss.fetch<{ pieceId: string }>(EMBEDDING_QUEUE, { batchSize: 1, ignoreStartAfter: true });
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0]!.data.pieceId, expected);
    await withEmbeddingWorker(db, () => embedPiece(repo, fakeEmbeddingProvider(), expected));
    await boss.complete(EMBEDDING_QUEUE, jobs[0]!.id);
  };
  try {
    assert.equal(await enqueue(first), "queued");
    assert.equal(await enqueue(deferred), "full");
    assert.ok(await repo.load(deferred));
    assert.ok((await repo.findStale(50)).includes(deferred));
    await processOne(first);
    await sweepStale(repo, async (id) => { await enqueue(id); });
    await processOne(deferred);
    assert.ok(!(await repo.findStale(50)).includes(deferred));
  } finally {
    await boss.stop({ graceful: true });
    await db.query("delete from pgboss.job where name = $1 and singleton_key = any($2::text[])", [EMBEDDING_QUEUE, [first, deferred]]);
  }
});

test("the durable queue waits through sustained saved edits and embeds the latest revision once", { timeout: 20_000 }, async () => {
  const user = await writer();
  const id = await piece(user, [["Synthetic continuous editing fixture"]]);
  await db.query("update pieces set status = 'finished' where id = $1", [id]);
  const fake = fakeEmbeddingProvider();
  let finish!: () => void;
  const embedded = new Promise<void>((resolve) => { finish = resolve; });
  const provider = { ...fake, embed: async (texts: string[]) => {
    const vectors = await fake.embed(texts);
    finish();
    return vectors;
  } };
  const messages: string[] = [];
  const queue = await startEmbeddingQueue(db, pgEmbeddingsRepo(db), provider, { warn: (message) => messages.push(message) }, 1);
  try {
    await queue.enqueue(id);
    for (let revision = 0; revision < 6; revision++) {
      await delay(300);
      await db.query("update pieces set text = $2, updated_at = clock_timestamp() where id = $1", [id, `Synthetic latest revision ${revision}`]);
      await queue.enqueue(id);
      assert.equal(fake.calls.length, 0);
    }
    await Promise.race([embedded, delay(12000).then(() => { throw new Error("Queue did not finish."); })]);
    await delay(250);
    assert.equal(fake.calls.length, 1);
    assert.ok(fake.calls[0]![0]!.includes("Synthetic latest revision 5"));
    assert.deepEqual(messages, []);
  } finally {
    await queue.stop();
    await db.query("delete from pgboss.job where name = $1 and singleton_key = $2", [EMBEDDING_QUEUE, id]);
  }
});

test("the production thirty-second window stays quiet across more than thirty seconds of saved writing", { timeout: 90_000 }, async () => {
  const user = await writer();
  const id = await piece(user, [["Synthetic production quiet-window fixture"]]);
  await db.query("update pieces set status = 'finished' where id = $1", [id]);
  const fake = fakeEmbeddingProvider();
  let complete!: () => void;
  const embedded = new Promise<void>((resolve) => { complete = resolve; });
  let inferredAt = 0;
  const provider = { ...fake, embed: async (texts: string[]) => {
    inferredAt = Date.now();
    const vectors = await fake.embed(texts);
    complete();
    return vectors;
  } };
  const queue = await startEmbeddingQueue(db, pgEmbeddingsRepo(db), provider, { warn: () => {} });
  let deadline = 0;
  try {
    await queue.enqueue(id);
    for (let revision = 0; revision < 11; revision++) {
      await delay(3000);
      await db.query("update pieces set text = $2, updated_at = clock_timestamp() where id = $1", [id, `Synthetic sustained revision ${revision}`]);
      const saved = await pgEmbeddingsRepo(db).load(id);
      deadline = Date.parse(saved!.sourceUpdatedAt!) + 30_000;
      await queue.enqueue(id);
      assert.equal(fake.calls.length, 0);
    }
    await Promise.race([embedded, delay(40_000).then(() => { throw new Error("Quiet work did not finish."); })]);
    assert.ok(inferredAt >= deadline);
    await delay(250);
    assert.equal(fake.calls.length, 1);
    assert.ok(fake.calls[0]![0]!.includes("Synthetic sustained revision 10"));
  } finally {
    await queue.stop();
    await db.query("delete from pgboss.job where name = $1 and singleton_key = $2", [EMBEDDING_QUEUE, id]);
  }
});

test("queue retry records never contain provider exception prose", { timeout: 20_000 }, async () => {
  const user = await writer();
  const id = await piece(user, [["Synthetic failure-record fixture"]]);
  await db.query("update pieces set status = 'finished' where id = $1", [id]);
  const marker = "SYNTHETIC_PRIVATE_QUEUE_FAILURE_392";
  const warnings: string[] = [];
  const provider = { model: "fake", embed: async (): Promise<number[][]> => { throw new Error(marker); } };
  const queue = await startEmbeddingQueue(db, pgEmbeddingsRepo(db), provider, { warn: (message) => warnings.push(message) }, 0);
  try {
    await queue.enqueue(id);
    let output: unknown;
    const until = Date.now() + 12_000;
    while (Date.now() < until) {
      const row = (await db.query(
        "select output from pgboss.job where name = $1 and singleton_key = $2 and output is not null limit 1",
        [EMBEDDING_QUEUE, id]
      )).rows[0];
      if (row) { output = row.output; break; }
      await delay(100);
    }
    assert.ok(output, "The provider failure must produce a real queue record.");
    assert.ok(JSON.stringify(output).includes("Embedding work failed."));
    assert.ok(!JSON.stringify(output).includes(marker));
    assert.ok(!warnings.join(" ").includes(marker));
  } finally {
    await queue.stop();
    await db.query("delete from pgboss.job where name = $1 and singleton_key = $2", [EMBEDDING_QUEUE, id]);
  }
});
