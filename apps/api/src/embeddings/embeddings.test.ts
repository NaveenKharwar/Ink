import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { fakeEmbeddingProvider } from "./fake.js";
import { textHash } from "./hash.js";
import { httpEmbeddingProvider } from "./http.js";
import { EMBEDDING_DIMENSIONS } from "./provider.js";

const dot = (a: number[], b: number[]) => a.reduce((sum, x, i) => sum + x * b[i]!, 0);

test("fake provider gives one unit vector per text", async () => {
  const [a] = await fakeEmbeddingProvider().embed(["a quiet morning"]);
  assert.equal(a!.length, EMBEDDING_DIMENSIONS);
  assert.ok(Math.abs(dot(a!, a!) - 1) < 1e-9);
});

test("shared words are closer than unrelated words", async () => {
  const [a, b, c] = await fakeEmbeddingProvider().embed(["quiet morning river", "river morning light", "invoice spreadsheet budget"]);
  assert.ok(dot(a!, b!) > dot(a!, c!));
});

test("text hash changes only when the text changes", () => {
  assert.equal(textHash("same"), textHash("same"));
  assert.notEqual(textHash("same"), textHash("different"));
});

test("the embedder may only be on this machine or a private Tailscale address or a listed private name", async () => {
  const { isPrivateEmbedder } = await import("../env.js");
  for (const ok of ["http://127.0.0.1:8001", "http://localhost:8001", "http://[::1]:8001", "http://100.101.2.3:8001"]) assert.equal(isPrivateEmbedder(ok), true, ok);
  for (const bad of ["http://8.8.8.8:8001", "https://embed.example.com", "http://100.128.0.1", "http://10.0.0.5:8001"]) assert.equal(isPrivateEmbedder(bad), false, bad);
});

test("private network names count only when listed in EMBEDDER_PRIVATE_HOSTS", async () => {
  const { isPrivateEmbedder, privateHostEntries, loadEnv } = await import("../env.js");
  const listed = privateHostEntries(" .Railway.internal, embedder.flycast ");
  for (const ok of ["http://embedder.railway.internal:8001", "http://embedder.flycast:8001"]) assert.equal(isPrivateEmbedder(ok, listed), true, ok);
  for (const bad of ["http://railway.internal.evil.com", "http://evil.com/.railway.internal", "http://embedderrailway.internal", "http://x.flycast"]) assert.equal(isPrivateEmbedder(bad, listed), false, bad);
  assert.equal(isPrivateEmbedder("http://embedder.railway.internal:8001"), false);
  const base = { DATABASE_URL: "postgres://x", SUPABASE_URL: "http://x.test", SUPABASE_SERVICE_ROLE_KEY: "k", EMBEDDER_SECRET: "test-secret-01234567" };
  assert.throws(() => loadEnv({ ...base, EMBEDDER_URL: "http://embedder.railway.internal:8001" }), /EMBEDDER_URL/);
  assert.equal(loadEnv({ ...base, EMBEDDER_URL: "http://embedder.railway.internal:8001", EMBEDDER_PRIVATE_HOSTS: ".railway.internal" }).EMBEDDER_URL, "http://embedder.railway.internal:8001");
  assert.throws(() => loadEnv({ ...base, EMBEDDER_PRIVATE_HOSTS: "com" }), /two or more parts/);
});

test("httpEmbeddingProvider sends secret and high-priority headers when configured", async () => {
  const seen: Array<{ secret: string | undefined; priority: string | undefined }> = [];
  const server = createServer((req, res) => {
    seen.push({
      secret: req.headers["x-embedder-secret"] as string | undefined,
      priority: req.headers["x-embedder-priority"] as string | undefined
    });
    res.writeHead(200, { "Content-Type": "application/json" }).end(
      JSON.stringify({ model: "BAAI/bge-m3", vectors: [[1, ...Array(EMBEDDING_DIMENSIONS - 1).fill(0)]] })
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await httpEmbeddingProvider(baseUrl, undefined, 5_000, "top-secret-value-1234", "high").embed(["search query"]);
    await httpEmbeddingProvider(baseUrl, undefined, 5_000, "top-secret-value-1234").embed(["background piece"]);
    assert.deepEqual(seen, [
      { secret: "top-secret-value-1234", priority: "high" },
      { secret: "top-secret-value-1234", priority: undefined }
    ]);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("http provider rejects model drift and malformed vectors without echoing private payloads", async () => {
  const marker = "SYNTHETIC_PRIVATE_MARKER_793";
  const unit = [1, ...Array(EMBEDDING_DIMENSIONS - 1).fill(0)];
  let body: unknown;
  const server = createServer((_req, res) => res.writeHead(200).end(JSON.stringify(body)));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const provider = httpEmbeddingProvider(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  try {
    for (const invalid of [
      { model: marker, vectors: [unit] },
      { model: "BAAI/bge-m3", vectors: [Array(EMBEDDING_DIMENSIONS).fill(0)] },
      { model: "BAAI/bge-m3", vectors: [[marker]] },
      { model: "BAAI/bge-m3", vectors: [[null, ...unit.slice(1)]] },
      { model: "BAAI/bge-m3", vectors: [unit, unit] }
    ]) {
      body = invalid;
      await assert.rejects(provider.embed([marker]), (error: unknown) => error instanceof Error && !error.message.includes(marker));
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("inference redirects cannot forward private text or credentials", async () => {
  let forwarded = 0;
  const destination = createServer((_req, res) => { forwarded++; res.end("{}"); });
  await new Promise<void>((resolve) => destination.listen(0, "127.0.0.1", resolve));
  const redirect = createServer((_req, res) => res.writeHead(307, {
    Location: `http://127.0.0.1:${(destination.address() as AddressInfo).port}`
  }).end());
  await new Promise<void>((resolve) => redirect.listen(0, "127.0.0.1", resolve));
  try {
    const provider = httpEmbeddingProvider(`http://127.0.0.1:${(redirect.address() as AddressInfo).port}`, undefined, 5000, "synthetic-secret");
    await assert.rejects(provider.embed(["synthetic private prose"]));
    assert.equal(forwarded, 0);
  } finally {
    await Promise.all([destination, redirect].map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  }
});

test("invalid JSON from inference never enters a diagnostic error", async () => {
  const marker = "SYNTHETIC_PRIVATE_NON_JSON_839";
  const server = createServer((_req, res) => res.writeHead(200).end(marker));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await assert.rejects(httpEmbeddingProvider(`http://127.0.0.1:${(server.address() as AddressInfo).port}`).embed([marker]),
      (error: unknown) => error instanceof Error && !error.message.includes(marker));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("an oversized inference response fails before buffering its advertised body", async () => {
  const server = createServer((_req, res) => res.writeHead(200, { "Content-Length": "8000001" }).end("{}"));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await assert.rejects(httpEmbeddingProvider(`http://127.0.0.1:${(server.address() as AddressInfo).port}`).embed(["fixture"]), /invalid response/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
