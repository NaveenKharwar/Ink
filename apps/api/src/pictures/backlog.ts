import type pg from "pg";
import type { Mailer } from "../account/mail.js";

export type PictureBacklog = { files: number; bytes: number; unknownSizes: number; oldest: Date | null };

/** Aggregate only: active files, object names and owner identifiers are excluded. */
export async function pictureBacklog(db: pg.Pool): Promise<PictureBacklog> {
  const { rows } = await db.query<{ files: string; bytes: string; unknown: string; oldest: Date | null }>(
    `select count(*) as files,
            coalesce(sum(case when o.metadata->>'size' ~ '^[0-9]+$' then (o.metadata->>'size')::bigint end), 0) as bytes,
            count(*) filter (where o.id is not null and (o.metadata->>'size' is null or o.metadata->>'size' !~ '^[0-9]+$')) as unknown,
            min(f.created_at) as oldest
     from picture_files f
     left join pictures p on p.user_id = f.owner_id and p.id = f.picture_id
     left join storage.objects o on o.bucket_id = 'pictures' and o.name = f.owner_id::text || '/' || f.key
     where p.id is null or
       (f.key <> coalesce(p.full_key, p.id::text) and f.key <> coalesce(p.small_key, p.id::text || '-small'))`
  );
  const row = rows[0]!;
  return { files: Number(row.files), bytes: Number(row.bytes), unknownSizes: Number(row.unknown), oldest: row.oldest };
}

const LARGE_BYTES = 100 * 1024 * 1024;
const MANY_FILES = 1000;
const OLD_MS = 48 * 60 * 60_000;
const PERSIST_MS = 15 * 60_000;
const REPEAT_MS = 24 * 60 * 60_000;

/** Alerts after a sustained backlog; state is per process and resets when the API restarts. */
export function backlogAlert(mailer: Mailer, to: string, now: () => number = Date.now) {
  let since: number | null = null;
  let lastSent: number | null = null;
  return async (backlog: PictureBacklog): Promise<void> => {
    const time = now();
    const concerning = backlog.bytes >= LARGE_BYTES || backlog.files >= MANY_FILES || backlog.unknownSizes > 0 ||
      (backlog.oldest !== null && time - backlog.oldest.getTime() >= OLD_MS);
    if (!concerning) {
      since = null;
      lastSent = null;
      return;
    }
    since ??= time;
    if (time - since < PERSIST_MS || (lastSent !== null && time - lastSent < REPEAT_MS)) return;
    const text = [
      "Picture cleanup has a sustained backlog.",
      `Queued files: ${backlog.files}`,
      `Known storage size: ${backlog.bytes} bytes`,
      `Files with unknown size: ${backlog.unknownSizes}`,
      `Oldest file record: ${backlog.oldest?.toISOString() ?? "unknown"}`,
      "The record date is the upload candidate date, not necessarily when the file became unused."
    ].join("\n");
    await mailer.send({ to, subject: "Ink picture cleanup needs attention", text, html: `<pre>${text}</pre>` });
    lastSent = time;
  };
}
