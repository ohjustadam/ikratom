-- 0356_live_events.sql
--
-- Hearings and meetings we stream on our own pages (owner, 2026-12-15: "we need
-- to have all lives live on our site when they happen").
--
-- One row = one event page at /live/<slug>: the official video player embedded
-- on our site, the officials to call (by committee), a call script and the
-- write-up. The site-wide bar reads starts_at / ends_at / feature_until to show
-- LIVE NOW while it runs and the replay for a few days after.
--
-- Flat on purpose (CSV-exportable). embed_url is checked against a host allowlist
-- in src/lib/live-events.ts before it is ever put in an iframe, and the CSP
-- frame-src only allows those hosts too.
--
-- source / source_key let a discovery job add rows without duplicating them.
--
-- Rollback: drop table public.live_events;

create table if not exists public.live_events (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{2,80}$'),
  title text not null check (char_length(title) between 5 and 200),
  summary text check (char_length(summary) <= 600),
  body_md text check (char_length(body_md) <= 40000),
  jurisdiction text not null default 'US' check (jurisdiction ~ '^[A-Z]{2}$'),
  host_body text check (char_length(host_body) <= 200),
  location text check (char_length(location) <= 200),
  starts_at timestamptz not null,
  ends_at timestamptz,
  embed_url text check (embed_url ~ '^https://'),
  watch_url text check (watch_url ~ '^https://'),
  committee_name text check (char_length(committee_name) <= 200),
  official_role text check (official_role in ('us_senate', 'us_house', 'state_senate', 'state_house')),
  campaign_slug text check (campaign_slug ~ '^[a-z0-9][a-z0-9-]{2,120}$'),
  call_script text check (char_length(call_script) <= 2000),
  feature_until timestamptz,
  source text not null default 'manual' check (char_length(source) <= 60),
  source_key text unique check (char_length(source_key) <= 300),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists live_events_starts_idx on public.live_events (starts_at desc) where active;

alter table public.live_events enable row level security;

drop policy if exists live_events_public_read on public.live_events;
create policy live_events_public_read on public.live_events
  for select to anon, authenticated using (active);

drop policy if exists live_events_admin_write on public.live_events;
create policy live_events_admin_write on public.live_events
  for all to authenticated
  using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

-- New public tables get no default grants since 2026-10-30: grant explicitly.
grant select on public.live_events to anon, authenticated;
grant insert, update, delete on public.live_events to authenticated;
grant all on public.live_events to service_role;
