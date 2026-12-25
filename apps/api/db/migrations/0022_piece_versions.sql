-- Saved versions of a writer's piece. Each row holds a standalone snapshot of the
-- title, editor document and plain text so restoring never loses current words and
-- pieces.ydoc stays compact with Yjs garbage collection enabled.
create table public.piece_versions (
  id uuid primary key default gen_random_uuid(),
  piece_id uuid not null references public.pieces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  title text check (char_length(title) <= 200),
  content jsonb not null,
  text text not null default '',
  content_hash text not null,
  reason text not null check (reason in ('session', 'checkpoint', 'finished', 'large_delete', 'pre_restore')),
  created_at timestamptz not null default now()
);

create index piece_versions_piece_created_idx on public.piece_versions (piece_id, created_at desc, id desc);
create index piece_versions_user_id_idx on public.piece_versions (user_id);

-- Row level security on with no policies and no client grants: only the Ink API reads or writes versions.
alter table public.piece_versions enable row level security;
revoke all on table public.piece_versions from anon, authenticated;
