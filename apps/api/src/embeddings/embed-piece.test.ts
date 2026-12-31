import assert from "node:assert/strict";
import { test } from "node:test";
import { embedPiece } from "./embed-piece.js";
import { rebuildEmbeddings } from "./rebuild.js";
import { sweepStale } from "./queue.js";
import { fakeEmbeddingProvider } from "./fake.js";
import type { EmbeddableRow, EmbeddingsRepo } from "./repo.js";
import { memoryEligible } from "./eligibility.js";

function memoryRepo(pieces: Record<string, Omit<EmbeddableRow, "storedHash">>) {
  const stored = new Map<string, { userId: string; model: string; hash: string }>();
  const repo: EmbeddingsRepo = {
    async load(id) {
      const p = pieces[id];
      return p ? { ...p, storedHash: stored.get(id)?.hash ?? null, storedModel: stored.get(id)?.model ?? null } : null;
    },
    async save(id, userId, model, _vector, hash) {
      stored.set(id, { userId, model, hash });
      return true;
    },
    async remove(id) {
      stored.delete(id);
    },
    async touch() {},
    async findStale() {
      return Object.keys(pieces).filter((id) => !stored.has(id));
    },
    async findAll() {
      return Object.keys(pieces).filter((id) => pieces[id]!.includeInMemory && pieces[id]!.text.trim() !== "");
    }
  };
  return { repo, stored, pieces };
}

const piece = { userId: "u1", title: "River", text: "quiet morning by the river", status: "finished", includeInMemory: true };

test("embeds a piece and stores it under its own writer", async () => {
  const { repo, stored } = memoryRepo({ a: piece });
  assert.equal(await embedPiece(repo, fakeEmbeddingProvider(), "a"), "embedded");
  assert.equal(stored.get("a")?.userId, "u1");
  assert.equal(stored.get("a")?.model, "fake");
});

test("skips a piece whose text has not changed", async () => {
  const { repo } = memoryRepo({ a: piece });
  const provider = fakeEmbeddingProvider();
  await embedPiece(repo, provider, "a");
  assert.equal(await embedPiece(repo, provider, "a"), "unchanged");
  assert.equal(provider.calls.length, 1);
});

test("embeds again when the text changes", async () => {
  const { repo, pieces } = memoryRepo({ a: { ...piece } });
  const provider = fakeEmbeddingProvider();
  await embedPiece(repo, provider, "a");
  pieces.a!.text = "a different evening";
  assert.equal(await embedPiece(repo, provider, "a"), "embedded");
  assert.equal(provider.calls.length, 2);
});

test("a piece kept out of memory has no vector and never reaches the model", async () => {
  const { repo, stored, pieces } = memoryRepo({ a: { ...piece } });
  const provider = fakeEmbeddingProvider();
  await embedPiece(repo, provider, "a");
  pieces.a!.includeInMemory = false;
  assert.equal(await embedPiece(repo, provider, "a"), "removed");
  assert.equal(stored.has("a"), false);
  assert.equal(provider.calls.length, 1);
});

test("an empty piece has no vector", async () => {
  const { repo } = memoryRepo({ a: { ...piece, title: null, text: "  " } });
  const provider = fakeEmbeddingProvider();
  assert.equal(await embedPiece(repo, provider, "a"), "removed");
  assert.equal(provider.calls.length, 0);
});

test("a deleted piece is ignored", async () => {
  const { repo } = memoryRepo({});
  assert.equal(await embedPiece(repo, fakeEmbeddingProvider(), "missing"), "gone");
});

test("a provider failure is thrown so the queue retries", async () => {
  const { repo, stored } = memoryRepo({ a: piece });
  const down = { model: "x", embed: async () => { throw new Error("down"); } };
  await assert.rejects(embedPiece(repo, down, "a"), /down/);
  assert.equal(stored.has("a"), false);
});

test("a rejected stale publication is not counted as embedded", async () => {
  const { repo } = memoryRepo({ a: piece });
  repo.save = async () => false;
  assert.equal(await embedPiece(repo, fakeEmbeddingProvider(), "a"), "stale");
});

