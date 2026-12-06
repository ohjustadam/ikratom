-- 0346_video_library_v2.sql — the video and podcast library (owner ask 2026-11-28).
--
-- WHY. /videos was one list of the 7 tracked YouTube channels' newest uploads:
-- no topics, nothing featured, no search, no podcasts, and a member could not
-- suggest a single video. The AKA channel also repeats a filler short ("Follow
-- the AKA across all platforms.") that crowds the grid.
--
-- WHAT.
--   community_videos
--     * community_id becomes nullable: a single video from a channel we do not
--       follow (channel_name / channel_url say whose it is).
--     * topic: hearings | news | science | stories | interviews | education | promo | other,
--       set by scripts/lib/video-library.mjs (deterministic, free). "promo" is
--       kept out of the grid.
--     * featured: an admin pick, shown first on /videos.
--     * moderation_status: a member's suggestion waits as 'pending' until an
--       admin approves it. Tracked-channel uploads stay 'approved'.
--     * submitted_by_user_id: who suggested it (never shown publicly).
--   external_communities.feed_url: a podcast's RSS feed.
--   podcast_episodes: the newest 30 episodes per followed show (the sync prunes
--     the rest), so the table can never grow past 30 x shows.
--
-- STORAGE. community_videos was 312 kB for 226 rows on 2026-11-28. Member
-- suggestions are capped by the link box's own limits (6 new links an hour, 20
-- a day per member); episodes are capped at 30 per show.
--
-- ROLLBACK.
--   drop table if exists public.podcast_episodes;
--   alter table public.external_communities drop column if exists feed_url;
--   delete from public.community_videos where community_id is null;
--   alter table public.community_videos alter column community_id set not null,
--     drop column if exists channel_name, drop column if exists channel_url,
--     drop column if exists topic, drop column if exists featured,
--     drop column if exists moderation_status, drop column if exists submitted_by_user_id;
--   then re-create the 0260 read policy.

-- ---------------------------------------------------------------- videos
alter table public.community_videos alter column community_id drop not null;

alter table public.community_videos
  add column if not exists channel_name text check (channel_name is null or char_length(channel_name) between 1 and 120),
  add column if not exists channel_url text check (channel_url is null or (channel_url ~ '^https://' and char_length(channel_url) <= 300)),
  add column if not exists topic text not null default 'other'
    check (topic in ('hearings', 'news', 'science', 'stories', 'education', 'promo', 'other')),
  add column if not exists featured boolean not null default false,
  add column if not exists moderation_status text not null default 'approved'
    check (moderation_status in ('pending', 'approved', 'rejected')),
  add column if not exists submitted_by_user_id uuid references public.profiles(id) on delete set null;

-- Every FK to profiles needs its own index (account delete, migration 0338).
create index if not exists ix_community_videos_submitter
  on public.community_videos (submitted_by_user_id) where submitted_by_user_id is not null;

-- A single video must say whose it is.
do $$ begin
  alter table public.community_videos add constraint community_videos_owner_chk
    check (community_id is not null or channel_name is not null);
exception when duplicate_object then null; end $$;

drop policy if exists community_videos_read_visible on public.community_videos;
create policy community_videos_read_visible
  on public.community_videos
  for select
  to public
  using (
    hidden = false
    and moderation_status = 'approved'
    and (
      community_id is null
      or exists (
        select 1 from public.external_communities c
        where c.id = community_videos.community_id and c.is_active = true
      )
    )
  );

-- The member who suggested a video can see it while it waits.
drop policy if exists community_videos_read_own on public.community_videos;
create policy community_videos_read_own
  on public.community_videos
  for select
  to authenticated
  using (submitted_by_user_id = (select auth.uid()));

comment on column public.community_videos.topic is
  'Video library v2 (0346): set by scripts/lib/video-library.mjs topicFor(). promo = channel filler, kept out of the grid.';
comment on column public.community_videos.moderation_status is
  'Video library v2 (0346): member suggestions wait as pending; tracked-channel uploads are approved.';

-- "interviews" (Conversations) was added after the first tagging sample.
-- Named constraints, so the list can change again without guessing names.
alter table public.community_videos drop constraint if exists community_videos_topic_check;
alter table public.community_videos add constraint community_videos_topic_check
  check (topic in ('hearings', 'news', 'science', 'stories', 'interviews', 'education', 'promo', 'other'));

