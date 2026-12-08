import { randomUUID } from "node:crypto";
import type { PictureSummary } from "@ink/schemas";
import type pg from "pg";
import { isLoose, searchText } from "../pieces/fold.js";
import { withoutPicture } from "../pieces/merge.js";
import type { PictureType } from "./store.js";

export type PictureUse = { id: string; title: string | null; text: string };

/** The list of each writer's pictures (the bytes are in the PictureStore). Every query names the writer. */
export interface PicturesRepo {
  add(userId: string, id: string, picture: { type: PictureType; bytes: number; preview: string | null }): Promise<void>;
  save(userId: string, id: string, size: "full" | "small", picture: { type: PictureType; bytes: number; preview: string | null }, upload: (key: string) => Promise<void>): Promise<"saved" | "missing" | "full">;
  key(userId: string, id: string, size: "full" | "small"): Promise<string | null>;
  cleanup(store: { deleteKey(userId: string, key: string): Promise<void> }, olderThan?: Date): Promise<number>;
  deleteAccount(userId: string, action: () => Promise<void>): Promise<void>;
  list(userId: string): Promise<PictureSummary[]>;
  /** The writer's pieces that use the picture (cover or text), newest first. */
  uses(userId: string, id: string): Promise<PictureUse[]>;
  /** Takes the picture out of its pieces and queues its files for cleanup. */
  remove(userId: string, id: string): Promise<boolean>;
}

export const PICTURE_LIST_LIMIT = 2000;
export const PICTURE_SPACE_BYTES = 200 * 1024 * 1024;
export const SMALL_SPACE_BYTES = 40 * 1024 * 1024;

type Row = { id: string; type: PictureType; bytes: number; preview: string | null; used_in: number; created_at: Date };

