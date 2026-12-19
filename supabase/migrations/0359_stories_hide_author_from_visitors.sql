-- 0359_stories_hide_author_from_visitors.sql
--
-- WHY (security audit 2026-12-18): a story posted as ANONYMOUS still carried
-- author_id, and the public read policy (approved, not deleted) let a visitor
-- with the site's public key read every column of it. get_public_profile(id)
-- turns that id into the member's @username, so "anonymous" was one API call
-- from named. No anonymous story had been approved yet, so nothing leaked.
-- src/modules/stories/match.ts already promised "never author_id": every
-- public read in the app names its columns, none of them author_id.
--
-- NOW: visitors (anon) may read only the columns a story page shows, and
-- cannot write stories at all (RLS already refused: auth.uid() is null for
-- them; this takes the table grant away too). Signed-in members keep the full
-- grant for now: the author's own delete filters on author_id and the admin
-- review list reads it. Closing the member route needs those two moved to a
-- server-side path first (noted in the audit follow-up).
--
-- ROLLBACK:
--   grant select, insert, update, delete on public.kratom_stories to anon;

revoke select, insert, update, delete on public.kratom_stories from anon;

grant select (
  id, title, body, anonymous, display_name, state, tags,
  moderation_status, approved_at, deleted_at, upvote_count, created_at
) on public.kratom_stories to anon;
