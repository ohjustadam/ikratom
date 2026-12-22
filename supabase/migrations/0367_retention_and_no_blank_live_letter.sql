-- 0367_retention_and_no_blank_live_letter.sql
--
-- The database was at 80% of the free 500 MB on 2026-12-22 (writes stop at
-- 100%). The owner approved an eight-step cleanup that day; this file holds
-- the parts that must keep holding afterwards.
--
-- 1. prune_retention() (0300) now keeps:
--    * scraper_runs: 35 days, was 90. NOT 30: legiscan-budget.mjs and
--      egress-budget.mjs count runs back to the start of the month or billing
--      cycle, up to 31 days. Always kept, however old: each source's newest
--      row of every status (so "last success" survives a run of failures) and
--      every egress_watchdog row (the only history of database size).
--    * ai_jobs: 90 days. Nothing reads further back than a day; the admin
--      page lists the newest 500.
--    * campaign_auto_approve_decisions: 90 days. The admin page lists the
--      newest 100.
--    state_briefings is unchanged.
-- 2. A letter can't be live with no text. The cleanup emptied the text and
--    recipient list of old rejected and superseded drafts, and an admin can
--    still approve one from the pending page; an empty recipient list would
--    then mean "everyone in those roles". The rows themselves stay: deleting
--    one clears policy_alerts.campaign_id, and trg_auto_campaign_on_alert
--    would write the letter again.
--
-- Rollback: re-run 0300_prune_retention.sql after
--   drop function if exists public.prune_retention(boolean, integer);
--   alter table public.campaigns drop constraint if exists campaigns_live_has_text;

alter table public.campaigns drop constraint if exists campaigns_live_has_text;
alter table public.campaigns
  add constraint campaigns_live_has_text check (not active or btrim(body_template) <> '');

-- The returned columns change, so the function has to be dropped first.
drop function if exists public.prune_retention(boolean, integer);

create function public.prune_retention(p_apply boolean default false, p_limit integer default 5000)
returns table (briefings integer, scraper_runs integer, ai_jobs integer, decisions integer)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  b integer;
  s integer;
  a integer;
  d integer;
begin
  create temp table _prune_briefings on commit drop as
    select x.id from (
      select sb.id, sb.state, sb.manual_addendum_md,
             row_number() over (partition by sb.state order by sb.generated_at desc) rn
      from public.state_briefings sb
      where not sb.is_active
    ) x
    left join public.state_briefings act on act.state = x.state and act.is_active
    where x.rn > 3
      and (x.manual_addendum_md is null or x.manual_addendum_md = act.manual_addendum_md)
    limit p_limit;

  create temp table _prune_runs on commit drop as
    select r.id from public.scraper_runs r
    where r.started_at < now() - interval '35 days'
      and r.source <> 'egress_watchdog'
      and r.id not in (
        select distinct on (source, status) id
        from public.scraper_runs order by source, status, started_at desc
      )
    limit p_limit;

  create temp table _prune_ai on commit drop as
    select j.id from public.ai_jobs j
    where j.created_at < now() - interval '90 days'
    limit p_limit;

  create temp table _prune_decisions on commit drop as
    select c.id from public.campaign_auto_approve_decisions c
    where c.decided_at < now() - interval '90 days'
    limit p_limit;

  if p_apply then
    delete from public.state_briefings where id in (select id from _prune_briefings);
    get diagnostics b = row_count;
    delete from public.scraper_runs where id in (select id from _prune_runs);
    get diagnostics s = row_count;
    delete from public.ai_jobs where id in (select id from _prune_ai);
    get diagnostics a = row_count;
    delete from public.campaign_auto_approve_decisions where id in (select id from _prune_decisions);
    get diagnostics d = row_count;
  else
    select count(*) into b from _prune_briefings;
    select count(*) into s from _prune_runs;
    select count(*) into a from _prune_ai;
    select count(*) into d from _prune_decisions;
  end if;

  return query select b, s, a, d;
end;
$$;

revoke all on function public.prune_retention(boolean, integer) from public, anon, authenticated;
grant execute on function public.prune_retention(boolean, integer) to service_role;
