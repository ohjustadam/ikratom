-- 0372_talk_to_each_other.sql
--
-- Tagging that works the same everywhere, group posts with replies and several
-- pictures, and a Message button beside names.
--
-- Everything here only ADDS. The site that is live when this lands keeps
-- working: it never reads the new column, table or functions, and the three
-- functions restated below keep every line they had.
--
--   1. Tag words nobody can take as a username (@everyone, @leaders, @admins,
--      and "group", because a group tag is written @group/<slug>). No member
--      had one of them on 2026-12-24.
--   2. Two notice kinds: coalition_tag (a group was tagged; "groups" setting)
--      and site_tag (the owner tagged everyone, the leaders or the admins;
--      "announcements" setting).
--   3. coalition_posts.parent_post_id: a reply can answer another reply. The
--      key is (parent, thread), so a reply can't hang off another thread.
--   4. coalition_post_images: up to six pictures on a group post, the same
--      shape as forum_post_images (0349). Written only by the service role.
--      get_media_object serves one only to that group's members, and only
--      while it is approved and its post is still up. Posts made before this
--      keep their single photo_id picture and are served as before.
--   5. message_targets: which of these people can I message? The same rule as
--      can_message in get_profile_view (0286), for a whole page in one call.
--   6. closest_member_handle: the one name a mistyped tag most likely meant.
--      Service role only; the server action that calls it is rate limited.
--
-- Rollback:
--   drop function public.closest_member_handle(uuid, text);
--   drop function public.message_targets(uuid[]);
--   drop table public.coalition_post_images;
--   alter table public.coalition_posts drop constraint coalition_posts_parent_fkey,
--     drop constraint coalition_posts_id_thread_uq, drop column parent_post_id;
--   alter table public.profiles drop constraint profiles_username_not_tag_word;
--   restore get_media_object from 0349, notification_category from 0341 and
--   is_reserved_username from 0308.

-- ── 1. Words a username can't be ────────────────────────────────────────────

-- 0308's definition plus the last "or".
create or replace function public.is_reserved_username(p text)
returns boolean
language sql
immutable
set search_path to 'pg_catalog'
as $function$
  with n as (
    select translate(lower(coalesce(p, '')), '013457', 'oieast') as leet,
           regexp_replace(lower(coalesce(p, '')), '[0-9]+', '_', 'g') as plain
  )
  select leet ~ '(^|_)i_?kratom'
      or leet ~ 'moderator'
      or leet ~ 'official'
      or leet ~ '(^|_)admin' or leet ~ 'admin(s|istrator)?($|_)'
      or coalesce((
           select bool_and(w = any (array[
             'ikratom', 'admin', 'admins', 'administrator', 'mod', 'mods', 'moderator', 'official',
             'staff', 'support', 'team', 'help', 'helpdesk', 'desk', 'owner', 'system', 'root',
             'security', 'safety', 'trust', 'verify', 'verified', 'account', 'accounts', 'service',
             'notifications', 'noreply', 'no', 'reply', 'info', 'hello', 'contact', 'anonymous', 'anon']))
             from unnest(string_to_array(plain, '_')) w
            where w <> ''), false)
      -- 0372: words that mean a crowd when tagged.
      or replace(leet, '_', '') = any (array[
           'everyone', 'everybody', 'all', 'here', 'channel', 'leader', 'leaders',
           'group', 'groups', 'coalition', 'coalitions'])
    from n;
$function$;

-- The trigger lets admins past the list above. Nobody at all gets these four,
-- because the tag parser gives them a meaning of their own.
alter table public.profiles drop constraint if exists profiles_username_not_tag_word;
alter table public.profiles add constraint profiles_username_not_tag_word
  check (username is null or lower(username) <> all (array['everyone', 'leaders', 'admins', 'group']));

-- ── 2. Notice kinds ─────────────────────────────────────────────────────────

