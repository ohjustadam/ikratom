-- 0345_share_it_v2.sql
--
-- Share it v2 (owner yes, 2026-11-28). The smart link box (#1194/#1207) has
-- added 0 links since it launched, and nothing could say whether anyone tried:
-- a look that found an existing story left no trace, an error went to a server
-- log nobody reads, and a member whose link was approved or rejected was never
-- told (the intel_tip_approved notice kind existed; nothing ever sent it).
--
-- Adds, all small and self-pruning (the database is at ~329 MB of the 500 MB
-- free plan, so nothing here may grow without bound):
--   * link_box_daily   one counter per day per outcome. ~20 rows a day.
--   * link_box_log     the debug log: errors and fallbacks only, no member id,
--                      no full link (host only). Pruned to 14 days and 5,000
--                      rows by link_box_heal().
--   * link_box_sharers every member who shared a link that was already waiting
--                      for review, so each gets credit and the outcome, and
--                      their campaign requests are counted.
--   * policy_alerts.campaign_requested / member_note: the member's "ask for a
--     letter campaign" box and their optional one-line note.
--   * link_box_notify_decision: when a member's tip is approved or rejected,
--     by a person or by the review script, the submitter and every co-sharer
--     get one notice. A trigger, so no approval path can forget it.
--   * link_box_bump / link_box_health / link_box_heal: service-role-only RPCs
--     for the counter, the daily self-check and the daily self-heal.
--
-- Rollback:
--   drop trigger link_box_notify_decision on public.policy_alerts;
--   drop function public.link_box_notify_decision(), public.link_box_bump(text,text,text,text),
--     public.link_box_health(), public.link_box_heal();
--   drop table public.link_box_sharers, public.link_box_log, public.link_box_daily;
--   alter table public.policy_alerts drop column campaign_requested, drop column member_note;

create table if not exists public.link_box_daily (
  day      date not null,
  outcome  text not null check (outcome ~ '^[a-z_]{2,40}$'),
  n        integer not null default 0,
  primary key (day, outcome)
);

create table if not exists public.link_box_log (
  id       bigint generated always as identity primary key,
  at       timestamptz not null default now(),
  outcome  text not null check (outcome ~ '^[a-z_]{2,40}$'),
  stage    text check (stage is null or length(stage) <= 40),
  detail   text check (detail is null or length(detail) <= 300),
  host     text check (host is null or length(host) <= 120)
);
create index if not exists link_box_log_at_idx on public.link_box_log (at);

create table if not exists public.link_box_sharers (
  alert_id            uuid not null references public.policy_alerts(id) on delete cascade,
  user_id             uuid not null references public.profiles(id) on delete cascade,
  shared_at           timestamptz not null default now(),
  campaign_requested  boolean not null default false,
  note                text check (note is null or length(note) <= 280),
  notified_at         timestamptz,
  primary key (alert_id, user_id)
);
-- Every FK to profiles needs its own index, or deleting an account times out (0338).
create index if not exists link_box_sharers_user_idx on public.link_box_sharers (user_id);

alter table public.link_box_daily   enable row level security;
alter table public.link_box_log     enable row level security;
alter table public.link_box_sharers enable row level security;

drop policy if exists link_box_daily_admin_read on public.link_box_daily;
create policy link_box_daily_admin_read on public.link_box_daily
  for select to authenticated using (public.is_admin((select auth.uid())));
drop policy if exists link_box_log_admin_read on public.link_box_log;
create policy link_box_log_admin_read on public.link_box_log
  for select to authenticated using (public.is_admin((select auth.uid())));
drop policy if exists link_box_sharers_read on public.link_box_sharers;
create policy link_box_sharers_read on public.link_box_sharers
  for select to authenticated using (user_id = (select auth.uid()) or public.is_admin((select auth.uid())));

-- New tables get no default grants after 2026-10-30. Writes are service role only.
grant select on public.link_box_daily, public.link_box_log, public.link_box_sharers to authenticated;
grant all on public.link_box_daily, public.link_box_log, public.link_box_sharers to service_role;

alter table public.policy_alerts
  add column if not exists campaign_requested boolean not null default false,
  add column if not exists member_note text check (member_note is null or length(member_note) <= 280);
comment on column public.policy_alerts.campaign_requested is
  'Share it v2 (0345): the member ticked "ask for a letter campaign". A moderator decides.';
comment on column public.policy_alerts.member_note is
  'Share it v2 (0345): the member''s optional one-line note. Admin-only; never shown publicly.';

-- ---------------------------------------------------------------- counter
create or replace function public.link_box_bump(p_outcome text, p_stage text default null, p_detail text default null, p_host text default null)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  insert into public.link_box_daily (day, outcome, n)
  values ((now() at time zone 'America/New_York')::date, p_outcome, 1)
  on conflict (day, outcome) do update set n = public.link_box_daily.n + 1;
  if p_detail is not null or p_stage is not null then
    insert into public.link_box_log (outcome, stage, detail, host)
    values (p_outcome, left(p_stage, 40), left(p_detail, 300), left(p_host, 120));
  end if;
end;
$function$;

-- ------------------------------------------------- outcome notices (trigger)
create or replace function public.link_box_notify_decision()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_kind text; v_title text; v_body text; v_link text;
begin
  if new.moderation_status = 'approved' then
    v_kind  := 'intel_tip_approved';
    v_title := 'The link you shared is live';
    v_body  := left('Thank you for keeping watch. "' || coalesce(new.title, 'Your link') || '" is now on iKratom.', 300);
    v_link  := '/alerts/' || new.id;
  else
    v_kind  := 'intel_tip_rejected';
    v_title := 'About the link you shared';
    v_body  := 'A moderator looked at it and didn''t add it this time. Thank you for keeping watch!';
    v_link  := '/alerts/submit';
  end if;

  insert into public.notifications (user_id, kind, title, body, link)
  select u, v_kind, v_title, v_body, v_link
    from (
      select new.submitted_by_user_id as u where new.submitted_by_user_id is not null
      union
      select s.user_id from public.link_box_sharers s where s.alert_id = new.id and s.notified_at is null
    ) x;

  update public.link_box_sharers set notified_at = now()
   where alert_id = new.id and notified_at is null;
  return null;
end;
$function$;

drop trigger if exists link_box_notify_decision on public.policy_alerts;
create trigger link_box_notify_decision
  after update of moderation_status on public.policy_alerts
  for each row
  when (old.moderation_status = 'pending'
        and new.moderation_status in ('approved', 'rejected')
        and old.kind = 'intel_tip')
  execute function public.link_box_notify_decision();

-- ----------------------------------------------------- self-check, self-heal
-- Read-only: is every part of the member path still wired? The daily job
-- (scripts/check-link-box.mjs) pages the owner when one is not.
create or replace function public.link_box_health()
 returns jsonb
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select jsonb_build_object(
    'trigger_ok', exists (select 1 from pg_trigger where tgname = 'link_box_notify_decision' and tgenabled <> 'D'),
    'insert_grant_ok', has_table_privilege('authenticated', 'public.policy_alerts', 'INSERT')
                       and has_column_privilege('authenticated', 'public.policy_alerts', 'id', 'SELECT'),
    'insert_policy_ok', exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'policy_alerts'
                                 and policyname = 'policy_alerts_self_submit' and cmd = 'INSERT'),
    'pending_tips', (select count(*) from public.policy_alerts
                      where kind = 'intel_tip' and moderation_status = 'pending' and submitted_by_user_id is not null),
    'oldest_pending_hours', (select round(extract(epoch from now() - min(created_at)) / 3600) from public.policy_alerts
                              where kind = 'intel_tip' and moderation_status = 'pending' and submitted_by_user_id is not null),
    'campaign_requests_open', (select count(*) from public.policy_alerts
                                where kind = 'intel_tip' and moderation_status = 'pending' and campaign_requested)
                              + (select count(*) from public.link_box_sharers s join public.policy_alerts a on a.id = s.alert_id
                                  where s.campaign_requested and a.moderation_status = 'pending'),
    'missed_notices', (select count(*) from public.link_box_sharers s join public.policy_alerts a on a.id = s.alert_id
                        where s.notified_at is null and a.moderation_status in ('approved', 'rejected')),
    'log_rows', (select count(*) from public.link_box_log),
    'bytes', pg_total_relation_size('public.link_box_log') + pg_total_relation_size('public.link_box_daily')
             + pg_total_relation_size('public.link_box_sharers')
  );
