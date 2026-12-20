create table public.palm_experiment_breakdown_daily (
  day date not null,
  device_family text not null check (device_family in ('android', 'ios', 'other')),
  browser_family text not null check (browser_family in ('chromium', 'safari', 'firefox', 'other')),
  filter_version text not null check (filter_version in ('v1')),
  sessions bigint not null default 0,
  contacts bigint not null default 0,
  completed bigint not null default 0,
  cancelled bigint not null default 0,
  undo bigint not null default 0,
  primary key (day, device_family, browser_family, filter_version)
);

alter table public.palm_experiment_breakdown_daily enable row level security;
