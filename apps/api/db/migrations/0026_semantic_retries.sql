alter table public.piece_semantic_indexes
  drop constraint piece_semantic_indexes_state_check,
  add constraint piece_semantic_indexes_state_check check (state in ('ready', 'ineligible', 'failed')),
  add column retry_count integer not null default 0 check (retry_count between 0 and 8),
  add column retry_after timestamptz;