export function pgPicturesRepo(db: pg.Pool, smallSpaceBytes = SMALL_SPACE_BYTES): PicturesRepo {
  async function locked<T>(userId: string, action: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await db.connect();
    try {
      await client.query("begin");
      await client.query("select pg_advisory_xact_lock(hashtextextended($1, 4711))", [userId]);
      const result = await action(client);
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
  const track = (client: pg.PoolClient, userId: string, id: string, key: string) =>
    client.query("insert into picture_files (owner_id, picture_id, key) values ($1, $2, $3) on conflict do nothing", [userId, id, key]);
  return {
    async add(userId, id, picture) {
      // A retried upload of the same picture just updates its row.
      await db.query(
        `insert into pictures (user_id, id, type, bytes, preview) values ($1, $2, $3, $4, $5)
         on conflict (user_id, id) do update set type = excluded.type, bytes = excluded.bytes, preview = excluded.preview`,
        [userId, id, picture.type, picture.bytes, picture.preview]
      );
    },
    async save(userId, id, size, picture, upload) {
      const key = `${id}-${size}-${randomUUID()}`;
      // A durable candidate exists before storage can accept bytes, including if this process dies.
      await db.query("insert into picture_files (owner_id, picture_id, key) values ($1, $2, $3)", [userId, id, key]);
      return locked(userId, async (client) => {
        const candidate = await client.query("select 1 from picture_files where owner_id = $1 and key = $2", [userId, key]);
        if (!candidate.rowCount) throw new Error("The picture upload expired before it started");
        const account = await client.query("select 1 from auth.users where id = $1 for update", [userId]);
        if (!account.rowCount) return "missing";
        const current = await client.query<{ full_key: string | null; small_key: string | null }>(
          "select full_key, small_key from pictures where user_id = $1 and id = $2", [userId, id]
        );
        if (size === "small" && !current.rowCount) return "missing";
        if (size === "full") {
          const other = await client.query<{ bytes: string }>(
            "select coalesce(sum(bytes), 0) as bytes from pictures where user_id = $1 and id <> $2", [userId, id]
          );
          if (Number(other.rows[0]?.bytes ?? 0) + picture.bytes > PICTURE_SPACE_BYTES) return "full";
        } else {
          const other = await client.query<{ bytes: string; unknown: string }>(
            `select coalesce(sum(case when o.metadata->>'size' ~ '^[0-9]+$' then (o.metadata->>'size')::bigint end), 0) as bytes,
                    count(*) filter (where (o.id is null and p.small_key is not null) or
                      (o.id is not null and (o.metadata->>'size' is null or o.metadata->>'size' !~ '^[0-9]+$'))) as unknown
             from pictures p left join storage.objects o
               on o.bucket_id = 'pictures' and o.name = p.user_id::text || '/' || coalesce(p.small_key, p.id::text || '-small')
             where p.user_id = $1 and p.id <> $2`, [userId, id]
          );
          if (Number(other.rows[0]?.unknown ?? 0) > 0) throw new Error("Picture size is unavailable");
          if (Number(other.rows[0]?.bytes ?? 0) + picture.bytes > smallSpaceBytes) return "full";
        }
        await upload(key);
        const previous = current.rows[0];
        if (previous) {
          const old = size === "full" ? previous.full_key ?? id : previous.small_key ?? `${id}-small`;
          await track(client, userId, id, old);
        }
        if (size === "full") {
          await client.query(
            `insert into pictures (user_id, id, type, bytes, preview, full_key) values ($1, $2, $3, $4, $5, $6)
             on conflict (user_id, id) do update set type = excluded.type, bytes = excluded.bytes,
             preview = excluded.preview, full_key = excluded.full_key`,
            [userId, id, picture.type, picture.bytes, picture.preview, key]
          );
        } else {
          await client.query("update pictures set small_key = $3 where user_id = $1 and id = $2", [userId, id, key]);
        }
        return "saved";
      });
    },
    async key(userId, id, size) {
      const { rows } = await db.query<{ full_key: string | null; small_key: string | null }>(
        "select full_key, small_key from pictures where user_id = $1 and id = $2", [userId, id]
      );
      if (!rows.length) return null;
      return size === "full" ? rows[0]!.full_key ?? id : rows[0]!.small_key ?? `${id}-small`;
    },
    async cleanup(store, olderThan = new Date(Date.now() - 24 * 60 * 60 * 1000)) {
      const candidates = await db.query<{ owner_id: string; picture_id: string; key: string }>(
        `select f.owner_id, f.picture_id, f.key from picture_files f
         left join pictures p on p.user_id = f.owner_id and p.id = f.picture_id
         where f.created_at < $1 and (p.id is null or
           (f.key <> coalesce(p.full_key, p.id::text) and f.key <> coalesce(p.small_key, p.id::text || '-small')))
         order by f.created_at limit 100`, [olderThan]
      );
      let removed = 0;
      for (const row of candidates.rows) {
        await locked(row.owner_id, async (client) => {
          const active = await client.query(
            `select 1 from pictures where user_id = $1 and id = $2
             and (coalesce(full_key, id::text) = $3 or coalesce(small_key, id::text || '-small') = $3)`,
            [row.owner_id, row.picture_id, row.key]
          );
          if (active.rowCount) return;
          // The row is retained if storage fails. A later sweep retries it.
          await store.deleteKey(row.owner_id, row.key);
          await client.query("delete from picture_files where owner_id = $1 and key = $2", [row.owner_id, row.key]);
          removed++;
        });
      }
      return removed;
    },
    async deleteAccount(userId, action) {
      await locked(userId, async (client) => {
        const exists = await client.query("select 1 from auth.users where id = $1", [userId]);
        if (exists.rowCount) await action();
      });
    },


    async list(userId) {
      const { rows } = await db.query<Row>(
        `select p.id, p.type, p.bytes, p.preview, p.created_at,
                (select count(*)::int from pieces pc where pc.user_id = $1 and p.id = any(pc.picture_ids)) as used_in
         from pictures p
         where p.user_id = $1
         order by p.created_at desc, p.id desc
         limit $2`,
        [userId, PICTURE_LIST_LIMIT]
      );
      return rows.map((row) => ({
        id: row.id,
        type: row.type,
        bytes: row.bytes,
        preview: row.preview,
        usedIn: row.used_in,
        createdAt: row.created_at.toISOString()
      }));
    },

    async uses(userId, id) {
      const { rows } = await db.query<PictureUse>(
        `select id, title, left(text, 300) as text from pieces
         where user_id = $1 and $2::uuid = any(picture_ids)
         order by updated_at desc`,
        [userId, id]
      );
      return rows;
    },

    async remove(userId, id) {
      return locked(userId, async (client) => {
        const current = await client.query<{ full_key: string | null; small_key: string | null }>(
          "select full_key, small_key from pictures where user_id = $1 and id = $2", [userId, id]
        );
        if (!current.rowCount) return false;
        await track(client, userId, id, current.rows[0]!.full_key ?? id);
        await track(client, userId, id, current.rows[0]!.small_key ?? `${id}-small`);
        const { rows } = await client.query<{ id: string; ydoc: Buffer }>(
          `select id, ydoc from pieces where user_id = $1 and $2::uuid = any(picture_ids) for update`,
          [userId, id]
        );
        for (const piece of rows) {
          const merged = withoutPicture(piece.ydoc, id);
          if (!merged) continue;
          await client.query(
            `update pieces set ydoc = $3, content = $4::jsonb, text = $5, title = $6, language = $7, style = $8,
               search_text = $9, picture_ids = $10::uuid[]
             where id = $1 and user_id = $2`,
            [
              piece.id,
              userId,
              Buffer.from(merged.state),
              JSON.stringify(merged.content),
              merged.text,
              merged.meta.title,
              merged.meta.language,
              merged.meta.style,
              searchText(merged.meta.title, merged.text, isLoose(merged.meta.language)),
              merged.pictureIds
            ]
          );
        }
        const deleted = await client.query("delete from pictures where user_id = $1 and id = $2", [userId, id]);
        if ((deleted.rowCount ?? 0) === 0) return false;
        return true;
      });
    }
  };
}

/** Kept in memory, for tests. `uses` holds which pieces use which picture ("userId/pictureId"). */
export function memoryPicturesRepo(uses = new Map<string, PictureUse[]>()): PicturesRepo {
  const rows = new Map<string, PictureSummary & { userId: string; fullKey: string; smallKey: string | null; smallBytes: number }>();
  const files = new Map<string, { userId: string; id: string; createdAt: Date }>();
  const gates = new Map<string, Promise<void>>();
  async function locked<T>(userId: string, action: () => Promise<T>): Promise<T> {
    const previous = gates.get(userId) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => { release = resolve; });
    gates.set(userId, next);
    await previous;
    try {
      return await action();
    } finally {
      release();
      if (gates.get(userId) === next) gates.delete(userId);
    }
  }
  let clock = Date.parse("2026-09-30T10:00:00.000Z");
  return {
    async add(userId, id, picture) {
      const key = `${userId}/${id}`;
      const createdAt = rows.get(key)?.createdAt ?? new Date((clock += 1000)).toISOString();
      rows.set(key, { userId, id, type: picture.type, bytes: picture.bytes, preview: picture.preview, createdAt, fullKey: rows.get(key)?.fullKey ?? id, smallKey: rows.get(key)?.smallKey ?? null, smallBytes: rows.get(key)?.smallBytes ?? 0 });
    },
    async save(userId, id, size, picture, upload) {
      const key = `${id}-${size}-${randomUUID()}`;
      files.set(`${userId}/${key}`, { userId, id, createdAt: new Date() });
      return locked(userId, async () => {
        const row = rows.get(`${userId}/${id}`);
        if (size === "small" && !row) return "missing";
        const other = [...rows.values()].filter((r) => r.userId === userId && r.id !== id).reduce((sum, r) => sum + r.bytes, 0);
        if (size === "full" && other + picture.bytes > PICTURE_SPACE_BYTES) return "full";
        const otherSmall = [...rows.values()].filter((r) => r.userId === userId && r.id !== id).reduce((sum, r) => sum + r.smallBytes, 0);
        if (size === "small" && otherSmall + picture.bytes > SMALL_SPACE_BYTES) return "full";
        await upload(key);
        if (size === "full") {
          await this.add(userId, id, picture);
          rows.get(`${userId}/${id}`)!.fullKey = key;
        } else {
          row!.smallKey = key;
          row!.smallBytes = picture.bytes;
        }
        return "saved";
      });
    },
    async key(userId, id, size) {
      const row = rows.get(`${userId}/${id}`);
      return row ? (size === "full" ? row.fullKey : row.smallKey ?? `${id}-small`) : null;
    },
    async cleanup(store, olderThan = new Date(Date.now() - 24 * 60 * 60 * 1000)) {
      let removed = 0;
      for (const [entry, file] of files) {
        if (file.createdAt >= olderThan) continue;
        await locked(file.userId, async () => {
          const row = rows.get(`${file.userId}/${file.id}`);
          if (row?.fullKey === entry.slice(file.userId.length + 1) || row?.smallKey === entry.slice(file.userId.length + 1)) return;
          await store.deleteKey(file.userId, entry.slice(file.userId.length + 1));
          files.delete(entry);
          removed++;
        });
      }
      return removed;
    },
    async deleteAccount(userId, action) { await locked(userId, action); },
    async list(userId) {
      return [...rows.values()]
        .filter((row) => row.userId === userId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(({ userId: _u, fullKey: _f, smallKey: _s, smallBytes: _b, ...row }) => ({
          ...row,
          usedIn: (uses.get(`${userId}/${row.id}`) ?? []).length
        }));
    },
    async uses(userId, id) {
      return uses.get(`${userId}/${id}`) ?? [];
    },
    async remove(userId, id) {
      return locked(userId, async () => {
        const key = `${userId}/${id}`;
        if (!rows.has(key) && !uses.has(key)) return false;
        rows.delete(key);
        uses.delete(key);
        return true;
      });
    }
  };
}
