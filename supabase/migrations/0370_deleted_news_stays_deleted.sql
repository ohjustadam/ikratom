-- 0370_deleted_news_stays_deleted.sql
--
-- A deleted news row came straight back. The feeds keep listing old Google
-- News links for months, and the only thing that said "we have this one" was
-- the row itself (unique url). On 2026-12-22, 135 of 3,308 deleted copies were
-- re-added within five minutes, as new stories with no text; after the
-- 2026-12-15 cleanup, 1,729 came back within a day.
--
-- Now a deleted row leaves its web address behind (a 16-byte hash), and an
-- insert with that address is skipped without an error. Every feed writer
-- upserts with "ignore duplicates", so a skipped row looks to it exactly like
-- a story we already have.
--
-- To bring a deleted story back, delete its row here first.
-- scripts/dedupe-news-resolved.mjs --restore does that.
--
-- Rollback:
--   drop trigger if exists trg_news_items_a_skip_deleted on public.news_items;
--   drop trigger if exists trg_news_items_remember_deleted on public.news_items;
--   drop function if exists public.news_items_skip_deleted();
--   drop function if exists public.news_items_remember_deleted();
--   drop table if exists public.news_deleted_urls;

create table if not exists public.news_deleted_urls (
  url_hash uuid primary key,           -- md5(news_items.url)
  deleted_at timestamptz not null default now()
);
comment on table public.news_deleted_urls is
  'md5 of the url of every deleted news_items row, so the feeds cannot add it back (0370). Remove a row here to allow that story again.';

alter table public.news_deleted_urls enable row level security;
revoke all on table public.news_deleted_urls from public, anon, authenticated;
grant select, insert, delete on table public.news_deleted_urls to service_role;

create or replace function public.news_items_remember_deleted()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.news_deleted_urls (url_hash)
  select distinct md5(url)::uuid from gone where url is not null
  on conflict (url_hash) do nothing;
  return null;
end;
$$;

create or replace function public.news_items_skip_deleted()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from public.news_deleted_urls d where d.url_hash = md5(new.url)::uuid) then
    return null; -- skip the row, no error
  end if;
  return new;
end;
$$;

revoke all on function public.news_items_remember_deleted() from public, anon, authenticated;
revoke all on function public.news_items_skip_deleted() from public, anon, authenticated;

drop trigger if exists trg_news_items_remember_deleted on public.news_items;
create trigger trg_news_items_remember_deleted
  after delete on public.news_items
  referencing old table as gone
  for each statement execute function public.news_items_remember_deleted();

-- "a_" so it runs before the other BEFORE INSERT triggers (they fire by name).
drop trigger if exists trg_news_items_a_skip_deleted on public.news_items;
create trigger trg_news_items_a_skip_deleted
  before insert on public.news_items
  for each row execute function public.news_items_skip_deleted();