$function$;

-- Writes, all bounded: tells co-sharers the trigger missed, prunes the log to
-- 14 days and 5,000 rows, and the counters to 400 days.
create or replace function public.link_box_heal()
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_notified int := 0; v_log int := 0; v_daily int := 0;
begin
  with missed as (
    select s.alert_id, s.user_id, a.moderation_status, a.title
      from public.link_box_sharers s join public.policy_alerts a on a.id = s.alert_id
     where s.notified_at is null and a.moderation_status in ('approved', 'rejected')
     limit 500
  ), sent as (
    insert into public.notifications (user_id, kind, title, body, link)
    select user_id,
           case when moderation_status = 'approved' then 'intel_tip_approved' else 'intel_tip_rejected' end,
           case when moderation_status = 'approved' then 'The link you shared is live' else 'About the link you shared' end,
           case when moderation_status = 'approved'
                then left('Thank you for keeping watch. "' || coalesce(title, 'Your link') || '" is now on iKratom.', 300)
                else 'A moderator looked at it and didn''t add it this time. Thank you for keeping watch!' end,
           case when moderation_status = 'approved' then '/alerts/' || alert_id else '/alerts/submit' end
      from missed
    returning 1
  ), marked as (
    -- Only the rows just told, so a backlog past 500 is told on the next run.
    update public.link_box_sharers s set notified_at = now()
      from missed m where s.alert_id = m.alert_id and s.user_id = m.user_id
    returning 1
  )
  select count(*) into v_notified from sent;

  delete from public.link_box_log where at < now() - interval '14 days';
  get diagnostics v_log = row_count;
  delete from public.link_box_log where id <= (select max(id) - 5000 from public.link_box_log);
  delete from public.link_box_daily where day < current_date - 400;
  get diagnostics v_daily = row_count;

  return jsonb_build_object('notified', v_notified, 'log_pruned', v_log, 'daily_pruned', v_daily);
end;
$function$;

revoke all on function public.link_box_bump(text, text, text, text) from public, anon, authenticated;
revoke all on function public.link_box_notify_decision() from public, anon, authenticated;
revoke all on function public.link_box_health() from public, anon, authenticated;
revoke all on function public.link_box_heal() from public, anon, authenticated;
grant execute on function public.link_box_bump(text, text, text, text) to service_role;
grant execute on function public.link_box_health() to service_role;
grant execute on function public.link_box_heal() to service_role;
