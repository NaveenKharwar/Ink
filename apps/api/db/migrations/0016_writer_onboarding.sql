-- Tracks whether a writer has completed or skipped initial onboarding, or existed before rollout.
-- One row per writer; deleting the account cascades and deletes the row. Row level security on
-- with no policies, like every table: only the API reaches it.
create table public.writer_onboarding (
  user_id uuid primary key references auth.users (id) on delete cascade,
  status text not null check (status in ('completed', 'skipped', 'legacy')),
  completed_at timestamptz not null default now()
);

alter table public.writer_onboarding enable row level security;

-- Backfill every account that already exists when this migration runs so existing writers skip onboarding.
insert into public.writer_onboarding (user_id, status, completed_at)
select id, 'legacy', now()
from auth.users
on conflict (user_id) do nothing;
