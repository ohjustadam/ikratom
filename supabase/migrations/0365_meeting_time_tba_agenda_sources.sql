-- 0365_meeting_time_tba_agenda_sources.sql (owner, 2026-12-21: "if time is unknown and
-- date is known then put TBA for time, put the date. update the time as soon as it is
-- published")
--
-- WHY 1. meeting_at is NOT NULL, so a meeting whose date is known and whose hour is not
-- was stored at a made-up 12:00 and shown to members as if that were the start time.
-- time_tba says the hour is a placeholder. While it is true, meeting_at is local noon of
-- the meeting day (the date is right in every US zone), pages print "time TBA", and
-- check-meeting-times.mjs looks for the real hour once a day.
--
-- WHY 2. agenda_sources lists places whose agendas we can read from an open system
-- (CivicPlus AgendaCenter, CivicClerk, PrimeGov). discover-agenda-sources.mjs fills it,
-- scan-open-agendas.mjs reads it. Service role and admins only.
--
-- ROLLBACK:
--   drop table if exists public.agenda_sources;
--   alter table public.municipal_meetings drop column if exists time_tba;

alter table public.municipal_meetings
  add column if not exists time_tba boolean not null default false;

comment on column public.municipal_meetings.time_tba is
  'True when only the date is known: meeting_at is then local noon of that day and every surface shows "time TBA".';

-- Rows the news reader filed with no hour carry 12:00 UTC, its placeholder.
update public.municipal_meetings
   set time_tba = true
 where discovered_via = 'news_article'
   and moderation_status in ('pending_review', 'approved')
   and meeting_at > now()
   and (meeting_at at time zone 'UTC')::time = time '12:00';

create table if not exists public.agenda_sources (
  id          uuid primary key default gen_random_uuid(),
  state       text not null check (state ~ '^[A-Z]{2}$'),
  locality    text not null,
  vendor      text not null check (vendor in ('civicplus', 'civicclerk', 'primegov', 'none')),
  client      text not null,
  status      text not null default 'live' check (status in ('live', 'off', 'none')),
  found_via   text,
  last_ok_at  timestamptz,
  last_error  text,
  fail_count  int not null default 0,
  checked_at  timestamptz not null default now(),
  created_at  timestamptz not null default now(),
  unique (vendor, client)
);

comment on table public.agenda_sources is
  'Places whose council agendas can be read from an open system. vendor none = looked and found none, so it is not asked again for a while. client = website host (civicplus) or the vendor subdomain (civicclerk, primegov).';

alter table public.agenda_sources enable row level security;

drop policy if exists "agenda_sources admin all" on public.agenda_sources;
create policy "agenda_sources admin all" on public.agenda_sources
  for all to authenticated
  using (public.is_admin((select auth.uid())))
  with check (public.is_admin((select auth.uid())));

revoke all on public.agenda_sources from anon;
grant select, insert, update, delete on public.agenda_sources to authenticated;
grant all on public.agenda_sources to service_role;
