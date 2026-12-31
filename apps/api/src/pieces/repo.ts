import {
  versionStudyBlock,
  type Piece,
  type PieceSummary,
  type PieceVersion,
  type UpdatePieceInput,
  type VersionReason,
  type VersionStudyBlock
} from "@ink/schemas";
import type pg from "pg";
import type { SearchWords } from "./fold.js";
import { isLoose, searchText } from "./fold.js";
import { applyRestoredVersion, mergeYdoc } from "./merge.js";
import {
  extractDocPictureIds,
  extractStudyBlocksFromBytes,
  hasVersionableContent,
  selectVersionsToPrune,
  shouldSnapshotOnSync,
  versionContentHash,
  VERSION_CAP
} from "./versions.js";

export type PiecePatch = UpdatePieceInput;
export type SyncRequest = { update: Uint8Array | null; stateVector: Uint8Array };
export type SyncOutcome = { piece: PieceSummary; update: Uint8Array; stateVector: Uint8Array };
export type ListPage = { items: PieceSummary[]; next: { updatedAt: string; id: string } | null };

export interface PiecesRepo {
  /**
   * Merges the writer's changes into the piece (creating it on the first sync) and
   * returns what the writer is missing. Null when the piece is someone else's, or
   * does not exist and there is nothing to create it from.
   */
  sync(userId: string, id: string, request: SyncRequest): Promise<SyncOutcome | null>;
  list(userId: string, options: { limit: number; after?: { updatedAt: string; id: string } }): Promise<ListPage>;
  get(userId: string, id: string): Promise<Piece | null>;
  update(userId: string, id: string, patch: PiecePatch): Promise<Piece | null>;
  /** Saved earlier versions of the writer's piece, newest first. Null when not found or not theirs. */
  listVersions(userId: string, pieceId: string): Promise<PieceVersion[] | null>;
  /** Saves a pre_restore safety snapshot of the writer's live piece. False when not found or not theirs. */
  snapshotVersion(userId: string, pieceId: string): Promise<boolean>;
  /**
   * Snapshots the live piece first, then applies a saved version's words and title as a
   * forward Yjs update so all devices converge cleanly. Null when piece or version is not found.
   */
  restoreVersion(userId: string, pieceId: string, versionId: string, clientVector?: Uint8Array): Promise<SyncOutcome | null>;
  /** Every piece of the writer's, newest first; `text` may be cut short (lists show two lines). */
  library(userId: string): Promise<PieceSummary[]>;
  /** The writer's pieces holding every searched word, best first (see fold.ts). */
  search(userId: string, words: SearchWords, limit: number): Promise<PieceSummary[]>;
  /** The writer's most recently edited pieces with their writing, for looking through when the exact search finds nothing. */
  nearPool(userId: string, limit: number): Promise<PieceSummary[]>;
  /**
   * Deletes the writer's piece for good: its words and everything made from them (the embedding,
   * Related and Forgotten rows). Only its id is kept, so a device that still holds a copy cannot
   * bring it back. False when the piece is not the writer's or does not exist.
   */
  remove(userId: string, id: string): Promise<boolean>;
}

export const LIBRARY_LIMIT = 5000;

type PieceRow = {
  id: string;
  title: string | null;
  content?: Piece["content"];
  text: string;
  status: Piece["status"];
  language: Piece["language"];
  style: Piece["style"];
  is_fragment: boolean;
  include_in_memory: boolean;
  created_at: Date;
  updated_at: Date;
  updated_at_raw?: string;
};

const SUMMARY_COLUMNS = "id, title, text, status, language, style, is_fragment, include_in_memory, created_at, updated_at";
const COLUMNS = `${SUMMARY_COLUMNS}, content`;

function toSummary(row: PieceRow): PieceSummary {
  return {
    id: row.id,
    title: row.title,
    text: row.text,
    status: row.status,
    language: row.language,
    style: row.style,
    isFragment: row.is_fragment,
    includeInMemory: row.include_in_memory,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString()
  };
}

function toPiece(row: PieceRow): Piece {
  return { ...toSummary(row), content: row.content ?? { type: "doc" } };
}

// Patch field → column. Only these can be written by an update.
const PATCH_COLUMNS = {
  status: "status",
  isFragment: "is_fragment",
  includeInMemory: "include_in_memory"
} as const satisfies Record<keyof PiecePatch, string>;

