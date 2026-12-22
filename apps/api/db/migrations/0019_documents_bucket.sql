-- The service role accesses PDF objects through the Storage API.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 26214400, array['application/pdf']);

-- The ledger survives failed uploads and account deletion.
create table public.document_files (
  owner_id uuid not null,
  key uuid not null,
  bytes integer not null check (bytes between 1 and 26214400),
  reclaim_after timestamptz not null default now() + interval '1 day',
  retry_after timestamptz not null default now(),
  primary key (owner_id, key)
);
create index document_files_reclaim on public.document_files (reclaim_after);
alter table public.document_files enable row level security;

create table public.documents (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null,
  name text not null check (length(name) between 1 and 200),
  bytes integer not null check (bytes between 1 and 26214400),
  digest text not null,
  storage_key uuid not null,
  created_at timestamptz not null default now(),
  primary key (user_id, id),
  unique (user_id, storage_key),
  foreign key (user_id, storage_key) references public.document_files (owner_id, key)
);
alter table public.documents enable row level security;
revoke all on public.documents, public.document_files from anon, authenticated;
