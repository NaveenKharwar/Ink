-- Lightweight snapshot of attached Study PDFs and Rough sheets (presence, name, position)
-- without duplicating heavy strokes or canvas scenes inside piece_versions.
alter table public.piece_versions
  add column study_blocks jsonb not null default '[]'::jsonb
  constraint piece_versions_study_blocks_array check (jsonb_typeof(study_blocks) = 'array');