type VersionRow = {
  id: string;
  title: string | null;
  content: Piece["content"];
  text: string;
  study_blocks: VersionStudyBlock[] | null;
  reason: VersionReason;
  created_at: Date;
};

function toVersion(row: VersionRow): PieceVersion {
  const parsedBlocks = versionStudyBlock.array().safeParse(row.study_blocks);
  return {
    id: row.id,
    title: row.title,
    content: row.content ?? { type: "doc" },
    text: row.text,
    studyBlocks: parsedBlocks.success ? parsedBlocks.data : [],
    reason: row.reason,
    createdAt: row.created_at.toISOString()
  };
}

async function saveVersionSnapshot(
  client: pg.PoolClient,
  input: {
    pieceId: string;
    userId: string;
    title: string | null;
    content: Piece["content"];
    text: string;
    studyBlocks: VersionStudyBlock[];
    contentHash: string;
    reason: VersionReason;
    now: Date;
    skipDuplicateCheck?: boolean;
  }
): Promise<void> {
  if (!input.skipDuplicateCheck) {
    const { rows: latest } = await client.query<{ content_hash: string }>(
      `select content_hash from piece_versions
       where piece_id = $1 and user_id = $2
       order by created_at desc, id desc
       limit 1`,
      [input.pieceId, input.userId]
    );
    if (latest[0]?.content_hash === input.contentHash) return;
  }

  await client.query(
    `insert into piece_versions (piece_id, user_id, title, content, text, study_blocks, content_hash, reason)
     values ($1, $2, $3, $4::jsonb, $5, $6::jsonb, $7, $8)`,
    [
      input.pieceId,
      input.userId,
      input.title,
      JSON.stringify(input.content),
      input.text,
      JSON.stringify(input.studyBlocks),
      input.contentHash,
      input.reason
    ]
  );

  const { rows: existing } = await client.query<{ id: string; reason: VersionReason; created_at: Date }>(
    `select id, reason, created_at from piece_versions
     where piece_id = $1 and user_id = $2
     order by created_at desc, id desc`,
    [input.pieceId, input.userId]
  );
  const pruneIds = selectVersionsToPrune(
    existing.map((r) => ({ id: r.id, reason: r.reason, createdAt: r.created_at })),
    input.now,
    VERSION_CAP
  );
  if (pruneIds.length > 0) {
    await client.query(
      "delete from piece_versions where piece_id = $1 and user_id = $2 and id = any($3::uuid[])",
      [input.pieceId, input.userId, pruneIds]
    );
  }
}

