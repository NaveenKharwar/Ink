alter table pictures add column full_key text;
alter table pictures add column small_key text;

create table picture_files (
  owner_id uuid not null,
  picture_id uuid not null,
  key text not null,
  created_at timestamptz not null default now(),
  primary key (owner_id, key),
  constraint picture_file_key check (key ~ '^[0-9a-fA-F-]{36}(-small|-full-[0-9a-f-]{36}|-small-[0-9a-f-]{36})?$')
);
create index picture_files_age on picture_files (created_at);
alter table picture_files enable row level security;
