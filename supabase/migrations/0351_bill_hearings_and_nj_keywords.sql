-- 0351_bill_hearings_and_nj_keywords.sql — heads-up on state bill moves
-- (PJ round 6, owner yes 2026-12-11).
--
-- On 2026-12-10 New Jersey's S2271 ("CJ's Law") passed the Senate Law and
-- Public Safety Committee and members heard nothing, before or after.
--
-- AFTER: LegiScan stored the action within a day, but the 0076/0196
-- critical_action_alert() trigger matched none of its keywords. New Jersey
-- writes "Reported from Senate Committee as a Substitute, 2nd Reading" and
-- "Reported out of Assembly Committee", and enacts with "Approved P.L.2026,
-- c.12". Those three phrasings join the keyword library. Volume check on
-- 2026-12-11: 24 actions all year across every tracked bill used the first
-- two (VA, NJ, MA, DE, AL, FL, ID, MO), so this adds no flood.
--
-- BEFORE: bill_hearings holds upcoming committee hearings for tracked bills,
-- read from NJ's own committee agendas and from LegiScan getBill's calendar.
-- dedupe_key is "<state>:<bill number key>:<date>", so the same hearing
-- reported by both sources, or on both rows of a twin bill, is one row and
-- one alert. alert_id is the policy_alert it raised, if any.
--
-- Rollback:
--   drop table if exists public.bill_hearings;
--   delete from public.bill_action_keywords
--    where pattern in ('reported from', 'reported out of', 'approved p.l.');

-- 1. Keywords ------------------------------------------------------------
insert into public.bill_action_keywords (pattern, severity, description)
select v.pattern, v.severity, v.description
  from (values
    ('reported from',   'alert',    'Committee passed it (NJ "Reported from Senate Committee", VA "Reported from ...")'),
    ('reported out of', 'alert',    'Committee passed it (NJ "Reported out of Assembly Committee", DE, AL)'),
    ('approved p.l.',   'critical', 'NJ enactment: "Approved P.L.2026, c.12"')
  ) as v(pattern, severity, description)
 where not exists (
   select 1 from public.bill_action_keywords k where k.pattern = v.pattern
 );

-- 2. Hearings ------------------------------------------------------------
create table if not exists public.bill_hearings (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references public.bills(id) on delete cascade,
  state text not null,
  bill_number text not null,
  hearing_date date not null,
  starts_at timestamptz,
  time_known boolean not null default false,
  committee text,
  location text,
  description text,
  source text not null check (source in ('nj_leg', 'legiscan')),
  source_ref text,
  source_url text,
  dedupe_key text not null unique,
  alert_id uuid references public.policy_alerts(id) on delete set null,
  created_at timestamptz not null default now()
);

comment on table public.bill_hearings is
  'Upcoming committee hearings for tracked bills (NJ agendas + LegiScan calendar). One row per state:bill:date; alert_id = the heads-up it raised.';

-- Every foreign key gets its own index (account delete timed out without, 0338).
create index if not exists ix_bill_hearings_bill on public.bill_hearings (bill_id, hearing_date desc);
create index if not exists ix_bill_hearings_alert on public.bill_hearings (alert_id) where alert_id is not null;
create index if not exists ix_bill_hearings_upcoming on public.bill_hearings (hearing_date);

alter table public.bill_hearings enable row level security;

drop policy if exists bill_hearings_public_read on public.bill_hearings;
create policy bill_hearings_public_read on public.bill_hearings
  for select to anon, authenticated using (true);

-- Only the sync jobs write it (service role). No member or admin write path,
-- so no write policy: RLS refuses every other writer.

-- New public tables get no default grants since 2026-10-30.
grant select on public.bill_hearings to anon, authenticated;
grant all on public.bill_hearings to service_role;
