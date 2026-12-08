-- 0347: campaign rounds + official address reports (PJ round 5, 2026-12-06).
--
-- 1. campaigns.round_started_at (idea 6). A campaign admin or its leader can
--    "start a new round": sends from before this moment stop counting toward
--    the "already sent" lock, so every member can write again. Null = round 1.
--    The lock itself lives in src/modules/campaigns/resend-cooldown.ts, which
--    also reopens an official after 60 days or when the campaign's bill
--    records a new action (idea 5, bills.last_action_at).
--
-- 2. official_address_corrections (bug 11). A legislator's auto-reply can ask to
--    be written at another address (CO Sen. Rod Pelton). A member reports it;
--    an admin applies or dismisses it on /admin/address-reports. Never
--    auto-swapped: the address only changes on an admin's click.
--
-- Rollback:
--   drop table if exists public.official_address_corrections;
--   alter table public.campaigns drop column if exists round_started_at;

alter table public.campaigns add column if not exists round_started_at timestamptz;
comment on column public.campaigns.round_started_at is
  '0347: start of the current letter round. Sends before it no longer lock a member out of this campaign. Null = first round.';

create table if not exists public.official_address_corrections (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles(id) on delete cascade,
  legislator_id   uuid not null references public.legislators(id) on delete cascade,
  reported_email  text not null check (length(reported_email) <= 254 and reported_email ~* '^[^@\s/]+@[^@\s/]+\.[a-z]{2,}$'),
  note            text check (note is null or length(note) <= 1000),
  status          text not null default 'open' check (status in ('open', 'applied', 'dismissed')),
  reviewed_by     uuid references public.profiles(id) on delete set null,
  reviewed_at     timestamptz,
  created_at      timestamptz not null default now(),
  constraint official_address_corrections_once unique (user_id, legislator_id, reported_email)
);
create index if not exists official_address_corrections_open_idx
  on public.official_address_corrections (status, created_at desc);
-- Every FK to profiles needs its own index, or deleting an account times out (0338).
create index if not exists official_address_corrections_user_idx on public.official_address_corrections (user_id);
create index if not exists official_address_corrections_reviewer_idx on public.official_address_corrections (reviewed_by);
create index if not exists official_address_corrections_legislator_idx on public.official_address_corrections (legislator_id);

alter table public.official_address_corrections enable row level security;

-- A member sees their own reports; admins see all. Writes go through server
-- actions on the service role, after their own auth and rate-limit checks.
drop policy if exists official_address_corrections_read on public.official_address_corrections;
create policy official_address_corrections_read on public.official_address_corrections
  for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin((select auth.uid())));

-- New tables get no default grants after 2026-10-30.
grant select on public.official_address_corrections to authenticated;
grant all on public.official_address_corrections to service_role;