-- ---------------------------------------------------------------- podcasts
alter table public.external_communities
  add column if not exists feed_url text
    check (feed_url is null or (feed_url ~ '^https://' and char_length(feed_url) <= 500));

comment on column public.external_communities.feed_url is
  'Video library v2 (0346): podcast RSS feed. scripts/sync-community-videos.mjs mirrors its newest 30 episodes into podcast_episodes.';

create table if not exists public.podcast_episodes (
  id bigint generated always as identity primary key,
  community_id uuid not null references public.external_communities(id) on delete cascade,
  guid text not null check (char_length(guid) between 1 and 300),
  title text not null check (char_length(title) between 1 and 300),
  link text check (link is null or (link ~ '^https?://' and char_length(link) <= 500)),
  audio_url text check (audio_url is null or (audio_url ~ '^https://' and char_length(audio_url) <= 1000)),
  published_at timestamptz not null,
  duration_s integer check (duration_s is null or duration_s between 0 and 86400),
  topic text not null default 'other'
    check (topic in ('hearings', 'news', 'science', 'stories', 'education', 'promo', 'other')),
  hidden boolean not null default false,
  first_seen_at timestamptz not null default now(),
  unique (community_id, guid)
);

create index if not exists ix_podcast_episodes_feed on public.podcast_episodes (hidden, published_at desc);

alter table public.podcast_episodes enable row level security;

drop policy if exists podcast_episodes_read_visible on public.podcast_episodes;
create policy podcast_episodes_read_visible
  on public.podcast_episodes
  for select
  to public
  using (
    hidden = false
    and exists (
      select 1 from public.external_communities c
      where c.id = podcast_episodes.community_id and c.is_active = true
    )
  );

-- Writes are the sync's (service role) only: no member or admin write path,
-- and one SELECT policy, so no overlapping-policy advisor finding. To drop a
-- show's episodes, an admin turns the show off (is_active), which hides them.

-- New tables get no default grants after 2026-10-30.
grant select on public.podcast_episodes to anon, authenticated;
grant all on public.podcast_episodes to service_role;

alter table public.podcast_episodes drop constraint if exists podcast_episodes_topic_check;
alter table public.podcast_episodes add constraint podcast_episodes_topic_check
  check (topic in ('hearings', 'news', 'science', 'stories', 'interviews', 'education', 'promo', 'other'));

comment on table public.podcast_episodes is
  'Video library v2 (0346): newest 30 episodes per followed podcast (external_communities.feed_url). Audio plays from the host; no bytes touch our infrastructure.';

-- ---------------------------------------------------------------- notices
-- A member who suggested a video hears the outcome, same as a shared link
-- (link_box_notify_decision, 0345). In the database so no admin path can skip it.
create or replace function public.video_suggestion_notify()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if new.submitted_by_user_id is null then return new; end if;
  if new.moderation_status = 'approved' then
    insert into public.notifications (user_id, kind, title, body, link)
    values (new.submitted_by_user_id, 'video_suggestion_approved', 'The video you shared is in the library',
            left(new.title, 200), '/videos?v=' || new.video_id);
  elsif new.moderation_status = 'rejected' then
    insert into public.notifications (user_id, kind, title, body, link)
    values (new.submitted_by_user_id, 'video_suggestion_rejected', 'About the video you shared',
            'A moderator did not add "' || left(new.title, 160) || '" to the library. Thank you for sending it.', '/videos');
  end if;
  return new;
end;
$function$;

drop trigger if exists community_videos_notify_decision on public.community_videos;
create trigger community_videos_notify_decision
  after update of moderation_status on public.community_videos
  for each row
  when (old.moderation_status = 'pending' and new.moderation_status in ('approved', 'rejected'))
  execute function public.video_suggestion_notify();

revoke all on function public.video_suggestion_notify() from public, anon, authenticated;

-- ---------------------------------------------------------------- seed
-- The one followed show with a real feed (Apple Podcasts lookup, 2026-11-28).
update public.external_communities
   set feed_url = 'https://www.kratomscience.com/feed/podcast/'
 where category = 'podcast' and name = 'Kratom Science Podcast' and feed_url is null;
