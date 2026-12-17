-- 0358_bop_late_story_pings.sql
--
-- WHY (owner report 2026-12-17): four "CA: kratom in a news release" pings in
-- 30 seconds, all for /admin/bop-monitor, for two CDPH press releases from
-- January 16 and May 1, 2026. Two gaps that 0304 left open:
--   1. The CDPH news page lists each release twice: a link with the bare
--      title, and a card whose text is the title plus its date and first
--      sentence, with no URL. 0304's same-story check needed the titles to
--      match, so each release pinged twice.
--   2. The agency watch first read those releases seven and eleven months
--      after they came out (the page had given it nothing since 2026-10-25).
--      It is not a new source, so is_baseline did not cover them, and an old
--      story pinged as if it were news. The same rows also put three pending
--      items in the intel queue (bop_auto_emit_policy_alert).
--
-- NOW:
--   * Same story = same title once entities and punctuation are stripped, or
--     one title is the other plus more words (both at least 24 letters long).
--   * A finding is old when the latest date written in it, or in a twin from
--     the same source, is more than 45 days before it was found ("November
--     2026" counts as November 30). An old PRESS RELEASE never pings and never
--     opens an intel item: that story already went through the news feed.
--     Old minutes or agendas still ping, since a hostile proposal found late
--     can still be in progress, but their intel item waits in the queue
--     instead of publishing itself.
--   * One ping per source per 6 hours: the page lists the rest. A hostile
--     finding still pings after a milder one did.
--   * A failure in any of these checks is logged and skipped, so it can never
--     stop the scraper from saving a finding.
-- The /admin/bop-monitor page still lists every finding; only pings and intel
-- items change.
--
-- ROLLBACK:
--   re-run the notify_admins_on_bop_finding body from 0304_bop_admin_alert_once.sql
--   re-run the bop_auto_emit_policy_alert body from 0279_bop_baseline_and_emit.sql
--   drop function if exists public.bop_finding_is_old(public.bop_findings);
--   drop function if exists public.bop_same_story(text, text);
--   drop function if exists public.bop_story_key(text);
--   drop function if exists public.bop_latest_date(text);

-- Title -> comparison key: lower case, HTML entities and punctuation removed.
create or replace function public.bop_story_key(p_title text)
returns text
language sql
immutable
set search_path = public
as $$
  select left(regexp_replace(regexp_replace(lower(coalesce(p_title, '')),
           '&#?[a-z0-9]+;', '', 'g'), '[^a-z0-9]+', '', 'g'), 300)
$$;

-- Two keys name the same story: equal (as 0304 compared them, first 120
-- letters), or one is the other plus more words.
create or replace function public.bop_same_story(a text, b text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select coalesce(a, '') <> '' and coalesce(b, '') <> ''
     and (left(a, 120) = left(b, 120)
          or (least(length(a), length(b)) >= 24
              and (starts_with(a, b) or starts_with(b, a))))
$$;

-- The latest date written in a text: "May 1, 2026", "Sept. 3 2025",
-- "11/15/2026" or "2026-11-15". Null when there is none.
create or replace function public.bop_latest_date(p_text text)
returns date
language plpgsql
immutable
set search_path = public
as $$
declare
  s text := lower(left(coalesce(p_text, ''), 20000));
  m text[];
  d date;
  best date;
begin
  for m in select regexp_matches(s,
      '\m(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(\d{4})',
      'g') loop
    begin
      d := make_date(m[3]::int,
                     position(left(m[1], 3) in 'janfebmaraprmayjunjulaugsepoctnovdec') / 3 + 1,
                     m[2]::int);
      if d >= date '2000-01-01' and (best is null or d > best) then best := d; end if;
    exception when others then null;
    end;
  end loop;

  -- "November 2026" (a monthly report's title) counts as the month's last
  -- day, so a report for the coming month never reads as old.
  for m in select regexp_matches(s,
      '\m(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?,?\s+(\d{4})(?!\d)',
      'g') loop
    begin
      d := (make_date(m[2]::int,
                      position(left(m[1], 3) in 'janfebmaraprmayjunjulaugsepoctnovdec') / 3 + 1,
                      1) + interval '1 month - 1 day')::date;
      if d >= date '2000-01-01' and (best is null or d > best) then best := d; end if;
    exception when others then null;
    end;
  end loop;

  for m in select regexp_matches(s, '(?<!\d)(\d{1,2})/(\d{1,2})/(\d{4})(?!\d)', 'g') loop
    begin
      d := make_date(m[3]::int, m[1]::int, m[2]::int);
      if d >= date '2000-01-01' and (best is null or d > best) then best := d; end if;
    exception when others then null;
    end;
  end loop;

  for m in select regexp_matches(s, '(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)', 'g') loop
    begin
      d := make_date(m[1]::int, m[2]::int, m[3]::int);
      if d >= date '2000-01-01' and (best is null or d > best) then best := d; end if;
    exception when others then null;
    end;
  end loop;

  return best;
end;
$$;

-- A finding is old when the latest date in it, or in a same-story twin from
-- the same source (the CDPH card carries the date its link lacks), is more
-- than 45 days before it was found.
create or replace function public.bop_finding_is_old(p public.bop_findings)
returns boolean
language plpgsql
stable
set search_path = public
as $$
declare
  v_key text := public.bop_story_key(p.title);
  v_twins text;
  v_date date;
begin
  select string_agg(concat_ws(' ', f.title, f.snippet), ' ')
    into v_twins
    from public.bop_findings f
   where f.source_id = p.source_id
     and f.id <> p.id
     and public.bop_same_story(public.bop_story_key(f.title), v_key);

  v_date := public.bop_latest_date(
    concat_ws(' ', p.title, p.snippet, left(p.pdf_text, 4000), v_twins));

  return v_date is not null
     and v_date < (coalesce(p.found_at, now()) at time zone 'America/New_York')::date - 45;
end;
$$;

revoke execute on function public.bop_story_key(text) from public, anon, authenticated;
revoke execute on function public.bop_same_story(text, text) from public, anon, authenticated;
revoke execute on function public.bop_latest_date(text) from public, anon, authenticated;
revoke execute on function public.bop_finding_is_old(public.bop_findings) from public, anon, authenticated;

-- The admin ping (0304), with the three new gates.
create or replace function public.notify_admins_on_bop_finding()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_src record;
  v_what text;
  v_key text;
  v_hostile boolean;
  v_skip boolean := false;
begin
  if new.admin_notified_at is not null then return new; end if;
  -- Only once the AI agrees. The regex-only ping before the AI pass is what
  -- doubled every alert; the AI pass follows within the hour.
  if new.ai_relevance is distinct from 'kratom_direct'
     or coalesce(new.ai_confidence, 0) < 0.7 then
    return new;
  end if;

  -- From here the finding is settled either way: it pings now or never.
  new.admin_notified_at := now();

  -- A human already ruled on it, or it is a new source's backlog.
  if new.reviewed_relevance is not null or new.is_baseline then return new; end if;

  select board_name, surface, kind into v_src
    from public.bop_sources where id = new.source_id;
  v_hostile := coalesce(new.ai_severity, new.classified_severity) = 'hostile_proposal';
  v_key := public.bop_story_key(new.title);
  v_what := case
    when v_src.kind = 'news' or v_src.surface ~* '(news|press)' then 'news release'
    when v_src.kind in ('rules', 'rule_proposal')
      or v_src.surface ~* '(rule|bulletin|register)' then 'rule notice'
    when v_src.surface ~* '(agenda|meeting|minutes)' then 'meeting document'
    else 'state document'
  end;

  begin
    v_skip :=
      -- An old press release the watch only now reached (0358).
      (v_what = 'news release' and public.bop_finding_is_old(new))
      -- The same story already pinged in this state (0304; prefix twins 0358).
      or (v_key <> '' and exists (
            select 1
              from public.bop_findings f
             where f.state = new.state
               and f.id <> new.id
               and f.admin_notified_at is not null
               and (f.url is null or new.url is null or f.url = new.url)
               and public.bop_same_story(public.bop_story_key(f.title), v_key)))
      -- This source already pinged in the last 6 hours; the page lists the
      -- rest. A hostile finding still pings after a milder one (0358).
      or (v_src.board_name is not null and exists (
            select 1
              from public.notifications n
             where n.kind = 'bop_finding_direct'
               and n.created_at > now() - interval '6 hours'
               and n.body like v_src.board_name || ' · %'
               and (n.title like '🚨%' or not v_hostile)));
  exception when others then
    raise warning 'notify_admins_on_bop_finding: gate check failed for finding %: %', new.id, sqlerrm;
    v_skip := false;
  end;
  if v_skip then return new; end if;

  insert into public.notifications (user_id, kind, title, body, link)
  select p.id,
         'bop_finding_direct',
         case when v_hostile
              then '🚨 ' || new.state || ': possible anti-kratom action in a ' || v_what
              else '⚠ ' || new.state || ': kratom in a ' || v_what
         end,
         left(coalesce(v_src.board_name || ' · ', '') || coalesce(new.title, ''), 240),
         '/admin/bop-monitor'
    from public.profiles p
   where p.is_admin = true or p.is_owner = true
  on conflict do nothing;

  return new;
end;
$$;

revoke execute on function public.notify_admins_on_bop_finding() from public, anon, authenticated;

-- The intel item (0279), skipping old stories and twins of one already opened.
create or replace function public.bop_auto_emit_policy_alert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_alert_id uuid;
  v_src record;
  v_kind text;
  v_status text;
  v_title text;
  v_body text;
  v_skip boolean := false;
  v_old boolean := false;
  v_news boolean;
begin
  -- Only fire on the transition where AI classification was just set.
  if new.ai_classified_at is null then return new; end if;
  if tg_op = 'UPDATE' and old.ai_classified_at is not null then
    return new;
  end if;

  -- Confidence + double-signal gates (unchanged from 0098).
  if new.ai_relevance is distinct from 'kratom_direct' then return new; end if;
  if new.ai_severity is distinct from 'hostile_proposal' then return new; end if;
  if coalesce(new.ai_confidence, 0) < 0.85 then return new; end if;
  if new.classified_relevance is distinct from 'kratom_direct' then return new; end if;
  if new.alert_emitted_at is not null then return new; end if;

  select board_name, kind, surface into v_src from public.bop_sources where id = new.source_id;
  v_news := v_src.kind = 'news' or coalesce(v_src.surface, '') ~* '(news|press)';

  -- An old press release the watch only now reached, or a twin of a finding
  -- from the same source that already opened an intel item (0358). An old
  -- meeting document still opens one, but it waits in the queue.
  begin
    v_old := public.bop_finding_is_old(new);
    v_skip := (v_old and v_news)
      or exists (
           select 1
             from public.bop_findings f
            where f.source_id = new.source_id
              and f.id <> new.id
              and f.alert_emitted_at is not null
              and (f.url is null or new.url is null or f.url = new.url)
              and public.bop_same_story(public.bop_story_key(f.title),
                                        public.bop_story_key(new.title)));
  exception when others then
    raise warning 'bop_auto_emit_policy_alert: gate check failed for finding %: %', new.id, sqlerrm;
    v_skip := false;
  end;
  if v_skip then return new; end if;

  v_kind := case
    when v_src.kind in ('rules', 'rule_proposal') then 'rule_filed'
    when v_src.kind = 'news' then 'news_break'
    else 'bop_hearing'
  end;
  v_status := case
    when new.is_baseline or v_src.kind = 'news' or v_old then 'pending'
    else 'approved'
  end;

  v_title := '🚨 ' || new.state || ' · ' || coalesce(v_src.board_name, 'State agency')
          || ': ' || left(coalesce(new.title, ''), 120);
  v_body := 'Auto-detected by the state agency watch + AI classifier (confidence '
         || round(new.ai_confidence * 100) || '%).'
         || E'\n\n'
         || 'What the AI found: ' || coalesce(new.ai_reasoning, '(no reasoning recorded)')
         || E'\n\n'
         || 'Source: ' || coalesce(new.url, '(no direct URL)')
         || case when new.is_baseline
                 then E'\n\nFound on this source''s first scan, so it may be old: check the date before acting.'
                 when v_old
                 then E'\n\nThe newest date in it is more than 45 days before it was found, so it may be old: check the date before acting.'
                 else '' end;

  begin
    insert into public.policy_alerts (
      kind, severity, title, body, locality, source_url,
      moderation_status, action_required
    ) values (
      v_kind,
      'alert', -- not 'critical'; that is reserved for confirmed-enacted
      left(v_title, 300),
      v_body,
      new.state,
      new.url,
      v_status,
      true
    )
    returning id into v_alert_id;
  exception when others then
    raise warning 'bop_auto_emit_policy_alert: alert insert failed for finding %: %', new.id, sqlerrm;
    return new;
  end;

  update public.bop_findings
     set alert_emitted_at = now(),
         alert_id = v_alert_id
   where id = new.id;

  return new;
end;
$$;

revoke execute on function public.bop_auto_emit_policy_alert() from public, anon, authenticated;
