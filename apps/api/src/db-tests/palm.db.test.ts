import assert from "node:assert/strict";
import { test } from "node:test";
import type pg from "pg";
import { pgPalmExperimentRepo } from "../palmCounts/routes.js";
import { db } from "./setup.js";

test("palm totals combine sessions and expire after 90 days", async () => {
  const client = await db.connect();
  try {
    await client.query("begin");
    await client.query("delete from public.palm_experiment_daily");
    await client.query("delete from public.palm_experiment_breakdown_daily");
    const repo = pgPalmExperimentRepo(client as unknown as pg.Pool);
    const categories = { deviceFamily: "android", browserFamily: "chromium", filterVersion: "v2", inputMode: "finger" } as const;
    await repo.add({ ...categories, contacts: 3, completed: 1, cancelled: 1, undo: 0 });
    await repo.add({ ...categories, contacts: 5, completed: 4, cancelled: 0, undo: 2 });
    await repo.add({ ...categories, inputMode: "pen", contacts: 2, completed: 2, cancelled: 0, undo: 0 });
    await repo.add({ ...categories, deviceFamily: "ios", contacts: 1, completed: 1, cancelled: 0, undo: 0 });
    await client.query("insert into public.palm_experiment_daily (day) values (current_date - 89), (current_date - 90)");
    await client.query("insert into public.palm_experiment_breakdown_daily (day, device_family, browser_family, filter_version) values (current_date - 89, 'other', 'other', 'v1'), (current_date - 90, 'other', 'other', 'v1')");
    await repo.cleanup();
    const result = await client.query("select day = current_date as today, device_family, input_mode, sessions::int, contacts::int, completed::int, cancelled::int, undo::int from public.palm_experiment_breakdown_daily order by day, device_family, input_mode");
    assert.equal(result.rows.length, 4);
    assert.deepEqual(result.rows[1], { today: true, device_family: "android", input_mode: "finger", sessions: 2, contacts: 8, completed: 5, cancelled: 1, undo: 2 });
    assert.deepEqual(result.rows[2], { today: true, device_family: "android", input_mode: "pen", sessions: 1, contacts: 2, completed: 2, cancelled: 0, undo: 0 });
    assert.equal((await client.query("select count(*)::int as n from public.palm_experiment_daily")).rows[0].n, 1);
    const security = await client.query("select relrowsecurity from pg_class where oid = 'public.palm_experiment_breakdown_daily'::regclass");
    assert.equal(security.rows[0].relrowsecurity, true);
  } finally {
    await client.query("rollback");
    client.release();
  }
});
