import type pg from "pg";

// Enforce 90-day retention on aggregate daily count tables.
export async function cleanupPalmCounts(db: Pick<pg.Pool, "query">): Promise<void> {
  const { rows } = await db.query<{ name: string | null }>("select to_regclass('public.palm_experiment_daily')::text as name");
  if (rows[0]?.name) await db.query("delete from public.palm_experiment_daily where day < current_date - 89");
  const breakdown = await db.query<{ name: string | null }>("select to_regclass('public.palm_experiment_breakdown_daily')::text as name");
  if (breakdown.rows[0]?.name) await db.query("delete from public.palm_experiment_breakdown_daily where day < current_date - 89");
}
