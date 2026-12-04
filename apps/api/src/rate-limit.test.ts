import assert from "node:assert/strict";
import { test } from "node:test";
import { LIMITS, memoryRateLimits } from "./rate-limit.js";
import { buildApp } from "./app.js";
import type { PiecesRepo } from "./pieces/repo.js";
import { memoryPicturesRepo } from "./pictures/repo.js";
import { memoryPictureStore } from "./pictures/store.js";
import { memoryRelatedRepo } from "./related/repo.js";

const small = { ...LIMITS, searches: { max: 2, windowMs: 1000 }, looks: { max: 1, windowMs: 1000 }, uploads: { max: 1, windowMs: 1000 } };

test("each writer has their own allowance for each kind, and it comes back with the next window", async () => {
  let t = 0;
  const limits = memoryRateLimits(() => t, small);
  assert.deepEqual([await limits.allow("a", "searches"), await limits.allow("a", "searches"), await limits.allow("a", "searches")], [true, true, false]);
  assert.equal(await limits.allow("b", "searches"), true);
  assert.equal(await limits.allow("a", "looks"), true);
  t = 999;
  assert.equal(await limits.allow("a", "searches"), false);
  t = 1000;
  assert.equal(await limits.allow("a", "searches"), true);
});

test("sync and other requests have separate writer allowances and recover after the window", async () => {
  let now = 0;
  const limits = memoryRateLimits(() => now, {
    ...LIMITS,
    sync: { max: 1, windowMs: 1000 },
    requests: { max: 1, windowMs: 1000 }
  });
  const repo = { sync: async () => null } as unknown as PiecesRepo;
  const app = await buildApp({
    repo,
    related: memoryRelatedRepo(repo),
    pictures: { repo: memoryPicturesRepo(), store: memoryPictureStore() },
    verify: async (token) => ({ userId: token }),
    limits
  });
  const request = (user: string, sync: boolean) => app.inject(sync
    ? { method: "POST", url: "/api/pieces/11111111-1111-4111-8111-111111111111/sync", headers: { authorization: `Bearer ${user}` }, payload: { stateVector: "AA==" } }
    : { method: "GET", url: "/api/session", headers: { authorization: `Bearer ${user}` } });
  try {
    assert.equal((await request("one", false)).statusCode, 204);
    assert.equal((await request("one", false)).statusCode, 429);
    assert.equal((await request("one", true)).statusCode, 404);
    const denied = await request("one", true);
    assert.equal(denied.statusCode, 429);
    assert.equal(denied.headers["retry-after"], "60");
    assert.equal((await request("two", false)).statusCode, 204);
    now = 1000;
    assert.equal((await request("one", false)).statusCode, 204);
    assert.equal((await request("one", true)).statusCode, 404);
  } finally {
    await app.close();
  }
});
