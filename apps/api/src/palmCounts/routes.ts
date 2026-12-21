import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type pg from "pg";

const count = z.number().int().min(0).max(5000);
export const palmCounts = z.object({ contacts: count, completed: count, cancelled: count, undo: count,
  deviceFamily: z.enum(["android", "ios", "other"]), browserFamily: z.enum(["chromium", "safari", "firefox", "other"]),
  filterVersion: z.enum(["v1", "v2"]), inputMode: z.enum(["finger", "pen", "mouse", "unknown"]).default("unknown") }).strict()
  .refine((value) => value.completed + value.cancelled <= value.contacts);
export type PalmCounts = z.infer<typeof palmCounts>;
export type PalmExperimentRepo = { add: (counts: PalmCounts) => Promise<void>; cleanup: () => Promise<void> };

export function pgPalmExperimentRepo(db: pg.Pool): PalmExperimentRepo {
  return {
    async add(counts) {
      await db.query(`insert into public.palm_experiment_breakdown_daily (day, device_family, browser_family, filter_version, input_mode, sessions, contacts, completed, cancelled, undo)
        values (current_date, $1, $2, $3, $4, 1, $5, $6, $7, $8)
        on conflict (day, device_family, browser_family, filter_version, input_mode) do update set sessions = palm_experiment_breakdown_daily.sessions + 1, contacts = palm_experiment_breakdown_daily.contacts + excluded.contacts,
        completed = palm_experiment_breakdown_daily.completed + excluded.completed,
        cancelled = palm_experiment_breakdown_daily.cancelled + excluded.cancelled, undo = palm_experiment_breakdown_daily.undo + excluded.undo`,
      [counts.deviceFamily, counts.browserFamily, counts.filterVersion, counts.inputMode, counts.contacts, counts.completed, counts.cancelled, counts.undo]);
    },
    async cleanup() {
      const { rows } = await db.query<{ name: string | null }>("select to_regclass('public.palm_experiment_daily')::text as name");
      if (rows[0]?.name) await db.query("delete from public.palm_experiment_daily where day < current_date - 89");
      const breakdown = await db.query<{ name: string | null }>("select to_regclass('public.palm_experiment_breakdown_daily')::text as name");
      if (breakdown.rows[0]?.name) await db.query("delete from public.palm_experiment_breakdown_daily where day < current_date - 89");
    }
  };
}

export function registerPalmExperiment(app: FastifyInstance, repo: PalmExperimentRepo) {
  let windowStart = Date.now();
  let received = 0;
  app.post("/api/experiments/palm", { bodyLimit: 1024 }, async (request, reply) => {
    const parsed = palmCounts.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_input" });
    const now = Date.now();
    if (now - windowStart >= 60_000) { windowStart = now; received = 0; }
    if (received >= 60) return reply.code(429).send({ error: "too_many_requests" });
    received++;
    await repo.add(parsed.data);
    return reply.code(204).send();
  });
}
