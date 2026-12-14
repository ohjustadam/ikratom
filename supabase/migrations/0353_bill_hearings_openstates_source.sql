-- 0353_bill_hearings_openstates_source.sql — a third source of "hearing set"
-- heads-ups (PJ round 6 follow-up, 2026-12-13).
--
-- 0351 read upcoming committee hearings from NJ's own agendas and from
-- LegiScan getBill's calendar. LegiScan's calendar is only read when a bill's
-- change_hash moves, so outside New Jersey a hearing could be set and held
-- before we saw it. scripts/sync-openstates-hearings.mjs now reads OpenStates'
-- events API daily for every in-session state with a tracked bill and records
-- what it finds here with source 'openstates'. dedupe_key is unchanged
-- ("<state>:<bill number key>:<date>"), so a hearing seen by two sources is
-- still one row and one alert.
--
-- Rollback (only once no row uses it):
--   delete from public.bill_hearings where source = 'openstates';
--   alter table public.bill_hearings drop constraint bill_hearings_source_check;
--   alter table public.bill_hearings add constraint bill_hearings_source_check
--     check (source in ('nj_leg', 'legiscan'));

alter table public.bill_hearings drop constraint if exists bill_hearings_source_check;
alter table public.bill_hearings add constraint bill_hearings_source_check
  check (source in ('nj_leg', 'legiscan', 'openstates'));

comment on table public.bill_hearings is
  'Upcoming committee hearings for tracked bills (NJ agendas, LegiScan calendar, OpenStates events). One row per state:bill:date; alert_id = the heads-up it raised.';
