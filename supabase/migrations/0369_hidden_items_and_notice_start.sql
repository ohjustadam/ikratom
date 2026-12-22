-- 0369_hidden_items_and_notice_start.sql
--
-- WHY (PJ round 7 item 7a; owner, 2026-12-22): members can close the two
-- site-wide bars. The owner's one firm rule: when something hidden is replaced
-- by something new, the new thing always shows. So we store the ITEM a member
-- closed, never the place it was in.
--
-- 1. hidden_items: one row per member and item. Flat on purpose, so the
--    "make it yours" views (package E) can keep hidden page sections here too.
--    item_key is "<kind>:<id>"; the two bars use "notice:..." keys, built in
--    src/lib/closed-notices.ts. Own rows only. Signed-out visitors are
--    remembered on their device and never reach this table.
--    The primary key starts with user_id, so it is also the index that deleting
--    an account needs (scripts/lib/user-link-indexes.mjs).
--
-- 2. site_config.emergency_started_at: when the current notice was switched on.
--    The notice has no id of its own (one row, reused), so its identity is this
--    time plus its words. Without the time, a notice switched off and posted
--    again later with the same words would stay hidden for everyone who closed
--    the first one. A trigger sets it because scripts and the SQL console also
--    switch the notice on, not only /admin/emergency.
--
-- Additive only. New public tables get no default grants after 2026-10-30:
-- every grant is explicit.
--
-- ROLLBACK (deploy code that does not select emergency_started_at first):
--   drop trigger if exists trg_site_config_emergency_started on public.site_config;
--   drop function if exists public.stamp_emergency_started_at();
--   alter table public.site_config drop column if exists emergency_started_at;
--   drop table if exists public.hidden_items;

create table if not exists public.hidden_items (
  user_id   uuid not null references public.profiles(id) on delete cascade,
  item_key  text not null check (item_key ~ '^[a-z]+:[a-z0-9:_-]{1,100}$'),
  hidden_at timestamptz not null default now(),
  primary key (user_id, item_key)
);

comment on table public.hidden_items is
  'What each member closed or hid, by item id, never by place. notice:* = a closed site-wide bar. Own rows only. Migration 0369.';

alter table public.hidden_items enable row level security;

drop policy if exists hidden_items_own_read on public.hidden_items;
create policy hidden_items_own_read on public.hidden_items
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists hidden_items_own_insert on public.hidden_items;
create policy hidden_items_own_insert on public.hidden_items
  for insert to authenticated with check (user_id = (select auth.uid()));

drop policy if exists hidden_items_own_delete on public.hidden_items;
create policy hidden_items_own_delete on public.hidden_items
  for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.hidden_items from public, anon, authenticated;
grant select, insert, delete on public.hidden_items to authenticated;
grant all on public.hidden_items to service_role;

alter table public.site_config
  add column if not exists emergency_started_at timestamptz;

comment on column public.site_config.emergency_started_at is
  'When the current emergency notice was switched on. Set by trigger; part of the id that remembers who closed it.';

update public.site_config
   set emergency_started_at = coalesce(updated_at, now())
 where emergency_mode and emergency_started_at is null;

create or replace function public.stamp_emergency_started_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.emergency_started_at := now();
  return new;
end;
$$;

revoke all on function public.stamp_emergency_started_at() from public, anon, authenticated;

drop trigger if exists trg_site_config_emergency_started on public.site_config;
create trigger trg_site_config_emergency_started
  before update on public.site_config
  for each row
  when (new.emergency_mode and not old.emergency_mode)
  execute function public.stamp_emergency_started_at();
