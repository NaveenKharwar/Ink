import assert from "node:assert/strict";
import { test } from "node:test";
import { embedPiece } from "../embeddings/embed-piece.js";
import { fakeEmbeddingProvider } from "../embeddings/fake.js";
import { rebuildEmbeddings } from "../embeddings/rebuild.js";
import { pgEmbeddingsRepo } from "../embeddings/repo.js";
import { pgPiecesRepo } from "../pieces/repo.js";
import { db, piece as draftPiece, writer } from "./setup.js";

async function piece(userId: string, stanzas: string[][]) {
  const id = await draftPiece(userId, stanzas);
  await pgPiecesRepo(db).update(userId, id, { status: "finished" });
  return id;
}

const repo = pgEmbeddingsRepo(db);
const modelOf = async (id: string) => (await db.query("select model from piece_embeddings where piece_id = $1", [id])).rows[0]?.model ?? null;

test("the rebuild lists every piece that counts for memory, newest first, and nothing else", async () => {
  const asha = await writer();
  const older = await piece(asha, [["An older piece"]]);
  const newer = await piece(asha, [["A newer piece"]]);
  const keptOut = await piece(asha, [["Kept out of memory"]]);
  await pgPiecesRepo(db).update(asha, keptOut, { includeInMemory: false });
  const all = await repo.findAll();
  assert.ok(all.indexOf(newer) >= 0 && all.indexOf(newer) < all.indexOf(older));
  assert.ok(!all.includes(keptOut));
});

test("the rebuild makes a vector again even when the words have not changed", async () => {
  const asha = await writer();
  const id = await piece(asha, [["Rain on the tin roof, the whole house listening"]]);
  assert.equal(await embedPiece(repo, fakeEmbeddingProvider(), id), "embedded");
  assert.equal(await embedPiece(repo, fakeEmbeddingProvider(), id), "unchanged");
  assert.equal(await modelOf(id), "fake");

  const newer = { ...fakeEmbeddingProvider(), model: "fake-parts" };
  const result = await rebuildEmbeddings(repo, newer);
  assert.equal(result.failed, 0);
  assert.ok(result.done >= 1);
  assert.equal(await modelOf(id), "fake-parts");
  const { rows } = await db.query("select user_id from piece_embeddings where piece_id = $1", [id]);
  assert.deepEqual(rows, [{ user_id: asha }]);
});

test("an edit during embedding stays stale until its own text is processed", async () => {
  const user = await writer();
  const id = await piece(user, [["Synthetic initial text"]]);
  const fake = fakeEmbeddingProvider();
  const provider = {
    model: fake.model,
    embed: async (texts: string[]) => {
      await db.query("update pieces set text = 'Synthetic later text', updated_at = clock_timestamp() where id = $1", [id]);
      return fake.embed(texts);
    }
  };
  assert.equal(await embedPiece(repo, provider, id), "stale");
  assert.equal(await modelOf(id), null);
  assert.ok((await repo.findStale(1000)).includes(id));
  assert.equal(await embedPiece(repo, fake, id), "embedded");
  assert.ok(!(await repo.findStale(1000)).includes(id));
});

test("opting out while inference runs does not publish a vector", async () => {
  const user = await writer();
  const id = await piece(user, [["Synthetic text for a concurrent privacy change"]]);
  const fake = fakeEmbeddingProvider();
  const provider = {
    model: fake.model,
    embed: async (texts: string[]) => {
      await pgPiecesRepo(db).update(user, id, { includeInMemory: false });
      return fake.embed(texts);
    }
  };
  assert.equal(await embedPiece(repo, provider, id), "stale");
  assert.equal(await modelOf(id), null);
});

test("a short draft is checked once and a finished transition resets the quiet deadline", async () => {
  const user = await writer();
  const id = await draftPiece(user, [["Synthetic short fixture"]]);
  const provider = fakeEmbeddingProvider();
  assert.equal(await embedPiece(repo, provider, id), "removed");
  assert.equal(provider.calls.length, 0);
  assert.ok(!(await repo.findStale(1000)).includes(id));
  const before = await repo.load(id);
  await pgPiecesRepo(db).update(user, id, { status: "finished" });
  const finished = await repo.load(id);
  assert.notEqual(finished?.sourceRevision, before?.sourceRevision);
  assert.ok((await repo.findStale(1000)).includes(id));
  assert.equal(await embedPiece(repo, provider, id, { quietSeconds: 30 }), "deferred");
  assert.equal(await embedPiece(repo, provider, id), "embedded");
  await pgPiecesRepo(db).update(user, id, { status: "draft" });
  assert.equal(await modelOf(id), null);
  assert.equal(await embedPiece(repo, provider, id), "removed");
});

test("privacy opt-out and back in cannot publish a vector from before either transition", async () => {
  const user = await writer();
  const id = await piece(user, [["Synthetic privacy transition"]]);
  const fake = fakeEmbeddingProvider();
  const provider = { ...fake, embed: async (texts: string[]) => {
    await pgPiecesRepo(db).update(user, id, { includeInMemory: false });
    await pgPiecesRepo(db).update(user, id, { includeInMemory: true });
    return fake.embed(texts);
  } };
  assert.equal(await embedPiece(repo, provider, id), "stale");
  assert.equal(await modelOf(id), null);
});

test("an unchanged save or fragment flag does not reset meaningful inactivity", async () => {
  const user = await writer();
  const id = await piece(user, [["Synthetic unchanged fixture"]]);
  const before = await repo.load(id);
  await db.query("update pieces set updated_at = clock_timestamp(), text = text where id = $1", [id]);
  await pgPiecesRepo(db).update(user, id, { isFragment: true });
  const after = await repo.load(id);
  assert.equal(after?.sourceRevision, before?.sourceRevision);
  assert.equal(after?.sourceUpdatedAt, before?.sourceUpdatedAt);
});

test("stale ineligible cleanup cannot delete a newer eligible vector", async () => {
  const user = await writer();
  const id = await draftPiece(user, [["Synthetic short fixture"]]);
  const before = await repo.load(id);
  await pgPiecesRepo(db).update(user, id, { status: "finished" });
  assert.equal(await embedPiece(repo, fakeEmbeddingProvider(), id), "embedded");
  await repo.remove(id, before?.sourceRevision);
  assert.equal(await modelOf(id), "fake");
});

test("deletion during inference cannot publish derived data", async () => {
  const user = await writer();
  const id = await piece(user, [["Synthetic delete fixture"]]);
  const fake = fakeEmbeddingProvider();
  const provider = { ...fake, embed: async (texts: string[]) => {
    await pgPiecesRepo(db).remove(user, id);
    return fake.embed(texts);
  } };
  assert.equal(await embedPiece(repo, provider, id), "stale");
  assert.equal(await modelOf(id), null);
});
