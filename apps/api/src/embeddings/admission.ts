import type pg from "pg";
import { AsyncLocalStorage } from "node:async_hooks";

export const MAX_EMBEDDING_JOBS = 500;
export const EMBEDDING_QUEUE = "embed-piece";

export type Admission = "queued" | "duplicate" | "full";

/** Only one background embedding executes across API processes, including legacy jobs. */
export async function withEmbeddingWorker<T>(pool: pg.Pool, run: () => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let locked = false;
  let discard = true;
  try {
    await client.query("select pg_advisory_lock(614927, 2)");
    locked = true;
    discard = false;
    return await run();
  } finally {
    try {
      if (locked) await client.query("select pg_advisory_unlock(614927, 2)");
    } catch (err) {
      discard = true;
      throw err;
    } finally {
      client.release(discard);
    }
  }
}

/** Bounds pending admission promises; the database sweep recovers work skipped at capacity. */
export function boundedAdmissions(action: (pieceId: string) => Promise<void>, max = MAX_EMBEDDING_JOBS) {
  const pending = new Set<string>();
  return async (pieceId: string): Promise<void> => {
    if (pending.has(pieceId) || pending.size >= max) return;
    pending.add(pieceId);
    try {
      await action(pieceId);
    } finally {
      pending.delete(pieceId);
    }
  };
}

/** Queue metadata reads and job inserts share the admission transaction's connection. */
export function embeddingJobDatabase(pool: pg.Pool) {
  const context = new AsyncLocalStorage<pg.PoolClient>();
  return {
    db: {
      executeSql: (text: string, values?: unknown[]) => (context.getStore() ?? pool).query(text, values)
    },
    withClient: <T>(client: pg.PoolClient, action: () => Promise<T>): Promise<T> => context.run(client, action)
  };
}

/**
 * Serializes admission across API processes. The count includes delayed, retrying and active jobs.
 * pg-boss owns the default pgboss.job table; the database tests check this integration.
 */
export async function admitEmbedding(
  pool: pg.Pool,
  pieceId: string,
  send: (client: pg.PoolClient) => Promise<unknown>,
  max = MAX_EMBEDDING_JOBS
): Promise<Admission> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("select pg_advisory_xact_lock(614927, 1)");
    // An active job can have one pending successor for edits made while it runs.
    const { rows } = await client.query<{ duplicate: boolean; outstanding: string }>(
      `select exists (
         select 1 from pgboss.job
          where name = $1 and singleton_key = $2 and state in ('created', 'retry')
       ) as duplicate,
       (select count(*) from pgboss.job where name = $1 and state in ('created', 'retry', 'active')) as outstanding`,
      [EMBEDDING_QUEUE, pieceId]
    );
    let result: Admission;
    if (rows[0]!.duplicate) result = "duplicate";
    else if (Number(rows[0]!.outstanding) >= max) result = "full";
    else {
      await send(client);
      result = "queued";
    }
    await client.query("commit");
    return result;
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
  }
}
