import type pg from "pg";

/** What the worker needs to know about a piece. The worker acts for the system, so it names the piece's own writer. */
export type EmbeddableRow = { userId: string; title: string | null; text: string; includeInMemory: boolean; storedHash: string | null; sourceUpdatedAt?: string };

export interface EmbeddingsRepo {
  /** Null when the piece no longer exists. */
  load(pieceId: string): Promise<EmbeddableRow | null>;
  save(pieceId: string, userId: string, model: string, vector: number[], hash: string, sourceUpdatedAt?: string): Promise<void>;
  remove(pieceId: string): Promise<void>;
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
      const { rows } = await db.query<{ user_id: string; title: string | null; text: string; include_in_memory: boolean; text_hash: string | null; source_updated_at: string }>(
        `select p.user_id, p.title, p.text, p.include_in_memory, e.text_hash, p.updated_at::text as source_updated_at
           from pieces p left join piece_embeddings e on e.piece_id = p.id
          where p.id = $1`,
        [pieceId]
      );
      const row = rows[0];
      return row ? { userId: row.user_id, title: row.title, text: row.text, includeInMemory: row.include_in_memory, storedHash: row.text_hash, sourceUpdatedAt: row.source_updated_at } : null;
    },
    async save(pieceId, userId, model, vector, hash, sourceUpdatedAt) {
      await db.query(
        `insert into piece_embeddings (piece_id, user_id, model, embedding, text_hash, embedded_at)
         values ($1, $2, $3, $4::extensions.vector, $5, coalesce($6::timestamptz, now()))
         on conflict (piece_id) do update
            set model = excluded.model, embedding = excluded.embedding, text_hash = excluded.text_hash, embedded_at = excluded.embedded_at`,
        [pieceId, userId, model, JSON.stringify(vector), hash, sourceUpdatedAt ?? null]
      );
    },
    async remove(pieceId) {
      await db.query("delete from piece_embeddings where piece_id = $1", [pieceId]);
    },
    async touch(pieceId, sourceUpdatedAt) {
      await db.query("update piece_embeddings set embedded_at = coalesce($2::timestamptz, now()) where piece_id = $1", [pieceId, sourceUpdatedAt ?? null]);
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
          where p.include_in_memory and btrim(p.text) <> ''
             and (e.piece_id is null or p.updated_at > e.embedded_at)
           order by p.updated_at asc, p.id asc
          limit $1`,
        [limit]
      );
      return rows.map((r) => r.id);
    }
  };
}
