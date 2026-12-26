import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp } from "./app.js";
import { createDiagnostics } from "./diagnostics.js";
import { memoryPicturesRepo } from "./pictures/repo.js";
import { memoryPictureStore } from "./pictures/store.js";
import type { PiecesRepo } from "./pieces/repo.js";
import { memoryRelatedRepo } from "./related/repo.js";

const unusedRepo = {} as PiecesRepo;

test("createDiagnostics aggregates route patterns, latencies, error codes, and memory without storing writer IDs", async () => {
  let clock = Date.parse("2026-12-25T10:00:00.000Z");
  const diagnostics = createDiagnostics({
    startedAtMs: clock,
    now: () => clock,
    queuePending: async () => 3,
    embedderMetrics: async () => ({ rssMb: 412.5, inFlight: 1, waitingHigh: 0, waitingNormal: 2 })
  });

  diagnostics.recordRequest("GET", "/api/pieces/:id", 200, 12.4);
  diagnostics.recordRequest("GET", "/api/pieces/:id", 200, 24.8);
  diagnostics.recordRequest("GET", "/api/pieces/:id", 500, 95.1);
  diagnostics.recordError("ECONNRESET");
  clock += 65_000;

  const snap = await diagnostics.snapshot();
  assert.equal(snap.uptimeSeconds, 65);
  assert.deepEqual(snap.totals, { requests: 3, s2xx: 2, s4xx: 0, s5xx: 1 });
  assert.deepEqual(snap.errorCodes, { ECONNRESET: 1 });
  assert.equal(snap.routes["GET /api/pieces/:id"]?.count, 3);
  assert.equal(snap.routes["GET /api/pieces/:id"]?.p50Ms, 24.8);
  assert.equal(snap.routes["GET /api/pieces/:id"]?.maxMs, 95.1);
  assert.equal(snap.embedderQueuePending, 3);
  assert.equal(snap.embedder?.rssMb, 412.5);
  assert.ok(snap.memory.rssMb > 0);
});

test("GET /api/internal/metrics requires X-Metrics-Secret and returns privacy-scrubbed route metrics", async () => {
  const secret = "metrics-secret-at-least-16-chars";
  const diagnostics = createDiagnostics();
  const app = await buildApp({
    repo: unusedRepo,
    related: memoryRelatedRepo(unusedRepo),
    pictures: { store: memoryPictureStore(), repo: memoryPicturesRepo() },
    verify: async () => ({ userId: "11111111-1111-4111-8111-111111111111" }),
    diagnostics,
    metricsSecret: secret
  });
  try {
    // Missing and invalid secrets fail closed with 401.
    assert.equal((await app.inject({ method: "GET", url: "/api/internal/metrics" })).statusCode, 401);
    assert.equal((await app.inject({ method: "GET", url: "/api/internal/metrics", headers: { "x-metrics-secret": "wrong" } })).statusCode, 401);

    // Hit /health with a custom trace ID and confirm it echoes back and records route metrics.
    const health = await app.inject({ method: "GET", url: "/health", headers: { "x-request-id": "trace-abc12345" } });
    assert.equal(health.statusCode, 200);
    assert.equal(health.headers["x-request-id"], "trace-abc12345");

    const res = await app.inject({ method: "GET", url: "/api/internal/metrics", headers: { "x-metrics-secret": secret } });
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers["cache-control"], "no-store");
    const body = res.json();
    assert.ok(body.routes["GET /health"]?.count >= 1);
    assert.ok(!res.body.includes("11111111-1111-4111-8111-111111111111"));

    // Repeated invalid secrets hit the brute-force throttle (429).
    for (let i = 0; i < 8; i++) {
      assert.equal((await app.inject({ method: "GET", url: "/api/internal/metrics", headers: { "x-metrics-secret": "wrong" } })).statusCode, 401);
    }
    assert.equal((await app.inject({ method: "GET", url: "/api/internal/metrics", headers: { "x-metrics-secret": "wrong" } })).statusCode, 429);
  } finally {
    await app.close();
  }
});

test("createDiagnostics bounds route and errorCode map cardinality", async () => {
  const diagnostics = createDiagnostics();
  for (let i = 0; i < 200; i++) {
    diagnostics.recordRequest("GET", `/route-${i}`, 200, 1);
    diagnostics.recordError(`ERR_${i}`);
  }
  const snap = await diagnostics.snapshot();
  assert.ok(Object.keys(snap.routes).length <= 129);
  assert.ok(snap.routes.OTHER && snap.routes.OTHER.count > 0);
  assert.ok(Object.keys(snap.errorCodes).length <= 129);
  assert.ok((snap.errorCodes.other ?? 0) > 0);
});
