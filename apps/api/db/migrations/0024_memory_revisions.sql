alter table public.pieces
  add column memory_revision bigint not null default 1,
  add column memory_changed_at timestamptz not null default now();

create table public.piece_embedding_checks (
  piece_id uuid primary key,
  user_id uuid not null,
  source_revision bigint not null,
  foreign key (piece_id, user_id) references public.pieces (id, user_id) on delete cascade
);
alter table public.piece_embedding_checks enable row level security;

create function public.invalidate_piece_memory() returns trigger
language plpgsql set search_path = '' as $$
begin
  if row(new.title, new.text, new.status, new.include_in_memory)
      is distinct from row(old.title, old.text, old.status, old.include_in_memory) then
    new.memory_revision := old.memory_revision + 1;
    new.memory_changed_at := clock_timestamp();
    delete from public.piece_embeddings where piece_id = old.id;
    delete from public.piece_embedding_checks where piece_id = old.id;
  else
    new.memory_revision := old.memory_revision;
    new.memory_changed_at := old.memory_changed_at;
  end if;
  return new;
end;
$$;

create trigger pieces_memory_revision before update on public.pieces
for each row execute function public.invalidate_piece_memory();
