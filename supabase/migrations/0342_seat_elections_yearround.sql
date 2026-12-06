-- 0342_seat_elections_yearround.sql
--
-- The officials-turnover engine runs all year, not only around the even-year
-- general election (migration 0277 knew one kind of election and one cycle).
-- Two new kinds of seat_elections row and one new status:
--
--   kind 'runoff'   A second round, when nobody won the first one outright
--                   (Georgia's specials, Louisiana). Its own row with its own
--                   date, so the first round's row closes and the runoff's
--                   winner is read from the runoff, never the first round.
--   kind 'vacancy'  A member we list as active who has been missing from their
--                   chamber's own member list on 7 or more daily reads in a row
--                   (official_roster_checks, migration 0339). A review item
--                   only: nobody is retired on an absence. election_date holds
--                   the first day they were missing.
--   status 'vacancy_review'  the open state of a vacancy row. It is NOT
--                   'needs_review' on purpose: the public profile shows the
--                   latest seat row, and the deployed banner code reads a
--                   needs_review row as "Results pending". An unknown status
--                   shows no banner at all, which is right for a vacancy we
--                   have not confirmed.
--
-- A vacancy row is a question for an admin, not a public fact, so the public
-- read policy now leaves kind 'vacancy' out. Admins still read it through
-- "seat_elections: admin write" (for all). The profile page reads with the
-- anon client, so it never sees one.
--
-- Additive: existing rows all satisfy the new checks.
-- Rollback (after closing any new rows):
--   update public.seat_elections set status = 'cancelled' where status = 'vacancy_review';
--   delete from public.seat_elections where kind in ('runoff', 'vacancy');
--   alter table public.seat_elections drop constraint seat_elections_kind_check,
--     add constraint seat_elections_kind_check check (kind in ('regular', 'special'));
--   alter table public.seat_elections drop constraint seat_elections_status_check,
--     add constraint seat_elections_status_check check (status in ('on_ballot', 'incumbent_reelected',
--       'successor_elected', 'needs_review', 'swapped', 'cancelled'));
--   drop policy "seat_elections: public read" on public.seat_elections;
--   create policy "seat_elections: public read" on public.seat_elections for select using (true);

alter table public.seat_elections drop constraint if exists seat_elections_kind_check;
alter table public.seat_elections add constraint seat_elections_kind_check
  check (kind in ('regular', 'special', 'runoff', 'vacancy'));

alter table public.seat_elections drop constraint if exists seat_elections_status_check;
alter table public.seat_elections add constraint seat_elections_status_check
  check (status in ('on_ballot', 'incumbent_reelected', 'successor_elected', 'needs_review', 'swapped', 'cancelled', 'vacancy_review'));

-- The census step looks up open vacancy rows by member every day.
create index if not exists ix_seat_elections_vacancy on public.seat_elections (incumbent_id)
  where kind = 'vacancy' and status = 'vacancy_review';

drop policy if exists "seat_elections: public read" on public.seat_elections;
create policy "seat_elections: public read" on public.seat_elections for select using (kind <> 'vacancy');