export function pgPiecesRepo(db: pg.Pool): PiecesRepo {
  return {
    async sync(userId, id, request) {
      const client = await db.connect();
      try {
        await client.query("begin");
        // A deleted piece stays deleted, even if a device still holds a copy.
        const { rowCount: deleted } = await client.query("select 1 from deleted_pieces where id = $1", [id]);
        if (deleted) {
          await client.query("rollback");
          return null;
        }
        // Only a writer with something to write creates a piece. If the id is already
        // someone else's, nothing is inserted and the select below finds nothing.
        if (request.update) {
          await client.query(
            `insert into pieces (id, user_id, content, text, ydoc)
             values ($1, $2, '{"type":"doc"}'::jsonb, '', ''::bytea)
             on conflict (id) do nothing`,
            [id, userId]
          );
        }
        const { rows } = await client.query<{
          ydoc: Buffer;
          title: string | null;
          content: Piece["content"];
          text: string;
          created_at: Date;
          updated_at: Date;
          db_now: Date;
        }>(
          "select ydoc, title, content, text, created_at, updated_at, now() as db_now from pieces where id = $1 and user_id = $2 for update",
          [id, userId]
        );
        if (!rows[0]) {
          await client.query("rollback");
          return null;
        }
        const previous = rows[0];
        const merged = mergeYdoc(previous.ydoc, request.update, request.stateVector);

        if (request.update && previous.ydoc.length > 0) {
          const prevContent = previous.content ?? { type: "doc" };
          const prevBlocks = extractStudyBlocksFromBytes(previous.ydoc);
          const nextBlocks = extractStudyBlocksFromBytes(merged.state);
          if (hasVersionableContent(previous.title, previous.text, prevContent, prevBlocks)) {
            const { rows: latestRows } = await client.query<{ content_hash: string; text: string; created_at: Date }>(
              `select content_hash, text, created_at from piece_versions
               where piece_id = $1 and user_id = $2
               order by created_at desc, id desc
               limit 1`,
              [id, userId]
            );
            const latest = latestRows[0]
              ? { contentHash: latestRows[0].content_hash, text: latestRows[0].text, createdAt: latestRows[0].created_at }
              : null;
            const decision = shouldSnapshotOnSync({
              previous: {
                title: previous.title,
                text: previous.text,
                content: prevContent,
                studyBlocks: prevBlocks,
                createdAt: previous.created_at,
                updatedAt: previous.updated_at
              },
              next: { title: merged.meta.title, text: merged.text, content: merged.content, studyBlocks: nextBlocks },
              latest,
              now: previous.db_now
            });
            if (decision) {
              await saveVersionSnapshot(client, {
                pieceId: id,
                userId,
                title: previous.title,
                content: prevContent,
                text: previous.text,
                studyBlocks: prevBlocks,
                contentHash: decision.contentHash,
                reason: decision.reason,
                now: previous.db_now,
                skipDuplicateCheck: true
              });
            }
          }
        }

        const values: unknown[] = [id, userId];
        const sets: string[] = [];
        const set = (column: string, value: unknown, cast = "") => {
          values.push(value);
          sets.push(`${column} = $${values.length}${cast}`);
        };
        if (request.update) {
          set("ydoc", Buffer.from(merged.state));
          set("content", JSON.stringify(merged.content), "::jsonb");
          set("text", merged.text);
          // Title, language and style are part of the document; these columns are copies.
          set("title", merged.meta.title);
          set("language", merged.meta.language);
          set("style", merged.meta.style);
          set("search_text", searchText(merged.meta.title, merged.text, isLoose(merged.meta.language)));
          set("picture_ids", merged.pictureIds, "::uuid[]");
          set("document_ids", merged.documentIds, "::uuid[]");
          // Writing in a finished piece reopens it: the writer has no control for that.
          if (previous.text !== merged.text || previous.title !== merged.meta.title) sets.push("status = 'draft'");
        }
        if (sets.length) sets.push("updated_at = now()");

        const { rows: out } = sets.length
          ? await client.query<PieceRow>(
              `update pieces set ${sets.join(", ")} where id = $1 and user_id = $2 returning ${SUMMARY_COLUMNS}`,
              values
            )
          : await client.query<PieceRow>(`select ${SUMMARY_COLUMNS} from pieces where id = $1 and user_id = $2`, [id, userId]);
        await client.query("commit");
        return { piece: toSummary(out[0]!), update: merged.diff, stateVector: merged.stateVector };
      } catch (err) {
        await client.query("rollback").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },

    async list(userId, { limit, after }) {
      // Keyset pagination on (updated_at, id), newest first. The cursor keeps
      // Postgres' own timestamp text so microseconds are not lost.
      const { rows } = await db.query<PieceRow>(
        `select ${SUMMARY_COLUMNS}, updated_at::text as updated_at_raw
         from pieces
         where user_id = $1
           and ($2::timestamptz is null or (updated_at, id) < ($2::timestamptz, $3::uuid))
         order by updated_at desc, id desc
         limit $4`,
        [userId, after?.updatedAt ?? null, after?.id ?? null, limit + 1]
      );
      const page = rows.slice(0, limit);
      const last = page[page.length - 1];
      return {
        items: page.map(toSummary),
        next: rows.length > limit && last ? { updatedAt: last.updated_at_raw!, id: last.id } : null
      };
    },

    async get(userId, id) {
      const { rows } = await db.query<PieceRow>(`select ${COLUMNS} from pieces where id = $1 and user_id = $2`, [
        id,
        userId
      ]);
      return rows[0] ? toPiece(rows[0]) : null;
    },

    async library(userId) {
      // Only the start of the words: a list shows each piece's first two lines.
      const { rows } = await db.query<PieceRow>(
        `select id, title, left(text, 1000) as text, status, language, style, is_fragment, include_in_memory, created_at, updated_at
         from pieces
         where user_id = $1
         order by created_at desc, id desc
         limit $2`,
        [userId, LIBRARY_LIMIT]
      );
      return rows.map(toSummary);
    },

    async search(userId, words, limit) {
      // Every word must be in one of the two copies: (evened words) OR (loose Latin words).
      // Pieces labelled English only count by their exact words: the loose side is not enough for them.
      // Each side is escaped, so nothing the writer types is read as query syntax.
      const { rows } = await db.query<PieceRow>(
        `select ${SUMMARY_COLUMNS}
         from pieces
         where user_id = $1
           and search_text operator(extensions.&@~) (
             '(' || extensions.pgroonga_query_escape($2) || ') OR (' || extensions.pgroonga_query_escape($3) || ')'
           )
           and (language is distinct from 'en' or search_text operator(extensions.&@~) extensions.pgroonga_query_escape($2))
         order by extensions.pgroonga_score(tableoid, ctid) desc, updated_at desc
         limit $4`,
        [userId, words.even.join(" "), words.latin.filter(Boolean).join(" ") || words.even.join(" "), limit]
      );
      return rows.map(toSummary);
    },

    async nearPool(userId, limit) {
      const { rows } = await db.query<PieceRow>(
        `select id, title, left(text, 20000) as text, status, language, style, is_fragment, include_in_memory, created_at, updated_at
         from pieces
         where user_id = $1
         order by updated_at desc, id desc
         limit $2`,
        [userId, limit]
      );
      return rows.map(toSummary);
    },

    async remove(userId, id) {
      const client = await db.connect();
      try {
        await client.query("begin");
        const { rowCount } = await client.query("delete from pieces where id = $1 and user_id = $2", [id, userId]);
        if (!rowCount) {
          await client.query("rollback");
          return false;
        }
        await client.query("insert into deleted_pieces (id, user_id) values ($1, $2) on conflict (id) do nothing", [id, userId]);
        await client.query("commit");
        return true;
      } catch (err) {
        await client.query("rollback").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },

    async update(userId, id, patch) {
      const sets: string[] = [];
      const values: unknown[] = [id, userId];
      for (const [key, column] of Object.entries(PATCH_COLUMNS) as [keyof PiecePatch, string][]) {
        const value = patch[key];
        if (value === undefined) continue;
        values.push(value);
        sets.push(`${column} = $${values.length}`);
      }
      // None of these change the writing, so "last edited" stays put and Forgotten does not start over.
      const client = await db.connect();
      try {
        await client.query("begin");
        const { rows } = await client.query<PieceRow & { ydoc: Buffer; db_now: Date }>(
          `update pieces set ${sets.join(", ")}
           where id = $1 and user_id = $2
           returning ${COLUMNS}, ydoc, now() as db_now`,
          values
        );
        const row = rows[0];
        if (!row) {
          await client.query("rollback");
          return null;
        }
        const content = row.content ?? { type: "doc" };
        const finishedBlocks = patch.status === "finished" ? extractStudyBlocksFromBytes(row.ydoc) : [];
        if (patch.status === "finished" && hasVersionableContent(row.title, row.text, content, finishedBlocks)) {
          await saveVersionSnapshot(client, {
            pieceId: id,
            userId,
            title: row.title,
            content,
            text: row.text,
            studyBlocks: finishedBlocks,
            contentHash: versionContentHash(row.title, content, finishedBlocks),
            reason: "finished",
            now: row.db_now
          });
        }
        await client.query("commit");
        return toPiece(row);
      } catch (err) {
        await client.query("rollback").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },

    async listVersions(userId, pieceId) {
      const { rowCount } = await db.query("select 1 from pieces where id = $1 and user_id = $2", [pieceId, userId]);
      if (!rowCount) return null;
      const { rows } = await db.query<VersionRow>(
        `select id, title, content, text, study_blocks, reason, created_at
         from piece_versions
         where piece_id = $1 and user_id = $2
         order by created_at desc, id desc
         limit $3`,
        [pieceId, userId, VERSION_CAP]
      );
      return rows.map(toVersion);
    },

    async snapshotVersion(userId, pieceId) {
      const client = await db.connect();
      try {
        await client.query("begin");
        const { rows } = await client.query<{
          ydoc: Buffer;
          title: string | null;
          content: Piece["content"];
          text: string;
          db_now: Date;
        }>(
          "select ydoc, title, content, text, now() as db_now from pieces where id = $1 and user_id = $2 for update",
          [pieceId, userId]
        );
        const current = rows[0];
        if (!current) {
          await client.query("rollback");
          return false;
        }
        const content = current.content ?? { type: "doc" };
        const studyBlocks = extractStudyBlocksFromBytes(current.ydoc);
        if (hasVersionableContent(current.title, current.text, content, studyBlocks)) {
          await saveVersionSnapshot(client, {
            pieceId,
            userId,
            title: current.title,
            content,
            text: current.text,
            studyBlocks,
            contentHash: versionContentHash(current.title, content, studyBlocks),
            reason: "pre_restore",
            now: current.db_now
          });
        }
        await client.query("commit");
        return true;
      } catch (err) {
        await client.query("rollback").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },

    async restoreVersion(userId, pieceId, versionId, clientVector = new Uint8Array([0])) {
      const client = await db.connect();
      try {
        await client.query("begin");
        const { rows: pieceRows } = await client.query<{
          ydoc: Buffer;
          title: string | null;
          content: Piece["content"];
          text: string;
          db_now: Date;
        }>(
          "select ydoc, title, content, text, now() as db_now from pieces where id = $1 and user_id = $2 for update",
          [pieceId, userId]
        );
        const current = pieceRows[0];
        if (!current) {
          await client.query("rollback");
          return null;
        }
        const { rows: versionRows } = await client.query<{
          id: string;
          title: string | null;
          content: Piece["content"];
          study_blocks: VersionStudyBlock[] | null;
        }>(
          `select id, title, content, study_blocks from piece_versions
           where id = $1 and piece_id = $2 and user_id = $3`,
          [versionId, pieceId, userId]
        );
        const target = versionRows[0];
        if (!target) {
          await client.query("rollback");
          return null;
        }

        const currentContent = current.content ?? { type: "doc" };
        const currentStudyBlocks = extractStudyBlocksFromBytes(current.ydoc);
        if (hasVersionableContent(current.title, current.text, currentContent, currentStudyBlocks)) {
          await saveVersionSnapshot(client, {
            pieceId,
            userId,
            title: current.title,
            content: currentContent,
            text: current.text,
            studyBlocks: currentStudyBlocks,
            contentHash: versionContentHash(current.title, currentContent, currentStudyBlocks),
            reason: "pre_restore",
            now: current.db_now
          });
        }

        const targetContent = target.content ?? { type: "doc" };
        const candidatePictureIds = extractDocPictureIds(targetContent);
        const allowedPictures = new Set<string>();
        if (candidatePictureIds.length > 0) {
          const { rows: picRows } = await client.query<{ id: string }>(
            "select id from pictures where user_id = $1 and id = any($2::uuid[])",
            [userId, candidatePictureIds]
          );
          for (const pic of picRows) allowedPictures.add(pic.id);
        }

        const targetStudyBlocks = Array.isArray(target.study_blocks) ? target.study_blocks : [];
        const candidateDocIds = targetStudyBlocks
          .filter((b) => b.kind === "pdf" && b.documentId)
          .map((b) => b.documentId!);
        const allowedDocs = new Set<string>();
        const docMeta = new Map<string, { id: string; name: string; bytes: number }>();
        if (candidateDocIds.length > 0) {
          const { rows: docRows } = await client.query<{ id: string; name: string; bytes: number }>(
            "select id, name, bytes from documents where user_id = $1 and id = any($2::uuid[])",
            [userId, candidateDocIds]
          );
          for (const row of docRows) {
            allowedDocs.add(row.id);
            docMeta.set(row.id, { id: row.id, name: row.name, bytes: Number(row.bytes) });
          }
        }

        const merged = applyRestoredVersion(
          current.ydoc,
          targetContent,
          target.title,
          allowedPictures,
          clientVector,
          targetStudyBlocks,
          allowedDocs,
          docMeta
        );
        const { rows: out } = await client.query<PieceRow>(
          `update pieces
           set ydoc = $3,
               content = $4::jsonb,
               text = $5,
               title = $6,
               language = $7,
               style = $8,
               search_text = $9,
               picture_ids = $10::uuid[],
               document_ids = $11::uuid[],
               status = 'draft',
               updated_at = now()
           where id = $1 and user_id = $2
           returning ${SUMMARY_COLUMNS}`,
          [
            pieceId,
            userId,
            Buffer.from(merged.state),
            JSON.stringify(merged.content),
            merged.text,
            merged.meta.title,
            merged.meta.language,
            merged.meta.style,
            searchText(merged.meta.title, merged.text, isLoose(merged.meta.language)),
            merged.pictureIds,
            merged.documentIds
          ]
        );
        await client.query("commit");
        return { piece: toSummary(out[0]!), update: merged.diff, stateVector: merged.stateVector };
      } catch (err) {
        await client.query("rollback").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    }
  };
}
