-- 0349_forum_post_images.sql
--
-- Forum posts can carry images (PJ round 5 bug 10: his power-user tutorial for
-- the National/Federal forum needs screenshots). Owner call 2026-12-06:
-- accounts older than three days post images straight away; a newer account's
-- images wait for a moderator.
--
-- Same pipeline as group images (0318): the upload route strips EXIF/metadata
-- (lib/image-strip.ts), caps the size, and stores the bytes on R2 as a
-- member_photos row of the new kind 'forum', audience only_me. Nobody reads
-- one through the album rules. get_media_object serves it only while it is
-- attached, active, by its own owner, to a thread or reply the viewer can read.
--
-- forum_post_images is flat (one row per image) so a post can hold several.
-- Members have no INSERT/UPDATE here: the server action attaches images with
-- the service role after checking the author owns each photo, and moderators
-- approve or remove held images through an audited admin action.
--
-- Rollback:
--   drop table public.forum_post_images;
--   delete from public.member_photos where kind = 'forum';  (and their R2 objects)
--   restore member_photos_kind_chk, get_media_object and get_profile_photos from 0318.

alter table public.member_photos drop constraint if exists member_photos_kind_chk;
alter table public.member_photos add constraint member_photos_kind_chk
  check (kind = any (array['avatar'::text, 'cover'::text, 'album'::text, 'wall'::text, 'group'::text, 'forum'::text]));

create table if not exists public.forum_post_images (
  id          uuid primary key default gen_random_uuid(),
  photo_id    uuid not null references public.member_photos(id) on delete cascade,
  author_id   uuid not null references public.profiles(id) on delete cascade,
  thread_id   uuid not null references public.forum_threads(id) on delete cascade,
  -- null = the image belongs to the thread's opening post.
  post_id     uuid references public.forum_posts(id) on delete cascade,
  position    smallint not null default 0 check (position between 0 and 9),
  status      text not null default 'active' check (status in ('active', 'held', 'removed')),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at  timestamptz not null default now()
);

comment on table public.forum_post_images is
  'Images on forum threads and replies (0349). One row per image; status held = waiting for a moderator (accounts under 3 days old). Written only by the service role.';

-- A photo is attached once, so it can never be re-pointed at another post.
create unique index if not exists forum_post_images_photo_uq on public.forum_post_images (photo_id);
create index if not exists forum_post_images_thread_idx on public.forum_post_images (thread_id, post_id, position);
create index if not exists forum_post_images_post_idx on public.forum_post_images (post_id) where post_id is not null;
-- Every FK to profiles needs its own index or account delete times out (mig 0338).
create index if not exists forum_post_images_author_idx on public.forum_post_images (author_id);
create index if not exists forum_post_images_reviewer_idx on public.forum_post_images (reviewed_by) where reviewed_by is not null;
create index if not exists forum_post_images_held_idx on public.forum_post_images (created_at) where status = 'held';

alter table public.forum_post_images enable row level security;

drop policy if exists forum_post_images_read on public.forum_post_images;
create policy forum_post_images_read on public.forum_post_images
  for select to anon, authenticated
  using (status = 'active' or author_id = auth.uid() or public.is_admin(auth.uid()));

-- Tables created after 2026-10-30 get no default grants (memory supabase-public-grants-oct30).
grant select on public.forum_post_images to anon, authenticated;
grant all on public.forum_post_images to service_role;

-- 0318's definition plus the forum branch.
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
          or (m.status = 'active' and m.kind = 'group' and (
                exists (select 1 from public.coalition_threads t
                         where t.photo_id = m.id and t.author_id = m.owner_id and t.deleted_at is null
                           and public.is_coalition_member(t.coalition_id))
                or exists (select 1 from public.coalition_posts c
                            where c.photo_id = m.id and c.author_id = m.owner_id and c.deleted_at is null
                              and public.is_coalition_member(c.coalition_id))))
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

-- A forum image belongs to its post, not to the member's photo album.
create or replace function public.get_profile_photos(p_owner uuid, p_limit integer default 60)
returns table(id uuid, kind text, caption text, width integer, height integer, audience text, created_at timestamp with time zone)
language sql
stable security definer
set search_path to 'public'
as $function$
  select m.id, m.kind, m.caption, m.width, m.height,
         case when m.owner_id = auth.uid() then m.audience end,
         m.created_at
    from public.member_photos m
   where m.owner_id = p_owner
     and m.kind not in ('wall', 'group', 'forum')
     and (m.owner_id = auth.uid() or (m.status = 'active' and public.can_view_audience(m.owner_id, m.audience)))
   order by m.created_at desc
   limit greatest(1, least(coalesce(p_limit, 60), 120));
$function$;
