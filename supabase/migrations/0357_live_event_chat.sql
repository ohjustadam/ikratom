-- 0357_live_event_chat.sql
--
-- Watch-party chat on every hearing page (/live/<slug>), owner ask 2026-12-15:
-- "live watch parties and a comment section with the video, similar to
-- YouTube". On the group-chat pattern (0291), with two differences:
--
--   * Anyone can READ, like a YouTube live chat, so the page works for people
--     who are not members yet. Only signed-in members POST. Authors render by
--     @username only (get_public_profiles, which anon may call).
--   * Posting is open from a day before the start until the page leaves the
--     home page (feature_until, else a week after the start). After that the
--     chat stays as the record of what people said while it happened.
--
-- Realtime: the client subscribes only for signed-in members (it sets the JWT
-- first, AGENTS.md pitfall 1), which keeps a crowd of visitors off the free
-- tier's realtime connection cap. It filters on event_id, a non-PK column, so
-- DELETE events need REPLICA IDENTITY FULL (pitfall 2).
--
-- Reports: a new target, live_chat_message, on the ONE report system (0288).
-- report_content() is replaced whole, as it stands in production after 0307,
-- with one more branch; nothing else in it changes.
--
-- Rollback:
--   alter publication supabase_realtime drop table public.live_event_messages;
--   drop table public.live_event_messages;
--   restore 0307's report_content body and the constraint without live_chat_message.

create table if not exists public.live_event_messages (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references public.live_events(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  body        text not null check (char_length(body) between 1 and 500),
  created_at  timestamptz not null default now()
);
create index if not exists ix_live_event_messages_room
  on public.live_event_messages (event_id, created_at desc);
-- Also the index the FK to profiles needs, so deleting an account stays fast
-- (0338), and the "same line from the same member in the last minute" check.
create index if not exists ix_live_event_messages_user
  on public.live_event_messages (user_id, created_at desc);

alter table public.live_event_messages enable row level security;
alter table public.live_event_messages replica identity full;

/** True while members may post on this event's chat. */
create or replace function public.live_chat_open(p_event uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.live_events e
     where e.id = p_event
       and e.active
       and now() >= e.starts_at - interval '1 day'
       and now() <= coalesce(e.feature_until, e.starts_at + interval '7 days')
  );
$$;
revoke all on function public.live_chat_open(uuid) from public;
grant execute on function public.live_chat_open(uuid) to anon, authenticated, service_role;

drop policy if exists "live_chat: anyone reads an active event" on public.live_event_messages;
create policy "live_chat: anyone reads an active event" on public.live_event_messages
  for select to anon, authenticated
  using (exists (select 1 from public.live_events e where e.id = event_id and e.active) or public.is_admin(auth.uid()));

drop policy if exists "live_chat: members post while it is open" on public.live_event_messages;
create policy "live_chat: members post while it is open" on public.live_event_messages
  for insert to authenticated
  with check (user_id = auth.uid() and public.live_chat_open(event_id));

drop policy if exists "live_chat: author or admin deletes" on public.live_event_messages;
create policy "live_chat: author or admin deletes" on public.live_event_messages
  for delete to authenticated
  using (user_id = auth.uid() or public.is_admin(auth.uid()));

-- Explicit grants (required for new public tables from 2026-10-30). No UPDATE:
-- a chat line is posted or deleted, never edited.
revoke all on public.live_event_messages from anon, authenticated;
grant select on public.live_event_messages to anon;
grant select, insert, delete on public.live_event_messages to authenticated;
grant all on public.live_event_messages to service_role;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'live_event_messages'
  ) then
    execute 'alter publication supabase_realtime add table public.live_event_messages';
  end if;
end $$;

-- ---- the report target --------------------------------------------------------
alter table public.content_reports drop constraint if exists content_reports_type_chk;
alter table public.content_reports add constraint content_reports_type_chk check (target_type in (
    'member_photo', 'profile', 'lounge_message', 'story', 'community_video',
    'dm_user', 'group_post', 'group_thread', 'group_event', 'group_chat_message',
    'group_resource', 'wall_post', 'wall_comment', 'live_chat_message'));

create or replace function public.report_content(p_type text, p_id text, p_reason text, p_note text default null)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_me uuid := auth.uid();
  v_owner uuid;
  v_seen boolean := false;
  v_uuid uuid;
  v_open int;
  v_established int;
