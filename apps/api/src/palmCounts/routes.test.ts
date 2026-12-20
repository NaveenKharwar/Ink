import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify from "fastify";
import { registerPalmExperiment, type PalmCounts } from "./routes.js";
import { palmCountsEnabled } from "../env.js";

test("collection defaults on only for fully local development", () => {
  assert.equal(palmCountsEnabled(undefined, true), true);
  assert.equal(palmCountsEnabled(undefined, false), false);
  assert.equal(palmCountsEnabled("false", true), false);
  assert.equal(palmCountsEnabled("true", false), true);
});

test("experiment accepts only bounded anonymous aggregate counts", async () => {
  const app = Fastify();
  const received: PalmCounts[] = [];
  registerPalmExperiment(app, { add: async (counts) => { received.push(counts); }, cleanup: async () => {} });
  try {
    const input = { contacts: 8, completed: 4, cancelled: 1, undo: 1, deviceFamily: "android", browserFamily: "chromium", filterVersion: "v1" };
    assert.equal((await app.inject({ method: "POST", url: "/api/experiments/palm", payload: input })).statusCode, 204);
    assert.deepEqual(received, [input]);
    for (const body of [{ ...input, document: "private" }, { ...input, userAgent: "private" }, { ...input, accountId: "private" }, { ...input, coordinates: [1, 2] }, { ...input, deviceFamily: "device model" }, { ...input, filterVersion: "v2" }, { ...input, contacts: 5001 }, { ...input, cancelled: 8 }, { ...input, undo: -1 }]) {
      assert.equal((await app.inject({ method: "POST", url: "/api/experiments/palm", payload: body })).statusCode, 400);
    }
    assert.equal((await app.inject({ method: "POST", url: "/api/experiments/palm", payload: { ...input, text: "x".repeat(2000) } })).statusCode, 413);
    assert.equal(received.length, 1);
  } finally { await app.close(); }
});

test("experiment intake has a bounded global request rate", async () => {
  const app = Fastify();
  registerPalmExperiment(app, { add: async () => {}, cleanup: async () => {} });
  try {
    const payload = { contacts: 1, completed: 1, cancelled: 0, undo: 0, deviceFamily: "other", browserFamily: "other", filterVersion: "v1" };
    for (let i = 0; i < 60; i++) assert.equal((await app.inject({ method: "POST", url: "/api/experiments/palm", payload })).statusCode, 204);
    assert.equal((await app.inject({ method: "POST", url: "/api/experiments/palm", payload })).statusCode, 429);
  } finally { await app.close(); }
});
