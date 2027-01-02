import assert from "node:assert/strict";
import { test } from "node:test";
import type pg from "pg";
import { cleanupPalmCounts } from "../palmCounts/cleanup.js";
import { db } from "./setup.js";

test("stored palm counts expire after 90 days", async () => {
  const client = await db.connect();
  try {
    await client.query("begin");
    await client.query("delete from public.palm_experiment_daily");
    await client.query("delete from public.palm_experiment_breakdown_daily");
    await client.query("insert into public.palm_experiment_daily (day) values (current_date - 89), (current_date - 90)");
    await client.query("insert into public.palm_experiment_breakdown_daily (day, device_family, browser_family, filter_version) values (current_date - 89, 'other', 'other', 'v1'), (current_date - 90, 'other', 'other', 'v1')");
    await cleanupPalmCounts(client as unknown as pg.Pool);
    const result = await client.query("select day = current_date - 89 as retained from public.palm_experiment_breakdown_daily");
    assert.deepEqual(result.rows, [{ retained: true }]);
    assert.equal((await client.query("select count(*)::int as n from public.palm_experiment_daily")).rows[0].n, 1);
    const security = await client.query("select relrowsecurity from pg_class where oid = 'public.palm_experiment_breakdown_daily'::regclass");
    assert.equal(security.rows[0].relrowsecurity, true);
  } finally {
    await client.query("rollback");
    client.release();
  }
});
