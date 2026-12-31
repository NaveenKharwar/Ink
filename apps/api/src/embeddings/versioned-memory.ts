import type pg from "pg";
import { configurationId, type EmbeddingConfiguration } from "./configuration.js";
import { exactPassage } from "./passages.js";
import { FORGOTTEN_AFTER_DAYS, FORGOTTEN_REST_DAYS } from "../related/rank.js";
import type { Evidence } from "./versioned.js";

export type PreparedConnection = { current: Evidence; other: Evidence };

export function preparedMemory(pool: pg.Pool, configuration: EmbeddingConfiguration) {
  const config = configurationId(configuration);
  return async (userId: string, pieceId: string, minimum: number, forgotten = false, limit = 20): Promise<PreparedConnection[]> => {
    if (!Number.isFinite(minimum) || minimum < -1 || minimum > 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error("Invalid memory calibration.");
    const { rows } = await pool.query<{
      id: string; revision: string; text: string; start_offset: number; end_offset: number;
      current_revision: string; current_text: string; current_start: number; current_end: number; similarity: number;
    }>(
      `select * from (
         select distinct on (p.id) p.id, p.memory_revision::text as revision, p.text,
                v.start_offset, v.end_offset, c.memory_revision::text as current_revision, c.text as current_text,
                cv.start_offset as current_start, cv.end_offset as current_end,
                 1 - (v.embedding operator(extensions.<=>) cv.embedding) as similarity,
                 (f.shown_at is not null) as seen
         from pieces c
         join piece_semantic_indexes ci on ci.piece_id = c.id and ci.user_id = c.user_id
           and ci.configuration_id = $3 and ci.source_revision = c.memory_revision and ci.state = 'ready'
         join piece_semantic_passages cv on cv.piece_id = ci.piece_id and cv.user_id = ci.user_id
           and cv.configuration_id = ci.configuration_id and cv.task = 'memory'
         join piece_semantic_passages v on v.user_id = c.user_id and v.configuration_id = ci.configuration_id
           and v.task = 'memory' and v.piece_id <> c.id
         join piece_semantic_indexes i on i.piece_id = v.piece_id and i.user_id = v.user_id
           and i.configuration_id = v.configuration_id and i.state = 'ready'
         join pieces p on p.id = i.piece_id and p.user_id = i.user_id and p.memory_revision = i.source_revision
         left join forgotten_shown f on f.user_id = p.user_id and f.piece_id = p.id
         where c.id = $2 and c.user_id = $1 and c.include_in_memory and p.include_in_memory and p.text <> c.text
           and not exists (select 1 from related_dismissals d where d.user_id = $1 and d.piece_id = $2 and d.other_id = p.id)
           and (not $5::boolean or (
             p.created_at < clock_timestamp() - $6 * interval '1 day'
             and p.updated_at < clock_timestamp() - $6 * interval '1 day'
             and (f.shown_at is null or f.shown_at <= clock_timestamp() - $7 * interval '1 day' or f.shown_for = $2)
           ))
         order by p.id, similarity desc, cv.ordinal, v.ordinal
        ) best where similarity >= $4 order by case when $5::boolean then seen else false end, similarity desc, id limit $8`,
      [userId, pieceId, config, minimum, forgotten, FORGOTTEN_AFTER_DAYS, FORGOTTEN_REST_DAYS, limit]
    );
    return rows.flatMap((row) => {
      const otherSpan = { start: row.start_offset, end: row.end_offset };
      const currentSpan = { start: row.current_start, end: row.current_end };
      const otherText = exactPassage(row.text, otherSpan);
      const currentText = exactPassage(row.current_text, currentSpan);
      return otherText === null || currentText === null ? [] : [{
        current: { ...currentSpan, pieceId, revision: row.current_revision, text: currentText, similarity: row.similarity },
        other: { ...otherSpan, pieceId: row.id, revision: row.revision, text: otherText, similarity: row.similarity }
      }];
    });
  };
}