begin
  if v_me is null then
    raise exception 'sign in to report';
  end if;
  if p_id is null or p_id !~ '^[A-Za-z0-9_-]{1,64}$' then
    return false;
  end if;
  if p_type <> 'community_video' then
    begin
      v_uuid := p_id::uuid;
    exception when invalid_text_representation then
      return false;
    end;
  end if;
  -- Backstop under the server action's per-day rate limit.
  if (select count(*) from public.content_reports r
       where r.reporter_id = v_me and r.created_at > now() - interval '1 day') >= 100 then
    raise exception 'too many reports today';
  end if;

  -- Resolve the owner AND prove the reporter can see the target.
  if p_type = 'member_photo' then
    select m.owner_id, true into v_owner, v_seen from public.member_photos m
     where m.id = v_uuid and m.status = 'active' and public.can_view_audience(m.owner_id, m.audience);
  elsif p_type = 'profile' then
    select pr.id, true into v_owner, v_seen
      from public.profiles pr left join public.profile_social ps on ps.user_id = pr.id
     where pr.id = v_uuid
       and not exists (select 1 from public.user_blocks b where b.blocker_id = pr.id and b.blocked_id = v_me)
       and (pr.profile_visibility = 'public'
            or public.can_view_audience(pr.id, coalesce(ps.profile_audience, public.default_profile_audience(pr.profile_visibility))));
  elsif p_type = 'dm_user' then
    select v_uuid, true into v_owner, v_seen
     where exists (select 1 from public.dm_participants a join public.dm_participants b on b.conversation_id = a.conversation_id
                    where a.user_id = v_me and b.user_id = v_uuid);
  elsif p_type = 'lounge_message' then
    select c.user_id, true into v_owner, v_seen from public.chat_messages c where c.id = v_uuid;
  elsif p_type = 'story' then
    select s.author_id, true into v_owner, v_seen from public.kratom_stories s
     where s.id = v_uuid and s.moderation_status = 'approved' and s.deleted_at is null;
  elsif p_type = 'community_video' then
    select null::uuid, true into v_owner, v_seen from public.community_videos v
     where v.video_id = p_id and not coalesce(v.hidden, false);
  elsif p_type = 'group_post' then
    select g.author_id, true into v_owner, v_seen from public.coalition_posts g
     where g.id = v_uuid and g.deleted_at is null and public.is_coalition_member(g.coalition_id);
  elsif p_type = 'group_thread' then
    select g.author_id, true into v_owner, v_seen from public.coalition_threads g
     where g.id = v_uuid and g.deleted_at is null and public.is_coalition_member(g.coalition_id);
  elsif p_type = 'group_event' then
    select g.created_by, true into v_owner, v_seen from public.coalition_events g
     where g.id = v_uuid and public.is_coalition_member(g.coalition_id);
  elsif p_type = 'group_chat_message' then
    select g.user_id, true into v_owner, v_seen from public.coalition_chat_messages g
     where g.id = v_uuid and public.is_coalition_member(g.coalition_id);
  elsif p_type = 'group_resource' then
    select g.created_by, true into v_owner, v_seen from public.coalition_resources g
     where g.id = v_uuid and public.is_coalition_member(g.coalition_id);
  elsif p_type = 'wall_post' then
    select w.author_id, true into v_owner, v_seen from public.wall_posts w
     where w.id = v_uuid and public.wall_post_visible(w.wall_owner_id, w.author_id, w.audience, w.status, w.deleted_at);
  elsif p_type = 'wall_comment' then
    select c.author_id, true into v_owner, v_seen from public.wall_comments c
     where c.id = v_uuid and public.wall_comment_visible(c.post_id, c.author_id, c.status, c.deleted_at);
  elsif p_type = 'live_chat_message' then
    select c.user_id, true into v_owner, v_seen from public.live_event_messages c
      join public.live_events e on e.id = c.event_id
     where c.id = v_uuid and e.active;
  else
    return false;
  end if;

  if not coalesce(v_seen, false) or v_owner = v_me then
    return false;
  end if;

  insert into public.content_reports (target_type, target_id, target_owner_id, reporter_id, reason, note)
  values (p_type, p_id, v_owner, v_me, p_reason, nullif(left(btrim(coalesce(p_note, '')), 1000), ''))
  on conflict (target_type, target_id, reporter_id) do nothing;

  -- Photos, wall posts and wall comments hide at 3 open reports from
  -- established reporters: an account 7+ days old, or staff (0307).
  -- report_count still counts every open report, for the moderators.
  if p_type in ('member_photo', 'wall_post', 'wall_comment') then
    select count(*)::int,
           count(*) filter (where rp.created_at <= now() - interval '7 days'
                               or coalesce(rp.is_admin, false) or coalesce(rp.is_owner, false)
                               or coalesce(rp.is_advocate_leader, false))::int
      into v_open, v_established
      from public.content_reports r
      left join public.profiles rp on rp.id = r.reporter_id
     where r.target_type = p_type and r.target_id = p_id and r.status = 'open';
    if p_type = 'member_photo' then
      update public.member_photos
         set report_count = v_open,
             status = case when v_established >= 3 and status = 'active' then 'hidden' else status end
       where id = v_uuid;
    elsif p_type = 'wall_post' then
      update public.wall_posts
         set report_count = v_open,
             status = case when v_established >= 3 and status = 'active' then 'hidden' else status end
       where id = v_uuid;
    else
      update public.wall_comments
         set report_count = v_open,
             status = case when v_established >= 3 and status = 'active' then 'hidden' else status end
       where id = v_uuid;
    end if;
  end if;
  return true;
end;
$function$;

comment on function public.report_content(text, text, text, text) is
  'The ONE member report path (0288). False unless the reporter can see the target; never your own; one per reporter per target. Member photos, wall posts and wall comments hide at 3 open reports from accounts 7+ days old or staff (0307). Hearing chat lines are a target from 0357.';
