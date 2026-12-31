create table public.embedding_configurations (
  id text primary key check (id ~ '^[a-f0-9]{64}$'),
  configuration jsonb not null check (jsonb_typeof(configuration) = 'object'),
  created_at timestamptz not null default now()
);
alter table public.embedding_configurations enable row level security;

create table public.piece_semantic_indexes (
  piece_id uuid not null,
  user_id uuid not null,
  configuration_id text not null references public.embedding_configurations (id),
  source_revision bigint not null,
  source_hash text not null,
  state text not null check (state in ('ready', 'ineligible')),
  published_at timestamptz not null default now(),
  primary key (piece_id, configuration_id),
  unique (piece_id, user_id, configuration_id),
  foreign key (piece_id, user_id) references public.pieces (id, user_id) on delete cascade
);
alter table public.piece_semantic_indexes enable row level security;
create index piece_semantic_indexes_writer_idx on public.piece_semantic_indexes (user_id, configuration_id);

create table public.piece_semantic_passages (
  piece_id uuid not null,
  user_id uuid not null,
  configuration_id text not null,
  task text not null check (task in ('document', 'memory')),
  ordinal integer not null check (ordinal >= 0),
  start_offset integer not null check (start_offset >= 0),
  end_offset integer not null check (end_offset > start_offset),
  embedding extensions.vector(768) not null,
  primary key (piece_id, configuration_id, task, ordinal),
  foreign key (piece_id, user_id, configuration_id)
    references public.piece_semantic_indexes (piece_id, user_id, configuration_id) on delete cascade,
  check (abs(extensions.vector_norm(embedding) - 1) <= 0.01)
);
alter table public.piece_semantic_passages enable row level security;
create index piece_semantic_passages_writer_idx on public.piece_semantic_passages (user_id, configuration_id, task);

create or replace function public.invalidate_piece_memory() returns trigger
language plpgsql set search_path = '' as $$
begin
  if row(new.title, new.text, new.status, new.include_in_memory)
      is distinct from row(old.title, old.text, old.status, old.include_in_memory) then
    new.memory_revision := old.memory_revision + 1;
    new.memory_changed_at := clock_timestamp();
    delete from public.piece_embeddings where piece_id = old.id;
    delete from public.piece_embedding_checks where piece_id = old.id;
    delete from public.piece_semantic_indexes where piece_id = old.id;
  else
    new.memory_revision := old.memory_revision;
    new.memory_changed_at := old.memory_changed_at;
  end if;
  return new;
end;
$$;
