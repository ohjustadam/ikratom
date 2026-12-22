-- 0368_news_search_hidden_rows_title_only.sql
--
-- news_items.search_tsv (0206) held the full text of every row, but over half
-- the rows can never be found: site search (searchNews) only reads rows that
-- are active and not a duplicate. Those hidden rows now keep the words of
-- their title only.
--
-- Not nothing: the link box looks up a pasted link's story by title words
-- across every row (src/modules/link-box/lookup.ts), hidden ones included.
-- The column is generated, so a row that comes back (active again, or no
-- longer a duplicate) gets its full search text back in the same update.
--
-- SET EXPRESSION rewrites the table and rebuilds its indexes, which also
-- returns the space dead rows held. It locks news_items while it runs, so
-- run it in a quiet hour.
--
-- Also here, so the table is locked once: a story can't be a duplicate of
-- itself. 37 were (all from before 2026-12), and every feed and search skips
-- duplicates, so 20 real stories showed nowhere. Fixed by hand 2026-12-22.
--
-- Rollback: the same statement with the 0206 expression, and
--   alter table public.news_items drop constraint if exists news_items_not_own_duplicate;

set local statement_timeout = '10min';
set local lock_timeout = '20s';

alter table public.news_items alter column search_tsv set expression as (
  case when active and duplicate_of is null then
    to_tsvector('english',
      coalesce(title, '') || ' ' ||
      coalesce(summary, '') || ' ' ||
      coalesce(body_extract_excerpt, '')
    )
    || jsonb_to_tsvector('english', coalesce(body_paragraphs, '[]'::jsonb), '["string"]')
  else
    to_tsvector('english', coalesce(title, ''))
  end
);

alter table public.news_items drop constraint if exists news_items_not_own_duplicate;
alter table public.news_items
  add constraint news_items_not_own_duplicate check (duplicate_of is distinct from id);

comment on column public.news_items.search_tsv is
  'Full-text search vector. Shown rows: title + summary + body_extract_excerpt + body_paragraphs. Hidden rows (inactive or a duplicate): title only (0368). Generated/stored; GIN-indexed. Powers searchNews() and the link box title lookup.';

analyze public.news_items;