-- 0341's definition plus coalition_tag and site_tag.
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
    -- 0372: 'coalition_tag', the whole group was tagged.
    when p_kind in ('coalition_discussion','coalition_event','coalition_action','coalition_tag') then 'groups'
    -- 0372: 'site_tag', the owner tagged everyone, the leaders or the admins.
    when p_kind in ('whats_new','gmail_connect_nudge','state_briefing_welcome','site_tag') then 'announcements'
    -- campaigns keep their dedicated notify_*_campaigns gating in
    -- notify_users_for_campaign. Security/personal kinds (new_device,
    -- role_granted_*, intel_tip_approved/rejected, wave_fired) and
    -- admin/owner ops alerts (bop_*, state_flip) are never gated.
    else 'other'
  end;
$function$;

-- ── 3. A reply to a reply, in groups ────────────────────────────────────────

alter table public.coalition_posts add column if not exists parent_post_id uuid;

alter table public.coalition_posts drop constraint if exists coalition_posts_parent_fkey;
alter table public.coalition_posts drop constraint if exists coalition_posts_id_thread_uq;
alter table public.coalition_posts add constraint coalition_posts_id_thread_uq unique (id, thread_id);
alter table public.coalition_posts add constraint coalition_posts_parent_fkey
  foreign key (parent_post_id, thread_id) references public.coalition_posts (id, thread_id)
  on delete set null (parent_post_id);
create index if not exists coalition_posts_parent_idx
  on public.coalition_posts (parent_post_id, thread_id) where parent_post_id is not null;

comment on column public.coalition_posts.parent_post_id is
  'The reply this one answers (0372), always in the same thread. Null = it answers the opening post.';

-- ── 4. Several pictures on a group post ─────────────────────────────────────

create table if not exists public.coalition_post_images (
  id           uuid primary key default gen_random_uuid(),
  photo_id     uuid not null references public.member_photos(id) on delete cascade,
  author_id    uuid not null references public.profiles(id) on delete cascade,
  coalition_id uuid not null references public.coalitions(id) on delete cascade,
  thread_id    uuid not null references public.coalition_threads(id) on delete cascade,
  -- null = the picture belongs to the opening post.
  post_id      uuid references public.coalition_posts(id) on delete cascade,
  position     smallint not null default 0 check (position between 0 and 9),
  status       text not null default 'active' check (status in ('active', 'held', 'removed')),
  reviewed_by  uuid references public.profiles(id) on delete set null,
  reviewed_at  timestamptz,
  created_at   timestamptz not null default now()
);

comment on table public.coalition_post_images is
  'Pictures on group posts and replies (0372). One row per picture; status held = waiting for an admin (accounts under 3 days old). Written only by the service role.';

create unique index if not exists coalition_post_images_photo_uq on public.coalition_post_images (photo_id);
create index if not exists coalition_post_images_thread_idx on public.coalition_post_images (thread_id, post_id, position);
create index if not exists coalition_post_images_post_idx on public.coalition_post_images (post_id) where post_id is not null;
create index if not exists coalition_post_images_group_idx on public.coalition_post_images (coalition_id);
-- Every FK to profiles needs its own index or account delete times out (0338).
create index if not exists coalition_post_images_author_idx on public.coalition_post_images (author_id);
create index if not exists coalition_post_images_reviewer_idx on public.coalition_post_images (reviewed_by) where reviewed_by is not null;
create index if not exists coalition_post_images_held_idx on public.coalition_post_images (created_at) where status = 'held';

alter table public.coalition_post_images enable row level security;

drop policy if exists coalition_post_images_read on public.coalition_post_images;
create policy coalition_post_images_read on public.coalition_post_images
  for select to authenticated
  using ((status = 'active' and public.is_coalition_member(coalition_id))
         or author_id = (select auth.uid())
         or public.is_admin((select auth.uid())));

-- Tables created after 2026-10-30 get no default grants, and members never write here.
revoke all on public.coalition_post_images from anon, authenticated;
grant select on public.coalition_post_images to authenticated;
grant all on public.coalition_post_images to service_role;

