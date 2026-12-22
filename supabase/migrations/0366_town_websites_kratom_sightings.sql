-- 0366_town_websites_kratom_sightings.sql (owner, 2026-12-22: "there are too many cities
-- and towns and counties to peg down every single one individually ... a wide net and
-- precise measurements")
--
-- WHY 1. Most towns use no agenda system we have a reader for; they post files on their
-- own website. vendor 'website' marks a place whose site scan-open-agendas.mjs --sites
-- can walk (lib/town-site.mjs). client = the website host.
--
-- WHY 2. last_kratom_on / last_kratom_url remember the newest dated document of a place
-- that names kratom, before any news story does. Such a place is read every day instead
-- of once a week, and its neighbors move up the list (lib/hot-places.mjs).
--
-- The places marked 'none' were never tried as plain websites, so they are asked again.
-- No member data. Access is unchanged: admins and the service role only (0365).
--
-- ROLLBACK:
--   delete from public.agenda_sources where vendor = 'website';
--   alter table public.agenda_sources drop constraint agenda_sources_vendor_check;
--   alter table public.agenda_sources add constraint agenda_sources_vendor_check
--     check (vendor in ('civicplus', 'civicclerk', 'primegov', 'none'));
--   alter table public.agenda_sources drop column last_kratom_on, drop column last_kratom_url;

alter table public.agenda_sources drop constraint if exists agenda_sources_vendor_check;
alter table public.agenda_sources add constraint agenda_sources_vendor_check
  check (vendor in ('civicplus', 'civicclerk', 'primegov', 'website', 'none'));

alter table public.agenda_sources
  add column if not exists last_kratom_on  date,
  add column if not exists last_kratom_url text check (length(last_kratom_url) <= 2000);

comment on column public.agenda_sources.last_kratom_on is
  'Day of the newest dated agenda, notice or minutes of this place that names kratom, as read by our own scan.';

update public.agenda_sources set checked_at = timestamptz '2026-01-01' where vendor = 'none';