test("draft admission rejects short text and noise without requiring blank lines", () => {
  const draft = (text: string) => memoryEligible({ text, status: "draft", includeInMemory: true });
  assert.equal(draft("one two three four five six seven eight nine ten"), false);
  assert.equal(draft("repeat ".repeat(100)), false);
  assert.equal(draft("123 ".repeat(100)), false);
  assert.equal(draft("These synthetic fixture words describe a saved paragraph with several different details so that the scheduling test exercises admission rather than measuring literary relevance or quality."), true);
  assert.equal(draft("这是一段用于检查后台索引资格的测试文字，不依赖英文空格数量。这里包含不同的汉字和完整的句子，以便验证较长的中文段落能够通过基本的内容长度检查。"), true);
  assert.equal(draft("क ".repeat(100)), false);
});

test("finished short text bypasses paragraph size but not privacy or nonempty content", () => {
  assert.equal(memoryEligible({ text: "एक पंक्ति", status: "finished", includeInMemory: true }), true);
  assert.equal(memoryEligible({ text: "एक पंक्ति", status: "draft", includeInMemory: true }), false);
  assert.equal(memoryEligible({ text: "एक पंक्ति", status: "finished", includeInMemory: false }), false);
  assert.equal(memoryEligible({ text: "… \n 👩🏽‍💻", status: "finished", includeInMemory: true }), false);
});

test("quiet admission uses the exact snapshot passed to inference", async () => {
  const now = Date.parse("2026-01-01T00:01:00Z");
  const { repo, pieces } = memoryRepo({ a: { ...piece, sourceUpdatedAt: "2026-01-01T00:00:31Z" } });
  const provider = fakeEmbeddingProvider();
  assert.equal(await embedPiece(repo, provider, "a", { quietSeconds: 30, now }), "deferred");
  pieces.a!.sourceUpdatedAt = "2026-01-01T00:00:30Z";
  assert.equal(await embedPiece(repo, provider, "a", { quietSeconds: 30, now }), "embedded");
  assert.equal(provider.calls.length, 1);
});

test("unknown deadlines defer eligible work and short drafts never call inference", async () => {
  const { repo } = memoryRepo({ a: piece, b: { ...piece, status: "draft" } });
  const provider = fakeEmbeddingProvider();
  assert.equal(await embedPiece(repo, provider, "a", { quietSeconds: 30 }), "deferred");
  assert.equal(await embedPiece(repo, provider, "b"), "removed");
  assert.equal(provider.calls.length, 0);
});

test("a model change requires reembedding unchanged text", async () => {
  const { repo } = memoryRepo({ a: piece });
  await embedPiece(repo, fakeEmbeddingProvider(), "a");
  const provider = { ...fakeEmbeddingProvider(), model: "different-configuration" };
  assert.equal(await embedPiece(repo, provider, "a"), "embedded");
});

test("the sweep queues pieces that have no vector, and nothing once they do", async () => {
  const { repo } = memoryRepo({ a: piece, b: piece });
  const queued: string[] = [];
  assert.equal(await sweepStale(repo, async (id) => void queued.push(id)), 2);
  await embedPiece(repo, fakeEmbeddingProvider(), "a");
  await embedPiece(repo, fakeEmbeddingProvider(), "b");
  assert.equal(await sweepStale(repo, async (id) => void queued.push(id)), 0);
  assert.deepEqual(queued, ["a", "b"]);
});

test("rebuilding makes every vector again, even where the text has not changed", async () => {
  const { repo, stored } = memoryRepo({ a: piece, b: { ...piece, text: "evening rain" }, out: { ...piece, includeInMemory: false } });
  await embedPiece(repo, fakeEmbeddingProvider(), "a");
  let asked = 0;
  const counting = { model: "fake-2", embed: async (texts: string[]) => { asked += texts.length; return fakeEmbeddingProvider().embed(texts); } };
  const result = await rebuildEmbeddings(repo, counting);
  assert.deepEqual(result, { pieces: 2, done: 2, failed: 0 });
  assert.equal(asked, 2);
  assert.equal(stored.get("a")?.model, "fake-2");
  assert.equal(stored.has("out"), false);
});

test("a piece that fails while rebuilding is counted and the rest go on", async () => {
  const { repo, stored } = memoryRepo({ a: piece, b: { ...piece, text: "evening rain" } });
  const lines: string[] = [];
  const flaky = { model: "fake", embed: async (texts: string[]) => { if (texts[0]!.includes("evening")) throw new Error("Embedder answered 503."); return fakeEmbeddingProvider().embed(texts); } };
  const result = await rebuildEmbeddings(repo, flaky, (line) => lines.push(line));
  assert.deepEqual(result, { pieces: 2, done: 1, failed: 1 });
  assert.ok(stored.has("a"));
  assert.match(lines[0]!, /^Piece b could not be embedded\.$/);
});
