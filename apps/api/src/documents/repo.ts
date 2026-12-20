import { createHash, randomUUID } from "node:crypto";
import { DOCUMENT_SPACE_BYTES, type DocumentItem, ydocDocumentIds } from "@ink/schemas";
import * as Y from "yjs";
import type pg from "pg";
import type { DocumentStore } from "./store.js";

function storedDocumentIds(state: Buffer) {
  if (!state.length) return [];
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, state);
    return ydocDocumentIds(doc);
  } finally {
    doc.destroy();
  }
}

export function pgDocumentsRepo(db: pg.Pool, store: DocumentStore, capacity = DOCUMENT_SPACE_BYTES) {
  async function locked<T>(user: string, action: (client: pg.PoolClient) => Promise<T>, snapshot = false): Promise<T> {
    const client = await db.connect();
    try {
      await client.query(snapshot ? "begin isolation level repeatable read" : "begin");
      // Shares the writer lock with picture uploads and account deletion.
      await client.query("select pg_advisory_xact_lock(hashtextextended($1, 4711))", [user]);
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

  async function usedBytes(client: pg.PoolClient, user: string) {
    const { rows } = await client.query<{ bytes: string }>(
      "select coalesce(sum(bytes), 0) as bytes from document_files where owner_id = $1", [user]
    );
    return Number(rows[0]!.bytes);
  }

  return {
    async list(user: string, includeUses = false) {
      return locked(user, async (client) => {
        const { rows } = await client.query<DocumentItem & { created_at: Date; used_in: number | null }>(
          `select d.id, d.name, d.bytes, d.created_at,
                  case when $2 then (select count(*)::int from pieces p
                    where p.user_id = d.user_id and p.document_ids @> array[d.id]) end as used_in
           from documents d where d.user_id = $1 order by d.created_at desc, d.id`, [user, includeUses]
        );
        const legacyCounts = new Map<string, number>();
        if (includeUses && rows.length) {
          const older = await client.query<{ ydoc: Buffer }>(
            "select ydoc from pieces where user_id = $1 and document_ids is null", [user]
          );
          for (const { ydoc } of older.rows) {
            for (const id of storedDocumentIds(ydoc)) legacyCounts.set(id, (legacyCounts.get(id) ?? 0) + 1);
          }
        }
        const items = rows.map(({ created_at, used_in, ...item }) => ({
          ...item,
          createdAt: created_at.toISOString(),
          ...(used_in === null ? {} : { usedIn: used_in + (legacyCounts.get(item.id) ?? 0) })
        }));
        return { items, usedBytes: await usedBytes(client, user) };
      }, includeUses);
    },
    async save(user: string, id: string, name: string, body: Buffer) {
      const digest = createHash("sha256").update(body).digest("hex");
      const key = randomUUID();
      const existing = async (client: pg.PoolClient) => {
        const { rows } = await client.query<{ digest: string; name: string }>(
          "select digest, name from documents where user_id = $1 and id = $2", [user, id]
        );
        const current = rows[0];
        return current && (current.digest === digest && current.name === name ? "saved" : "conflict");
      };
      const reserved = await locked(user, async (client) => {
        if (!(await client.query("select 1 from auth.users where id = $1", [user])).rowCount) return "missing";
        const current = await existing(client);
        if (current) return current;
        if (await usedBytes(client, user) + body.length > capacity) return "full";
        await client.query("insert into document_files (owner_id, key, bytes) values ($1, $2, $3)", [user, key, body.length]);
        return "reserved";
      });
      if (reserved !== "reserved") return reserved;
      return locked(user, async (client) => {
        const account = await client.query("select 1 from auth.users where id = $1", [user]);
        const candidate = await client.query(
          "select 1 from document_files where owner_id = $1 and key = $2 and reclaim_after > now()", [user, key]
        );
        if (!account.rowCount || !candidate.rowCount) return "missing";
        const current = await existing(client);
        if (current) {
          await client.query("delete from document_files where owner_id = $1 and key = $2", [user, key]);
          return current;
        }
        await store.put(user, key, body);
        await client.query(
          "insert into documents (user_id, id, name, bytes, digest, storage_key) values ($1, $2, $3, $4, $5, $6)",
          [user, id, name, body.length, digest, key]
        );
        // A published file can be reclaimed as soon as its metadata disappears.
        await client.query("update document_files set reclaim_after = now() where owner_id = $1 and key = $2", [user, key]);
        return "saved";
      });
    },
    async get(user: string, id: string) {
      const { rows } = await db.query<{ storage_key: string }>(
        "select storage_key from documents where user_id = $1 and id = $2", [user, id]
      );
      return rows[0] ? store.get(user, rows[0].storage_key) : null;
    },
    async uses(user: string, id: string) {
      const { rows } = await db.query<{ id: string; title: string | null; text: string; legacy: Buffer | null }>(
        `select p.id, p.title, p.text, case when p.document_ids is null then p.ydoc end as legacy
         from documents d join pieces p on p.user_id = d.user_id
         where d.user_id = $1 and d.id = $2
           and (p.document_ids @> array[d.id] or p.document_ids is null)
         order by p.updated_at desc, p.id`, [user, id]
      );
      return rows.flatMap(({ id: pieceId, title, text, legacy }) => {
        if (legacy && !storedDocumentIds(legacy).includes(id)) return [];
        return [{ id: pieceId, title, firstLine: text.split("\n").find((line) => line.trim()) ?? "" }];
      });
    },
    async remove(user: string, id: string) {
      return locked(user, async (client) => {
        const { rows } = await client.query<{ storage_key: string }>(
          "delete from documents where user_id = $1 and id = $2 returning storage_key", [user, id]
        );
        if (!rows[0]) return false;
        await client.query("update document_files set reclaim_after = now() where owner_id = $1 and key = $2", [user, rows[0].storage_key]);
        return true;
      });
    },
    async cleanup(owner?: string) {
      const { rows } = await db.query<{ owner_id: string; key: string }>(
        `select f.owner_id, f.key from document_files f
         where f.reclaim_after <= now() and f.retry_after <= now()
           and ($1::uuid is null or f.owner_id = $1)
           and not exists (select 1 from documents d where d.user_id = f.owner_id and d.storage_key = f.key)
         order by f.reclaim_after limit 100`, [owner ?? null]
      );
      let failures = 0;
      for (const { owner_id: user, key } of rows) {
        await locked(user, async (client) => {
          const pending = await client.query(
            "select 1 from document_files f where f.owner_id = $1 and f.key = $2 and f.reclaim_after <= now() and f.retry_after <= now() and not exists (select 1 from documents where user_id = $1 and storage_key = $2)", [user, key]
          );
          if (!pending.rowCount) return;
          try {
            await store.deleteKey(user, key);
          } catch {
            failures++;
            await client.query(
              "update document_files set retry_after = now() + interval '5 minutes' where owner_id = $1 and key = $2", [user, key]
            );
            return;
          }
          await client.query("delete from document_files where owner_id = $1 and key = $2", [user, key]);
        });
      }
      return failures;
    }
  };
}

export type DocumentsRepo = ReturnType<typeof pgDocumentsRepo>;