-- 0349's definition plus the coalition_post_images branch. A picture that is
-- held or removed there can't be shown through the old photo_id column either.
create or replace function public.get_media_object(p_id uuid)
returns table(r2_key text, content_type text, audience text)
language sql
stable security definer
set search_path to 'public'
as $function$
  select m.r2_key, m.content_type, m.audience
    from public.member_photos m
   where m.id = p_id
     and (m.owner_id = auth.uid()
          or public.is_admin(auth.uid())
          or (m.status = 'active' and m.kind not in ('wall', 'group', 'forum') and public.can_view_audience(m.owner_id, m.audience))
          or (m.status = 'active' and m.kind = 'wall' and exists (
                select 1 from public.wall_posts w
                 where w.photo_id = m.id
                   and public.wall_post_visible(w.wall_owner_id, w.author_id, w.audience, w.status, w.deleted_at)))
          or (m.status = 'active' and m.kind = 'group'
              and not exists (select 1 from public.coalition_post_images x
                               where x.photo_id = m.id and x.status <> 'active')
              and (
                exists (select 1 from public.coalition_threads t
                         where t.photo_id = m.id and t.author_id = m.owner_id and t.deleted_at is null
                           and public.is_coalition_member(t.coalition_id))
                or exists (select 1 from public.coalition_posts c
                            where c.photo_id = m.id and c.author_id = m.owner_id and c.deleted_at is null
                              and public.is_coalition_member(c.coalition_id))
                or exists (select 1 from public.coalition_post_images i
                             join public.coalition_threads t on t.id = i.thread_id
                             left join public.coalition_posts p on p.id = i.post_id
                            where i.photo_id = m.id
                              and i.author_id = m.owner_id
                              and i.status = 'active'
                              and t.deleted_at is null
                              and (i.post_id is null or p.deleted_at is null)
                              and public.is_coalition_member(t.coalition_id))))
          or (m.status = 'active' and m.kind = 'forum' and exists (
                select 1 from public.forum_post_images i
                  join public.forum_threads t on t.id = i.thread_id
                  left join public.forum_posts p on p.id = i.post_id
                 where i.photo_id = m.id
                   and i.author_id = m.owner_id
                   and i.status = 'active'
                   and t.moderation_status = 'approved'
                   and (i.post_id is null
                        or (p.moderation_status = 'approved' and p.deleted_at is null)))));
$function$;

-- ── 5. Who can I message? ───────────────────────────────────────────────────

-- The rule in get_profile_view: signed in, not yourself, no block either way,
-- and their profile audience includes you. public_key is null for someone who
-- has not opened Messages yet; the page then offers to let them know.
create or replace function public.message_targets(p_ids uuid[])
returns table(id uuid, username text, public_key text)
language sql
stable security definer
set search_path to 'public'
as $function$
  select p.id, p.username, p.public_key
    from public.profiles p
    left join public.profile_social s on s.user_id = p.id
   where auth.uid() is not null
     and cardinality(p_ids) <= 300
     and p.id = any (p_ids)
     and p.id <> auth.uid()
     and p.username is not null
     and public.can_view_audience(
           p.id, coalesce(s.profile_audience, public.default_profile_audience(p.profile_visibility)));
$function$;

revoke all on function public.message_targets(uuid[]) from public, anon;
grant execute on function public.message_targets(uuid[]) to authenticated, service_role;

-- ── 6. "Did you mean @…?" ───────────────────────────────────────────────────

create extension if not exists fuzzystrmatch with schema extensions;

-- One name at most, one typo away (two in a long name), never a member who is
-- hidden, locked, or blocked in either direction. Much narrower than the
-- Messages search, which lists any name containing two typed letters (0329).
create or replace function public.closest_member_handle(p_viewer uuid, p_name text)
returns text
language sql
stable security definer
set search_path to 'public', 'extensions'
as $function$
  select p.username
    from public.profiles p
   where p.username is not null
     and length(p_name) between 3 and 30
     and p.id <> p_viewer
     and p.profile_visibility = 'public'
     and p.account_locked_at is null
     and abs(length(p.username) - length(p_name)) <= 2
     and extensions.levenshtein_less_equal(lower(p.username), lower(p_name), 2)
         <= case when length(p_name) >= 8 then 2 else 1 end
     and not exists (
           select 1 from public.user_blocks b
            where (b.blocker_id = p.id and b.blocked_id = p_viewer)
               or (b.blocker_id = p_viewer and b.blocked_id = p.id))
   order by extensions.levenshtein_less_equal(lower(p.username), lower(p_name), 2), p.username
   limit 1;
$function$;

revoke all on function public.closest_member_handle(uuid, text) from public, anon, authenticated;
grant execute on function public.closest_member_handle(uuid, text) to service_role;
