-- 0341_before_the_vote.sql
--
-- "Before the Vote" (owner yes, 2026-11-28). Local kratom bans keep passing
-- before members hear of them: 62 of the 65 local bans recorded since May were
-- first alerted AFTER the vote. The dry run behind this migration found why:
--   * a third of recent local kratom stories describe a vote that is STILL
--     PENDING, but almost none state its date (1 of 22);
--   * the meeting finder does find the dates on official agenda pages, but
--     every meeting it held for review has passed unreviewed (8 of 8), so no
--     reminder went out.
--
-- This adds the record that connects the two: a local_vote_watch is one place
-- where a kratom vote is pending, pinned to a state, opened by an approved news
-- alert. scripts/watch-pending-votes.mjs writes it and gives in-state members a
-- heads-up; discovery searches the place for the date; auto-approve-meetings.mjs
-- treats a watch as the second, independent source that lets a code-verified
-- agenda meeting publish (scripts/lib/meeting-autoapprove.mjs).
--
-- Also:
--   * policy_alerts.vote_watch_checked_at, so each alert is read once;
--   * the 'vote_watch' notification kind joins the 'meetings' category, so a
--     member who muted meeting notices is not sent these either.
--
-- Rollback:
--   drop table public.local_vote_watches;
--   alter table public.policy_alerts drop column vote_watch_checked_at;
--   re-run the 0327 notification_category definition.

create table if not exists public.local_vote_watches (
  id              uuid primary key default gen_random_uuid(),
  state           text not null check (state ~ '^[A-Z]{2}$'),
  place           text not null check (length(place) between 2 and 120),
  place_key       text not null check (length(place_key) between 2 and 120),
  body_name       text check (length(body_name) <= 200),
  stage           text not null default 'proposed'
                  check (stage in ('proposed','first_reading','hearing','final_vote','other')),
  status          text not null default 'pending'
                  check (status in ('pending','decided','expired')),
  next_vote_date  date,
  date_quote      text check (length(date_quote) <= 300),
  first_seen_at   timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  first_alert_id  uuid references public.policy_alerts(id) on delete set null,
  last_alert_id   uuid references public.policy_alerts(id) on delete set null,
  source_url      text check (length(source_url) <= 2000),
  meeting_id      uuid references public.municipal_meetings(id) on delete set null,
  notified_at     timestamptz,
  notified_count  integer not null default 0,
  decided_at      timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

comment on table public.local_vote_watches is
  'One place where a local kratom vote is pending (Before the Vote, 0341). Written only by scripts/watch-pending-votes.mjs (service role). Public facts from approved news alerts; no member data.';

-- One open watch per place. A place can be watched again after a decision.
create unique index if not exists local_vote_watches_open_uq
  on public.local_vote_watches (state, place_key) where status = 'pending';
create index if not exists local_vote_watches_first_alert_idx on public.local_vote_watches (first_alert_id);
create index if not exists local_vote_watches_last_alert_idx  on public.local_vote_watches (last_alert_id);
create index if not exists local_vote_watches_meeting_idx     on public.local_vote_watches (meeting_id);

alter table public.local_vote_watches enable row level security;

drop policy if exists local_vote_watches_read on public.local_vote_watches;
create policy local_vote_watches_read on public.local_vote_watches
  for select to anon, authenticated using (true);

-- Tables created after 2026-10-30 get no default grants (memory: supabase-public-grants-oct30).
grant select on public.local_vote_watches to anon, authenticated;
grant all on public.local_vote_watches to service_role;

alter table public.policy_alerts
  add column if not exists vote_watch_checked_at timestamptz;

comment on column public.policy_alerts.vote_watch_checked_at is
  'When watch-pending-votes.mjs read this alert for a pending local vote (0341). Null = not read yet.';

-- The 0327 definition with 'vote_watch' added to the meetings category.
create or replace function public.notification_category(p_kind text)
 returns text
 language sql
 immutable
 set search_path to ''
as $function$
  select case
    when p_kind in ('bill_action','bill_status','bill_status_change') then 'bills'
    when p_kind in ('reps_added') then 'local_reps'
    -- 'national_news' added 2026-09-20 with the country-wide digest.
    when p_kind in ('state_news','policy_alert','national_news') then 'news'
    -- 0341: 'vote_watch', the Before the Vote heads-up.
    when p_kind in ('meeting','meeting_reminder','meeting_upcoming','meeting_live','bill_meeting_reminder','bop_hearing','vote_watch') then 'meetings'
    when p_kind in ('forum_new_thread','forum_reply','thread_reply','post_reply') then 'community'
    -- 0327: groups the member joined. Join requests and mentions stay 'other'.
    when p_kind in ('coalition_discussion','coalition_event','coalition_action') then 'groups'
    when p_kind in ('whats_new','gmail_connect_nudge','state_briefing_welcome') then 'announcements'
    -- campaigns keep their dedicated notify_*_campaigns gating in
    -- notify_users_for_campaign. Security/personal kinds (new_device,
    -- role_granted_*, intel_tip_approved/rejected, wave_fired) and
    -- admin/owner ops alerts (bop_*, state_flip) are never gated.
    else 'other'
  end;
$function$;
