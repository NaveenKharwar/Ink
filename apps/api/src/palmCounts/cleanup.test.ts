import assert from "node:assert/strict";
import { test } from "node:test";
import type pg from "pg";
import { buildApp } from "../app.js";
import { memoryPicturesRepo } from "../pictures/repo.js";
import { memoryPictureStore } from "../pictures/store.js";
import type { PiecesRepo } from "../pieces/repo.js";
import { memoryRelatedRepo } from "../related/repo.js";
import { cleanupPalmCounts } from "./cleanup.js";

for (const exists of [true, false]) {
  test(`count retention checks existing tables: ${exists}`, async () => {
    const queries: string[] = [];
    const db = { query: async (sql: string) => {
      queries.push(sql);
      return { rows: sql.startsWith("select") ? [{ name: exists ? "table" : null }] : [] };
    } } as unknown as Pick<pg.Pool, "query">;
    await cleanupPalmCounts(db);
    assert.equal(queries.filter(sql => sql.startsWith("select")).length, 2);
    assert.deepEqual(queries.filter(sql => sql.startsWith("delete")), exists ? [
      "delete from public.palm_experiment_daily where day < current_date - 89",
      "delete from public.palm_experiment_breakdown_daily where day < current_date - 89"
    ] : []);
  });
}

test("palm reporting endpoint is absent for signed-out and signed-in requests", async () => {
  const repo = {} as PiecesRepo;
  const app = await buildApp({
    repo, related: memoryRelatedRepo(repo),
    pictures: { repo: memoryPicturesRepo(), store: memoryPictureStore() },
    verify: async token => {
      if (token !== "valid") throw new Error("Invalid token");
      return { userId: "11111111-1111-4111-8111-111111111111" };
    }
  });
  try {
    assert.equal((await app.inject({ method: "GET", url: "/health" })).statusCode, 200);
    assert.equal((await app.inject({ method: "GET", url: "/api/session" })).statusCode, 401);
    assert.equal((await app.inject({ method: "GET", url: "/api/session", headers: { authorization: "Bearer valid" } })).statusCode, 204);
    for (const headers of [{}, { authorization: "Bearer valid" }]) {
      const response = await app.inject({ method: "POST", url: "/api/experiments/palm", headers,
        payload: { contacts: 1, completed: 1, cancelled: 0, undo: 0, deviceFamily: "other", browserFamily: "other", filterVersion: "v2", inputMode: "finger" }
      });
      assert.equal(response.statusCode, 404);
    }
    assert.equal(app.hasRoute({ method: "POST", url: "/api/experiments/palm" }), false);
  } finally { await app.close(); }
});
