import type pg from "pg";

/** What the worker needs to know about a piece. The worker acts for the system, so it names the piece's own writer. */
export type EmbeddableRow = { userId: string; title: string | null; text: string; includeInMemory: boolean; storedHash: string | null; storedModel?: string | null; status?: string; sourceRevision?: string; sourceUpdatedAt?: string };

export interface EmbeddingsRepo {
  /** Null when the piece no longer exists. */
  load(pieceId: string): Promise<EmbeddableRow | null>;
  save(pieceId: string, userId: string, model: string, vector: number[], hash: string, sourceUpdatedAt?: string, sourceRevision?: string): Promise<boolean>;
  remove(pieceId: string, sourceRevision?: string): Promise<void>;
  /** Marks a vector as checked against the current text, without changing it. */
  touch(pieceId: string, sourceUpdatedAt?: string): Promise<void>;
  /** Pieces without a current vector, oldest edits first. */
  findStale(limit: number): Promise<string[]>;
  /** Every piece that should have a vector, newest first. */
  findAll(): Promise<string[]>;
}

export function pgEmbeddingsRepo(db: pg.Pool): EmbeddingsRepo {
  return {
    async load(pieceId) {
      const { rows } = await db.query<{ user_id: string; title: string | null; text: string; status: string; include_in_memory: boolean; text_hash: string | null; model: string | null; source_revision: string; source_updated_at: string }>(
        `select p.user_id, p.title, p.text, p.status, p.include_in_memory, e.text_hash, e.model,
                p.memory_revision::text as source_revision, p.memory_changed_at::text as source_updated_at
           from pieces p left join piece_embeddings e on e.piece_id = p.id
          where p.id = $1`,
        [pieceId]
      );
      const row = rows[0];
      return row ? { userId: row.user_id, title: row.title, text: row.text, status: row.status, includeInMemory: row.include_in_memory, storedHash: row.text_hash, storedModel: row.model, sourceRevision: row.source_revision, sourceUpdatedAt: row.source_updated_at } : null;
    },
    async save(pieceId, userId, model, vector, hash, sourceUpdatedAt, sourceRevision) {
      const result = await db.query(
        `with current_piece as (
           select id, user_id from pieces
            where id = $1 and user_id = $2 and include_in_memory
              and memory_changed_at = $6::timestamptz
              and memory_revision = $7::bigint
            for update
         )
         insert into piece_embeddings (piece_id, user_id, model, embedding, text_hash, embedded_at)
         select id, user_id, $3, $4::extensions.vector, $5, p.updated_at from current_piece c
         join pieces p using (id, user_id)
         on conflict (piece_id) do update
            set model = excluded.model, embedding = excluded.embedding, text_hash = excluded.text_hash, embedded_at = excluded.embedded_at`,
        [pieceId, userId, model, JSON.stringify(vector), hash, sourceUpdatedAt ?? null, sourceRevision ?? null]
      );
      return (result.rowCount ?? 0) > 0;
    },
    async remove(pieceId, sourceRevision) {
      await db.query(
        `with current_piece as materialized (
           select id, user_id, memory_revision from pieces
           where id = $1 and memory_revision = $2::bigint for update
         ), removed as (
           delete from piece_embeddings e using current_piece p where e.piece_id = p.id
         )
         insert into piece_embedding_checks (piece_id, user_id, source_revision)
         select id, user_id, memory_revision from current_piece
         on conflict (piece_id) do update set source_revision = excluded.source_revision`,
        [pieceId, sourceRevision ?? null]
      );
    },
    async touch(pieceId, sourceUpdatedAt) {
      await db.query(
        `update piece_embeddings e set embedded_at = p.updated_at from pieces p
         where e.piece_id = $1 and p.id = e.piece_id and p.include_in_memory
           and p.memory_changed_at = $2::timestamptz`,
        [pieceId, sourceUpdatedAt ?? null]
      );
    },
    async findAll() {
      const { rows } = await db.query<{ id: string }>(
        "select id from pieces where include_in_memory and btrim(text) <> '' order by updated_at desc"
      );
      return rows.map((r) => r.id);
    },
    async findStale(limit) {
      const { rows } = await db.query<{ id: string }>(
        `select p.id
           from pieces p left join piece_embeddings e on e.piece_id = p.id
           left join piece_embedding_checks c on c.piece_id = p.id and c.source_revision = p.memory_revision
           where p.include_in_memory and btrim(p.text) <> '' and c.piece_id is null
             and (e.piece_id is null or p.updated_at > e.embedded_at)
           order by p.updated_at asc, p.id asc
          limit $1`,
        [limit]
      );
      return rows.map((r) => r.id);
    }
  };
}
