-- 0371_officials_verify_by.sql
--
-- WHY (owner, 2026-12-22): every official gets a date by which someone must
-- check they are still in office, "with an end date on everyone that triggers
-- a check". seat_elections.handover_date covers only elected state seats on a
-- ballot we track: 5,300 officials (city and county, 221 state senators, some
-- executives) have no end date anywhere, so nothing ever made them due.
--
--   verify_by          the day this person is due a check: 30 days before their
--                      term ends; with no end date, 90 days after we last saw
--                      them in office.
--   last_confirmed_at  the last time an official source showed them in office.
--   confirmed_by       that source: a page address, or the public dataset.
--
-- The trigger keeps the first true by construction, whoever writes the row. The
-- daily job (scripts/settle-officials.mjs) settles everyone who is due.
--
-- official_followups: what is still open about a person. 'not_confirmed' says
-- why we could not confirm them; 'missing_details' lists what a new official's
-- record still lacks, retried daily for 30 days. Admins only.
--
-- Rollback:
--   drop trigger legislators_verify_by on public.legislators;
--   drop function public.legislators_set_verify_by();
--   drop table public.official_followups;
--   alter table public.legislators drop column verify_by, drop column last_confirmed_at, drop column confirmed_by;

alter table public.legislators
  add column if not exists verify_by date,
  add column if not exists last_confirmed_at timestamptz,
  add column if not exists confirmed_by text;

comment on column public.legislators.verify_by is 'The day this official is due a check that they are still in office (scripts/settle-officials.mjs).';
comment on column public.legislators.last_confirmed_at is 'The last time an official source showed them in office.';
comment on column public.legislators.confirmed_by is 'That source: a page address or the public dataset.';

-- Where everyone stands today. City and county rows are only ever stamped when their own page or directory was read.
update public.legislators l set
  last_confirmed_at = coalesce(l.last_synced_at, l.created_at),
  confirmed_by = case
    when l.level = 'federal' then 'unitedstates/congress-legislators'
    when l.level = 'state' and l.openstates_id is not null then 'openstates/people'
    else coalesce(rtrim(substring(l.verified_sources_md from 'https?://[^ )\]>"\s]+'), '.,;'), l.website, 'added by hand') end,
  verify_by = case
    when l.term_end_date is null then (coalesce(l.last_synced_at, l.created_at) at time zone 'America/New_York')::date + 90
    else l.term_end_date - 30 end
where l.active and l.verify_by is null;

create or replace function public.legislators_set_verify_by() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    -- A record is made from a source that names them in office.
    new.last_confirmed_at := coalesce(new.last_confirmed_at, now());
    new.confirmed_by := coalesce(new.confirmed_by, rtrim(substring(new.verified_sources_md from 'https?://[^ )\]>"\s]+'), '.,;'), new.website);
  end if;
  if not new.active then return new; end if;
  if new.verify_by is null
     or (tg_op = 'UPDATE' and new.verify_by is not distinct from old.verify_by
         and (new.term_end_date is distinct from old.term_end_date or not old.active)) then
    new.verify_by := case
      when new.term_end_date is not null then new.term_end_date - 30
      else (coalesce(new.last_confirmed_at, now()) at time zone 'America/New_York')::date + 90 end;
  end if;
  return new;
end $$;

drop trigger if exists legislators_verify_by on public.legislators;
create trigger legislators_verify_by before insert or update of term_end_date, active, verify_by on public.legislators
  for each row execute function public.legislators_set_verify_by();

create index if not exists legislators_verify_by_idx on public.legislators (verify_by) where active;

create table if not exists public.official_followups (
  id            uuid primary key default gen_random_uuid(),
  legislator_id uuid not null references public.legislators(id) on delete cascade,
  kind          text not null check (kind in ('not_confirmed', 'missing_details')),
  detail        text not null,                  -- the reason, or what is still missing
  first_on      date not null,
  last_on       date not null,                  -- the day the detail last changed
  closed_on     date,
  constraint official_followups_one_per_kind unique (legislator_id, kind)
);
alter table public.official_followups enable row level security;
drop policy if exists "admins read official followups" on public.official_followups;
create policy "admins read official followups" on public.official_followups
  for select to authenticated using (public.is_admin((select auth.uid())));
grant select on public.official_followups to authenticated;
grant all on public.official_followups to service_role;
