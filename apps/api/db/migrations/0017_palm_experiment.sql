-- Daily totals contain no writer, device, document, or stroke identifiers.
create table public.palm_experiment_daily (
  day date primary key,
  sessions bigint not null default 0,
  contacts bigint not null default 0,
  completed bigint not null default 0,
  cancelled bigint not null default 0,
  undo bigint not null default 0
);

alter table public.palm_experiment_daily enable row level security;
