import { PgBoss } from "pg-boss";
import type pg from "pg";
import { embedPiece, type EmbedOutcome } from "./embed-piece.js";
import type { EmbeddingProvider } from "./provider.js";
import type { EmbeddingsRepo } from "./repo.js";
import { admitEmbedding, boundedAdmissions, embeddingJobDatabase, withEmbeddingWorker, EMBEDDING_QUEUE as QUEUE } from "./admission.js";

// A piece is embedded once it has been quiet this long, so a burst of saves makes one job.
const QUIET_SECONDS = 30;

/** A pending job can predate later saves; check the latest revision before starting inference. */
export function isStillBeingEdited(updatedAt: string | undefined, quietSeconds: number, now = Date.now()): boolean {
  if (!updatedAt) return true;
  const updated = Date.parse(updatedAt);
  return !Number.isFinite(updated) || now - updated < quietSeconds * 1000;
}

/** Asks for a piece to be embedded in the background. Never throws: a save must not fail because of this. */
export interface EmbeddingQueue {
  enqueue(pieceId: string): Promise<void>;
  stop(): Promise<void>;
  pendingCount?(): Promise<number | null>;
}

const SWEEP_EVERY_MS = 15 * 60 * 1000;
const SWEEP_LIMIT = 50;

/** Queues pieces that lost their job (for example during a long outage). Returns how many it queued. */
export async function sweepStale(repo: EmbeddingsRepo, enqueue: (pieceId: string) => Promise<void>, limit = SWEEP_LIMIT): Promise<number> {
  const ids = await repo.findStale(limit);
  for (const id of ids) await enqueue(id);
  return ids.length;
}

/** Runs at most one sweep per process at a time. */
export function singleSweep(sweep: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null;
  return () => {
    if (running) return running;
    running = Promise.resolve().then(sweep).finally(() => { running = null; });
    return running;
  };
}

export const noEmbeddingQueue: EmbeddingQueue = { enqueue: async () => {}, stop: async () => {}, pendingCount: async () => null };

export type PieceIndexer = { processPiece(pieceId: string, quietSeconds?: number): Promise<EmbedOutcome>; findStale(limit: number): Promise<string[]> };

export async function startEmbeddingQueue(
  pool: pg.Pool,
  repo: EmbeddingsRepo,
  provider: EmbeddingProvider | PieceIndexer,
  log: { warn: (message: string) => void },
  quietSeconds = QUIET_SECONDS
): Promise<EmbeddingQueue> {
  const database = embeddingJobDatabase(pool);
  const boss = new PgBoss({ db: database.db });
  boss.on("error", () => log.warn("Embedding queue error."));
  await boss.start();
  await boss.createQueue(QUEUE, { retryLimit: 8, retryDelay: 30, retryBackoff: true, retryDelayMax: 900 });
  const enqueue = boundedAdmissions(async (pieceId: string) => {
    try {
      await admitEmbedding(pool, pieceId, (client) => database.withClient(client, async () => {
        const { rows } = await client.query<{ ready_at: Date }>(
          "select memory_changed_at + $2 * interval '1 second' as ready_at from pieces where id = $1",
          [pieceId, quietSeconds]
        );
        if (!rows[0]) return;
        return boss.send(QUEUE, { pieceId }, {
          singletonKey: pieceId,
          startAfter: rows[0].ready_at,
          db: { executeSql: (text, values) => client.query(text, values as unknown[]) }
        });
      }));
    } catch {
      log.warn("Could not queue embedding.");
    }
  });
  await boss.work<{ pieceId: string }>(QUEUE, { batchSize: 1, localConcurrency: 1 }, async (jobs) => {
    try {
      for (const job of jobs) await withEmbeddingWorker(pool, async () => {
        const outcome = "processPiece" in provider ? await provider.processPiece(job.data.pieceId, quietSeconds) : await embedPiece(repo, provider, job.data.pieceId, { quietSeconds });
        if (outcome === "deferred" || outcome === "stale") {
          await enqueue(job.data.pieceId);
          return;
        }
      });
    } catch {
      throw new Error("Embedding work failed.");
    }
  });
  // Every so often, pick up pieces whose job was dropped. Quiet when nothing is missing.
  const sweep = singleSweep(() => sweepStale("processPiece" in provider ? { ...repo, findStale: provider.findStale } : repo, enqueue).then(() => {}).catch(() => log.warn("Embedding sweep failed.")));
  const timer = setInterval(() => void sweep(), SWEEP_EVERY_MS);
  timer.unref();
  void sweep();
  return {
    enqueue,
    pendingCount: async () => {
      try {
        const queue = await boss.getQueue(QUEUE);
        return queue ? queue.queuedCount + queue.activeCount : 0;
      } catch {
        return null;
      }
    },
    stop: async () => {
      clearInterval(timer);
      await boss.stop({ graceful: true });
    }
  };
}
