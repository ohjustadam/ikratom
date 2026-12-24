-- "Talk to each other" suite (migration 0372). Same contract as the other
-- suites: one DO block as postgres that ALWAYS raises, so it rolls back with
-- zero residue.
--   TALK_OK checks=<n>  /  TALK_FAIL <labels>
--
-- Cast: a = group organizer who posts   b = a member   x = not in the group   s = site admin
do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  x uuid := gen_random_uuid();
  s uuid := gen_random_uuid();
  tag text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
  grp uuid;
  th uuid;
  th2 uuid;
  top uuid;
  child uuid;
  pic uuid;
  held uuid;
  cnt int;
  ok boolean;
  n int := 0;
  fails text := '';
begin
  insert into auth.users (id, email, aud, role, created_at, updated_at)
  select u, 'talk-rls-' || u || '@example.invalid', 'authenticated', 'authenticated', now(), now()
    from unnest(array[a, b, x, s]) u;
  update public.profiles set username = 'zz' || substr(replace(id::text, '-', ''), 1, 14) where id in (a, b, x, s);
  update public.profiles set is_admin = true where id = s;
  insert into public.coalitions (slug, name, owner_id) values ('zz-talk-' || tag, 'Talk test', a) returning id into grp;
  insert into public.coalition_members (coalition_id, user_id, role) values (grp, a, 'owner'), (grp, b, 'member');
  insert into public.coalition_threads (coalition_id, author_id, title, body) values (grp, a, 'one', 'x') returning id into th;
  insert into public.coalition_threads (coalition_id, author_id, title, body) values (grp, a, 'two', 'x') returning id into th2;
  insert into public.coalition_posts (thread_id, coalition_id, author_id, body) values (th, grp, a, 'top') returning id into top;
  insert into public.coalition_posts (thread_id, coalition_id, author_id, body, parent_post_id) values (th, grp, a, 'child', top) returning id into child;

  -- ---- an answer belongs to its own discussion ----
  ok := false;
  begin
    insert into public.coalition_posts (thread_id, coalition_id, author_id, body, parent_post_id) values (th2, grp, a, 'c', top);
  exception when foreign_key_violation then ok := true;
  end;
  n := n + 1; if not ok then fails := fails || ' parent-in-other-thread'; end if;

  -- ---- pictures: one shown, one held ----
  insert into public.member_photos (owner_id, kind, r2_key, content_type, audience, status, bytes, width, height)
    values (a, 'group', 'talk-test/' || tag || '/1', 'image/png', 'only_me', 'active', 1, 10, 10) returning id into pic;
  insert into public.member_photos (owner_id, kind, r2_key, content_type, audience, status, bytes, width, height)
    values (a, 'group', 'talk-test/' || tag || '/2', 'image/png', 'only_me', 'active', 1, 10, 10) returning id into held;
  insert into public.coalition_post_images (photo_id, author_id, coalition_id, thread_id, post_id) values (pic, a, grp, th, child);
  insert into public.coalition_post_images (photo_id, author_id, coalition_id, thread_id, post_id, position, status) values (held, a, grp, th, child, 1, 'held');
  -- A held picture must not slip out through the older one-picture column either.
  update public.coalition_posts set photo_id = held where id = top;

  -- ---- b, a member ----
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', b::text, true);
  execute 'set local role authenticated';
  select count(*) into cnt from public.coalition_post_images where thread_id = th;
  n := n + 1; if cnt <> 1 then fails := fails || ' b:picture-rows-' || cnt; end if;
  select count(*) into cnt from public.get_media_object(pic);
  n := n + 1; if cnt <> 1 then fails := fails || ' b:cannot-see-picture'; end if;
  select count(*) into cnt from public.get_media_object(held);
  n := n + 1; if cnt <> 0 then fails := fails || ' b:sees-held-picture'; end if;
  ok := false;
  begin
    insert into public.coalition_post_images (photo_id, author_id, coalition_id, thread_id) values (held, b, grp, th);
  exception when insufficient_privilege then ok := true;
  end;
  n := n + 1; if not ok then fails := fails || ' b:wrote-picture-row'; end if;
  ok := false;
  begin
    update public.coalition_post_images set status = 'active' where thread_id = th;
  exception when insufficient_privilege then ok := true;
  end;
  n := n + 1; if not ok then fails := fails || ' b:approved-picture'; end if;
  ok := false;
  begin
    perform public.closest_member_handle(b, 'someone');
  exception when insufficient_privilege then ok := true;
  end;
  n := n + 1; if not ok then fails := fails || ' b:closest-name-lookup'; end if;
  ok := false;
  begin
    update public.profiles set username = 'everyone' where id = b;
  exception when others then ok := true;
  end;
  n := n + 1; if not ok then fails := fails || ' b:took-everyone'; end if;
  -- Who can I message? Not myself.
  select count(*) into cnt from public.message_targets(array[b]);
  n := n + 1; if cnt <> 0 then fails := fails || ' b:messages-self'; end if;
  execute 'reset role';

  -- ---- a, who posted: sees their own held picture ----
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', a::text, true);
  execute 'set local role authenticated';
  select count(*) into cnt from public.coalition_post_images where thread_id = th;
  n := n + 1; if cnt <> 2 then fails := fails || ' a:own-picture-rows-' || cnt; end if;
  execute 'reset role';

  -- ---- x, not in the group ----
  perform set_config('request.jwt.claims', json_build_object('sub', x, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', x::text, true);
  execute 'set local role authenticated';
  select count(*) into cnt from public.coalition_post_images where thread_id = th;
  n := n + 1; if cnt <> 0 then fails := fails || ' x:picture-rows-' || cnt; end if;
  select count(*) into cnt from public.get_media_object(pic);
  n := n + 1; if cnt <> 0 then fails := fails || ' x:sees-picture'; end if;
  execute 'reset role';

  -- ---- messages: open profile, then closed, then a block each way ----
  insert into public.profile_social (user_id, profile_audience) values (a, 'members') on conflict (user_id) do update set profile_audience = 'members';
  execute 'set local role authenticated';
  select count(*) into cnt from public.message_targets(array[a]);
  n := n + 1; if cnt <> 1 then fails := fails || ' x:open-profile-' || cnt; end if;
  execute 'reset role';
  update public.profile_social set profile_audience = 'friends' where user_id = a;
  execute 'set local role authenticated';
  select count(*) into cnt from public.message_targets(array[a]);
  n := n + 1; if cnt <> 0 then fails := fails || ' x:friends-only-profile'; end if;
  execute 'reset role';
  update public.profile_social set profile_audience = 'members' where user_id = a;
  insert into public.user_blocks (blocker_id, blocked_id) values (a, x);
  execute 'set local role authenticated';
  select count(*) into cnt from public.message_targets(array[a]);
  n := n + 1; if cnt <> 0 then fails := fails || ' x:blocked-me'; end if;
  execute 'reset role';
  delete from public.user_blocks where blocker_id = a and blocked_id = x;
  insert into public.user_blocks (blocker_id, blocked_id) values (x, a);
  execute 'set local role authenticated';
  select count(*) into cnt from public.message_targets(array[a]);
  n := n + 1; if cnt <> 0 then fails := fails || ' x:i-blocked'; end if;
  execute 'reset role';

  -- ---- the closest name: one letter off, never across a block ----
  update public.profiles set username = 'zzq' || tag, profile_visibility = 'public' where id = a;
  n := n + 1; if public.closest_member_handle(b, 'zzq' || left(tag, 9)) is distinct from 'zzq' || tag then fails := fails || ' closest-missed'; end if;
  n := n + 1; if public.closest_member_handle(x, 'zzq' || left(tag, 9)) is not null then fails := fails || ' closest-across-block'; end if;
  n := n + 1; if public.closest_member_handle(b, 'zzq') is not null then fails := fails || ' closest-too-loose'; end if;

  -- ---- not even a site admin can be called @everyone ----
  perform set_config('request.jwt.claims', json_build_object('sub', s, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', s::text, true);
  execute 'set local role authenticated';
  ok := false;
  begin
    update public.profiles set username = 'everyone' where id = s;
  exception when others then ok := true;
  end;
  n := n + 1; if not ok then fails := fails || ' s:took-everyone'; end if;
  execute 'reset role';

  -- ---- a visitor ----
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('request.jwt.claim.sub', '', true);
  execute 'set local role anon';
  ok := false;
  begin
    perform public.message_targets(array[a]);
  exception when insufficient_privilege then ok := true;
  end;
  n := n + 1; if not ok then fails := fails || ' anon:message-targets'; end if;
  ok := false;
  begin
    select count(*) into cnt from public.coalition_post_images;
  exception when insufficient_privilege then ok := true;
  end;
  n := n + 1; if not ok then fails := fails || ' anon:picture-rows'; end if;
  execute 'reset role';

  -- ---- taking the post down hides its picture; removing a parent keeps the answer ----
  update public.coalition_posts set deleted_at = now() where id = child;
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', b::text, true);
  execute 'set local role authenticated';
  select count(*) into cnt from public.get_media_object(pic);
  n := n + 1; if cnt <> 0 then fails := fails || ' b:sees-picture-of-removed-post'; end if;
  execute 'reset role';
  delete from public.coalition_posts where id = top;
  n := n + 1; if not exists (select 1 from public.coalition_posts where id = child and parent_post_id is null) then fails := fails || ' child-lost-with-parent'; end if;

  n := n + 1; if public.notification_category('coalition_tag') <> 'groups' or public.notification_category('site_tag') <> 'announcements' then fails := fails || ' notice-category'; end if;

  if fails <> '' then raise exception 'TALK_FAIL%', fails; end if;
  raise exception 'TALK_OK checks=%', n;
end $$;
