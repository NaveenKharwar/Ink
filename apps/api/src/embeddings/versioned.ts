import type pg from "pg";
import { configurationId, type EmbeddingConfiguration, unitVector } from "./configuration.js";
import { memoryEligible } from "./eligibility.js";
import { textHash } from "./hash.js";
import { exactPassage, type SourceSpan } from "./passages.js";
import type { TaskEmbeddingProvider } from "./task-provider.js";
import { withEmbeddingWorker } from "./admission.js";

export type IndexedPassage = SourceSpan & { task: "document" | "memory"; vector: number[] };
export type SemanticSource = { id: string; userId: string; revision: string; title: string | null; text: string; status: string; includeInMemory: boolean; changedAt: string };
export type Evidence = SourceSpan & { pieceId: string; revision: string; text: string; similarity: number };
export type SearchSpike = { minimum: number; zScore: number; minPieces: number };

export function pgVersionedEmbeddings(pool: pg.Pool, configuration: EmbeddingConfiguration) {
  configuration = Object.freeze({ ...configuration });
  const id = configurationId(configuration);
  return {
    configurationId: id,
    async load(pieceId: string): Promise<SemanticSource | null> {
      const { rows } = await pool.query(
        `select id, user_id, memory_revision::text as revision, title, text, status, include_in_memory,
                memory_changed_at::text as changed_at from pieces where id = $1`, [pieceId]
      );
      const row = rows[0];
      return row ? { id: row.id, userId: row.user_id, revision: row.revision, title: row.title, text: row.text, status: row.status, includeInMemory: row.include_in_memory, changedAt: row.changed_at } : null;
    },
    async isCurrent(userId: string, pieceId: string, revision: string): Promise<boolean> {
      return !!(await pool.query("select 1 from pieces where user_id = $1 and id = $2 and include_in_memory and memory_revision = $3::bigint", [userId, pieceId, revision])).rowCount;
    },
    async indexed(pieceId: string, revision: string): Promise<boolean> {
      return !!(await pool.query(
        "select 1 from piece_semantic_indexes where piece_id = $1 and configuration_id = $2 and source_revision = $3::bigint and state in ('ready', 'ineligible')", [pieceId, id, revision]
      )).rowCount;
    },
    withWorker: <T>(run: () => Promise<T>) => withEmbeddingWorker(pool, run),
    async register(): Promise<void> {
      const result = await pool.query(
        `insert into embedding_configurations (id, configuration) values ($1, $2::jsonb)
         on conflict (id) do update set configuration = embedding_configurations.configuration
         where embedding_configurations.configuration = excluded.configuration returning id`,
        [id, JSON.stringify(configuration)]
      );
      if (!result.rowCount) throw new Error("Embedding configuration conflict.");
    },
    async pending(limit = 20, quietSeconds = 30): Promise<SemanticSource[]> {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error("Invalid backfill limit.");
      const { rows } = await pool.query<{
        id: string; user_id: string; revision: string; title: string | null; text: string; status: string; include_in_memory: boolean; changed_at: string;
      }>(
        `select id, user_id, revision, title, text, status, include_in_memory, changed_at from (
           select p.id, p.user_id, p.memory_revision::text as revision, p.title, p.text, p.status,
                  p.include_in_memory, p.memory_changed_at::text as changed_at, p.memory_changed_at,
                  row_number() over (partition by p.user_id order by p.memory_changed_at, p.id) as writer_turn
           from pieces p left join piece_semantic_indexes i
             on i.piece_id = p.id and i.configuration_id = $1 and i.source_revision = p.memory_revision
           where p.include_in_memory and btrim(p.text) <> ''
             and (i.piece_id is null or (i.state = 'failed' and i.retry_after <= clock_timestamp()))
             and p.memory_changed_at <= clock_timestamp() - $3 * interval '1 second'
         ) pending order by writer_turn, memory_changed_at, id limit $2`,
        [id, limit, quietSeconds]
      );
      return rows.map((row) => ({
        id: row.id, userId: row.user_id, revision: row.revision, title: row.title, text: row.text,
        status: row.status, includeInMemory: row.include_in_memory, changedAt: row.changed_at
      }));
    },
    async failed(source: SemanticSource): Promise<void> {
      await pool.query(
        `with current_piece as materialized (
           select id, user_id, memory_revision from pieces where id = $1 and user_id = $2
             and include_in_memory and memory_revision = $3::bigint for update
         )
         insert into piece_semantic_indexes (piece_id, user_id, configuration_id, source_revision, source_hash, state, retry_count, retry_after)
         select id, user_id, $4, memory_revision, '', 'failed', 1, clock_timestamp() + interval '30 seconds' from current_piece
         on conflict (piece_id, configuration_id) do update
           set state = 'failed', retry_count = least(8, piece_semantic_indexes.retry_count + 1),
               retry_after = clock_timestamp() + least(900, 30 * power(2, piece_semantic_indexes.retry_count)) * interval '1 second'
         where piece_semantic_indexes.state = 'failed' and piece_semantic_indexes.source_revision = excluded.source_revision`,
        [source.id, source.userId, source.revision, id]
      );
    },
    async publish(source: SemanticSource, passages: IndexedPassage[], quietSeconds = 30): Promise<boolean> {
      const eligible = memoryEligible(source);
      if (passages.length > configuration.maxPassages * 2
        || passages.filter((p) => p.task === "document").length > configuration.maxPassages
        || passages.filter((p) => p.task === "memory").length > configuration.maxPassages
        || (!eligible && passages.length)
        || (eligible && (!passages.some((p) => p.task === "document") || !passages.some((p) => p.task === "memory")))
        || passages.some((p) => !["document", "memory"].includes(p.task) || !unitVector(p.vector) || exactPassage(source.text, p) === null)) {
        throw new Error("Invalid passage publication.");
      }
      const client = await pool.connect();
      try {
        await client.query("begin");
        const current = await client.query<{ title: string | null; text: string; status: string }>(
          `select title, text, status from pieces where id = $1 and user_id = $2 and include_in_memory
           and memory_revision = $3::bigint
           and memory_changed_at <= clock_timestamp() - $4 * interval '1 second' for update`,
          [source.id, source.userId, source.revision, quietSeconds]
        );
        const row = current.rows[0];
        if (!row || row.title !== source.title || row.text !== source.text || row.status !== source.status) {
          await client.query("rollback");
          return false;
        }
        await client.query("delete from piece_semantic_indexes where piece_id = $1 and configuration_id = $2", [source.id, id]);
        await client.query(
          `insert into piece_semantic_indexes (piece_id, user_id, configuration_id, source_revision, source_hash, state)
           values ($1, $2, $3, $4, $5, $6)`,
          [source.id, source.userId, id, source.revision, textHash(JSON.stringify([source.title, source.text])), eligible ? "ready" : "ineligible"]
        );
        for (const [ordinal, passage] of passages.entries()) {
          await client.query(
            `insert into piece_semantic_passages (piece_id, user_id, configuration_id, task, ordinal, start_offset, end_offset, embedding)
             values ($1, $2, $3, $4, $5, $6, $7, $8::extensions.vector)`,
            [source.id, source.userId, id, passage.task, ordinal, passage.start, passage.end, JSON.stringify(passage.vector)]
          );
        }
        await client.query("commit");
        return true;
      } catch (error) {
        await client.query("rollback").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    async search(userId: string, query: number[], minimum: number, limit = 20, spike?: SearchSpike): Promise<Evidence[]> {
      if (!unitVector(query) || !Number.isFinite(minimum) || minimum < -1 || minimum > 1
        || !Number.isSafeInteger(limit) || limit < 1 || limit > 100
        || (spike && (!Number.isFinite(spike.minimum) || spike.minimum < -1 || spike.minimum > 1
          || !Number.isFinite(spike.zScore) || spike.zScore <= 0
          || !Number.isSafeInteger(spike.minPieces) || spike.minPieces < 2))) throw new Error("Invalid semantic query.");
      const { rows } = await pool.query<{ piece_id: string; revision: string; text: string; start_offset: number; end_offset: number; similarity: number }>(
        `with best as (
           select distinct on (v.piece_id) v.piece_id, p.memory_revision::text as revision, p.text,
                  v.start_offset, v.end_offset, 1 - (v.embedding operator(extensions.<=>) $3::extensions.vector) as similarity
           from piece_semantic_passages v
           join piece_semantic_indexes i on i.piece_id = v.piece_id and i.user_id = v.user_id and i.configuration_id = v.configuration_id
           join pieces p on p.id = i.piece_id and p.user_id = i.user_id
           where v.user_id = $1 and v.configuration_id = $2 and v.task = 'document'
             and p.include_in_memory and i.state = 'ready' and i.source_revision = p.memory_revision
           order by v.piece_id, similarity desc, v.ordinal
         ),
         stats as (
           select count(*)::int as n, avg(similarity) as mean, nullif(stddev_pop(similarity), 0) as sd from best
         )
         select b.piece_id, b.revision, b.text, b.start_offset, b.end_offset, b.similarity
         from best b cross join stats s
         where b.similarity >= $4
            or ($6::double precision is not null and s.n >= $8 and b.similarity >= $6 and s.sd is not null and (b.similarity - s.mean) / s.sd >= $7)
         order by b.similarity desc, b.piece_id
         limit $5`,
        [userId, id, JSON.stringify(query), minimum, limit, spike?.minimum ?? null, spike?.zScore ?? null, spike?.minPieces ?? null]
      );
      return rows.flatMap((row) => {
        const span = { start: row.start_offset, end: row.end_offset };
        const text = exactPassage(row.text, span);
        return text === null ? [] : [{ ...span, pieceId: row.piece_id, revision: row.revision, text, similarity: row.similarity }];
      });
    }
  };
}

export async function prepareVersionedBatch(
  repo: ReturnType<typeof pgVersionedEmbeddings>,
  provider: TaskEmbeddingProvider,
  limit = 20,
  signal?: AbortSignal
) {
  if (provider.configurationId !== repo.configurationId) throw new Error("Embedding configuration mismatch.");
  return repo.withWorker(async () => {
    await repo.register();
    const sources = await repo.pending(limit);
    const result = { published: 0, stale: 0, failed: 0 };
    for (const source of sources) {
      if (signal?.aborted) break;
      try {
        const passages = memoryEligible(source) ? await provider.passages(source.text, source.title, signal) : [];
        if (signal?.aborted) break;
        if (await repo.publish(source, passages)) result.published++;
        else result.stale++;
      } catch {
        if (signal?.aborted) break;
        await repo.failed(source);
        result.failed++;
      }
    }
    return result;
  });
}
