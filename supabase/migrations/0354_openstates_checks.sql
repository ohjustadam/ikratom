-- 0354_openstates_checks.sql — when each daily OpenStates job last visited
-- each item, so a job capped to its share of the 250-a-day key visits what is
-- due first instead of the same head of its list every day (2026-12-14).
--
-- Measured 2026-12-13: the daily jobs asked for ~340 calls a day. The sponsor
-- sync re-read all ~150 tracked bills daily, the journey enricher retried the
-- same 30 never-found bills daily, and the bill sweep's day-of-year rotation
-- moved one state a day while it reached two or three. scripts/lib/
-- openstates-budget.mjs (dueItems, loadChecks, recordCheck) reads and writes
-- this table:
--   job 'sweep'     item = state code   (sync-bills.mjs; ok only, its time is
--                                         the next run's updated_since)
--   job 'hearings'  item = state code   (sync-openstates-hearings.mjs)
--   job 'sponsors'  item = bills.id     (sync-bill-sponsors.mjs)
--   job 'votes'     item = bills.id     (sync-bill-votes-via-openstates.mjs)
--   job 'journey'   item = bills.id     (enrich-bill-journey.mjs)
-- One row per job and item, overwritten on each visit. No foreign key: the
-- item is a state code or a bill id, and a row for a deleted bill is harmless.
--
-- Rollback: drop table public.openstates_checks;
-- (the scripts then visit in priority order, as before)

create table if not exists public.openstates_checks (
  job text not null check (job in ('sweep', 'hearings', 'sponsors', 'votes', 'journey')),
  item_key text not null check (char_length(item_key) between 2 and 64),
  checked_at timestamptz not null default now(),
  outcome text not null check (outcome in ('ok', 'none', 'not_found', 'error')),
  calls integer not null default 1 check (calls >= 0),
  found integer not null default 0 check (found >= 0),
  primary key (job, item_key)
);

comment on table public.openstates_checks is
  'Last visit per daily OpenStates job and item (state code or bill id): outcome, calls spent, rows found. Lets each job rotate within its share of the 250/day key.';

alter table public.openstates_checks enable row level security;

-- Only the sync jobs read and write it (service role). No policy: RLS refuses
-- every other role.

-- New public tables get no default grants since 2026-10-30.
grant all on public.openstates_checks to service_role;
