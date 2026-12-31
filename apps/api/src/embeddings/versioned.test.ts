import assert from "node:assert/strict";
import { test } from "node:test";
import { configurationId, type EmbeddingConfiguration, unitVector } from "./configuration.js";
import { exactPassage } from "./passages.js";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { taskEmbeddingProvider } from "./task-provider.js";
import { blendSearch, retainSearchSelection } from "../search/blend.js";

export const testConfiguration: EmbeddingConfiguration = {
  version: 1, model: "google/embeddinggemma-2", revision: "a".repeat(40), artifactSha256: "b".repeat(64),
  runtime: "synthetic-test-double", dimensions: 768, pooling: "mean-projection", normalization: "l2", precision: "float32",
  queryPrompt: "task: search result | query: ", documentPrompt: "title: {title} | text: ", memoryPrompt: "task: sentence similarity | query: ",
  tokenBudget: 256, overlapTokens: 32, maxPassages: 16, maxCharacters: 20000, includeTitle: true, aggregation: "passage-max", eligibilityVersion: 1
};

test("configuration identity covers every representation setting and ignores property insertion order", () => {
  const reversed = Object.fromEntries(Object.entries(testConfiguration).reverse()) as EmbeddingConfiguration;
  assert.equal(configurationId(testConfiguration), configurationId(reversed));
  for (const change of [{ version: 2 }, { tokenBudget: 512 }, { memoryPrompt: "different" }, { includeTitle: false }, { runtime: "other" }]) {
    assert.notEqual(configurationId(testConfiguration), configurationId({ ...testConfiguration, ...change }));
  }
  assert.throws(() => configurationId({ ...testConfiguration, overlapTokens: 256 }));
});

test("source excerpts preserve Unicode and line breaks and reject split graphemes", () => {
  const text = "पहली\n👩🏽‍💻 cafe\u0301\nआखिरी";
  const start = text.indexOf("👩");
  const end = text.indexOf("\nआ");
  assert.equal(exactPassage(text, { start, end }), "👩🏽‍💻 cafe\u0301");
  for (const span of [{ start: start + 1, end }, { start, end: end - 1 }, { start: -1, end }, { start, end: text.length + 1 }]) {
    assert.equal(exactPassage(text, span), null);
  }
});

test("versioned vectors reject BGE dimensions, nonfinite, zero and nonunit values", () => {
  assert.equal(unitVector([1, ...Array(767).fill(0)]), true);
  for (const invalid of [Array(768).fill(0), Array(1024).fill(0), [NaN, ...Array(767).fill(0)], Array(768).fill(1)]) {
    assert.equal(unitVector(invalid), false);
  }
});

test("task provider validates task/configuration identity and keeps invalid payloads out of errors", async () => {
  const id = configurationId(testConfiguration);
  const vector = [1, ...Array(767).fill(0)];
  const marker = "SYNTHETIC_PRIVATE_PAYLOAD_483";
  let body: unknown = { configurationId: id, task: "query", vectors: [vector] };
  let received: unknown;
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    received = JSON.parse(Buffer.concat(chunks).toString());
    assert.equal(req.headers["x-embedder-secret"], "synthetic-secret-123");
    res.writeHead(200).end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const provider = taskEmbeddingProvider(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, testConfiguration, "synthetic-secret-123", 5000);
  try {
    assert.deepEqual(await provider.embed("query", [marker]), [vector]);
    assert.deepEqual(received, { task: "query", texts: [marker] });
    for (const invalid of [
      { configurationId: marker, task: "query", vectors: [vector] },
      { configurationId: id, task: "document", vectors: [vector] },
      { configurationId: id, task: "query", vectors: [[marker]] }
    ]) {
      body = invalid;
      await assert.rejects(provider.embed("query", [marker]), (error: unknown) => error instanceof Error && !error.message.includes(marker));
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("parameterized fusion abstains on weak meaning matches and preserves lexical fallback", () => {
  const tuning = { lexicalWeight: 1, semanticWeight: 2, rankOffset: 10, semanticMinimum: 0.9 };
  const evidence = { pieceId: "semantic", revision: "1", start: 0, end: 7, text: "fixture", similarity: 0.95 };
  assert.deepEqual(blendSearch(["exact"], [], tuning).map((r) => r.id), ["exact"]);
  assert.deepEqual(blendSearch(["exact"], [{ ...evidence, similarity: 0.8 }], tuning).map((r) => r.id), ["exact"]);
  const ranked = blendSearch(["exact", "exact"], [evidence, { ...evidence, similarity: 0.96 }], tuning);
  assert.deepEqual(ranked.map((r) => r.id), ["semantic", "exact"]);
  assert.equal(ranked[0]?.evidence?.similarity, 0.96);
  assert.equal(blendSearch(["semantic"], [evidence], tuning).length, 1);
  assert.equal(retainSearchSelection("exact", ranked.map((r) => r.id)), "exact");
  assert.equal(retainSearchSelection("removed", ranked.map((r) => r.id)), null);
});

test("task inference rejects public destinations and unencrypted cross-host transport", () => {
  for (const url of ["https://public.example.com", "http://8.8.8.8", "http://100.101.2.3:8001", "http://user:password@localhost:8001"]) {
    assert.throws(() => taskEmbeddingProvider(url, testConfiguration, "synthetic-secret-123", 5000));
  }
  assert.doesNotThrow(() => taskEmbeddingProvider("http://embedder.ink.internal:8001", testConfiguration, "synthetic-secret-123", 5000, ["embedder.ink.internal"]));
  assert.doesNotThrow(() => taskEmbeddingProvider("http://embedder.ink.internal:8001", testConfiguration, "synthetic-secret-123", 5000, ["ink.internal"]));
});
