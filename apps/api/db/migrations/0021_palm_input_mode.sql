alter table public.palm_experiment_breakdown_daily
  add column input_mode text not null default 'unknown'
  check (input_mode in ('finger', 'pen', 'mouse', 'unknown'));

alter table public.palm_experiment_breakdown_daily
  drop constraint palm_experiment_breakdown_daily_pkey;
alter table public.palm_experiment_breakdown_daily
  add primary key (day, device_family, browser_family, filter_version, input_mode);

alter table public.palm_experiment_breakdown_daily
  drop constraint palm_experiment_breakdown_daily_filter_version_check;
alter table public.palm_experiment_breakdown_daily
  add constraint palm_experiment_breakdown_daily_filter_version_check
  check (filter_version in ('v1', 'v2'));
