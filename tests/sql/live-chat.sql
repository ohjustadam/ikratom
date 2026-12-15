-- Hearing watch-party chat suite (migration 0357). Same contract as the social
-- suites: one DO block as postgres that ALWAYS raises, so it rolls back with
-- zero residue.
--   LIVE_CHAT_OK checks=<n>  /  LIVE_CHAT_FAIL <labels>
--
-- Cast: a, b = members   c = a site admin   anon = a visitor
-- Rooms: ev_open (starts now), ev_closed (ended a month ago), ev_hidden (inactive)
do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  c uuid := gen_random_uuid();
  tag text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
  ev_open uuid;
  ev_closed uuid;
  ev_hidden uuid;
  msg_a uuid;
  msg_b uuid;
  cnt int;
  ok boolean;
  n int := 0;
  fails text := '';
begin
  insert into auth.users (id, email, aud, role, created_at, updated_at)
  select u, 'live-chat-' || u || '@example.invalid', 'authenticated', 'authenticated', now(), now()
    from unnest(array[a, b, c]) u;
  update public.profiles set username = 'zz' || substr(replace(id::text, '-', ''), 1, 14) where id in (a, b, c);
  update public.profiles set is_admin = true where id = c;
  insert into public.live_events (slug, title, starts_at, source, active)
    values ('zz-open-' || tag, 'Chat test open', now(), 'test', true) returning id into ev_open;
  insert into public.live_events (slug, title, starts_at, feature_until, source, active)
    values ('zz-closed-' || tag, 'Chat test closed', now() - interval '30 days', now() - interval '20 days', 'test', true) returning id into ev_closed;
  insert into public.live_events (slug, title, starts_at, source, active)
    values ('zz-hidden-' || tag, 'Chat test hidden', now(), 'test', false) returning id into ev_hidden;
  insert into public.live_event_messages (event_id, user_id, body) values (ev_open, a, 'hello hearing') returning id into msg_a;
  insert into public.live_event_messages (event_id, user_id, body) values (ev_hidden, a, 'on a hidden page');

  -- ---- shape ----
  n := n + 1; if (select relreplident from pg_class where oid = 'public.live_event_messages'::regclass) <> 'f' then fails := fails || ' replica-identity'; end if;
  n := n + 1; if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'live_event_messages') then fails := fails || ' not-in-realtime'; end if;
  n := n + 1; if has_table_privilege('authenticated', 'public.live_event_messages', 'UPDATE') then fails := fails || ' update-granted'; end if;
  n := n + 1; if not has_table_privilege('anon', 'public.live_event_messages', 'SELECT') then fails := fails || ' anon-cannot-read'; end if;
  n := n + 1; if has_table_privilege('anon', 'public.live_event_messages', 'INSERT') then fails := fails || ' anon-insert-granted'; end if;
  n := n + 1; if not exists (select 1 from pg_indexes where tablename = 'live_event_messages' and indexdef like '%(user_id%') then fails := fails || ' no-user-index'; end if;

  -- ---- b, a member ----
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', b::text, true);
  execute 'set local role authenticated';
  insert into public.live_event_messages (event_id, user_id, body) values (ev_open, b, 'hi from b') returning id into msg_b;
  select count(*) into cnt from public.live_event_messages where event_id = ev_open;
  n := n + 1; if cnt <> 2 then fails := fails || ' b:reads-' || cnt; end if;
  ok := false;
  begin
    insert into public.live_event_messages (event_id, user_id, body) values (ev_open, a, 'forged as a');
  exception when insufficient_privilege then ok := true;
  end;
  n := n + 1; if not ok then fails := fails || ' b:forged-author'; end if;
  ok := false;
  begin
    insert into public.live_event_messages (event_id, user_id, body) values (ev_closed, b, 'too late');
  exception when insufficient_privilege then ok := true;
  end;
  n := n + 1; if not ok then fails := fails || ' b:posted-after-close'; end if;
  ok := false;
  begin
    insert into public.live_event_messages (event_id, user_id, body) values (ev_hidden, b, 'on a hidden page');
  exception when insufficient_privilege then ok := true;
  end;
  n := n + 1; if not ok then fails := fails || ' b:posted-on-inactive'; end if;
  select count(*) into cnt from public.live_event_messages where event_id = ev_hidden;
  n := n + 1; if cnt <> 0 then fails := fails || ' b:reads-inactive'; end if;
  delete from public.live_event_messages where id = msg_a;
  get diagnostics cnt = row_count;
  n := n + 1; if cnt <> 0 then fails := fails || ' b:deleted-a'; end if;
  n := n + 1; if not public.report_content('live_chat_message', msg_a::text, 'spam', null) then fails := fails || ' b:cannot-report'; end if;
  n := n + 1; if public.report_content('live_chat_message', msg_b::text, 'spam', null) then fails := fails || ' b:reported-own'; end if;
  execute 'reset role';

  -- ---- a visitor ----
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  execute 'set local role anon';
  select count(*) into cnt from public.live_event_messages where event_id = ev_open;
  n := n + 1; if cnt <> 2 then fails := fails || ' anon:reads-' || cnt; end if;
  select count(*) into cnt from public.live_event_messages where event_id = ev_hidden;
  n := n + 1; if cnt <> 0 then fails := fails || ' anon:reads-inactive'; end if;
  ok := false;
  begin
    insert into public.live_event_messages (event_id, user_id, body) values (ev_open, a, 'from anon');
  exception when insufficient_privilege then ok := true;
  end;
  n := n + 1; if not ok then fails := fails || ' anon:posted'; end if;
  execute 'reset role';

  -- ---- c, a site admin, removes b's line ----
  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', c::text, true);
  execute 'set local role authenticated';
  delete from public.live_event_messages where id = msg_b;
  get diagnostics cnt = row_count;
  n := n + 1; if cnt <> 1 then fails := fails || ' c:cannot-moderate'; end if;
  execute 'reset role';

  -- ---- what landed ----
  select count(*) into cnt from public.live_event_messages where id = msg_a;
  n := n + 1; if cnt <> 1 then fails := fails || ' msg-a-gone'; end if;
  select count(*) into cnt from public.content_reports where target_type = 'live_chat_message' and target_owner_id = a;
  n := n + 1; if cnt <> 1 then fails := fails || ' report-rows-' || cnt; end if;

  if fails = '' then
    raise exception 'LIVE_CHAT_OK checks=%', n;
  end if;
  raise exception 'LIVE_CHAT_FAIL%', fails;
end;
$$;
