-- 0363_stories_column_lock_members.sql (owner yes "close it", 2026-12-18; held until
-- the 2026-12-20 build put the story reads on the server)
--
-- WHY. A story posted as anonymous still carries author_id, and
-- get_public_profile() turns that id into an @username. 0359 took the column
-- away from visitors. 0360 hid anonymous rows from members' own clients as a
-- stopgap. Now no member's client reads author_id at all: the author's withdraw
-- and the moderation list run on the server (src/modules/stories/actions.ts),
-- and every public list reads as a visitor.
--
-- WHAT. Members get the same column list visitors have (0359), so author_id,
-- approved_by and moderation_note can't be read from a browser, on any story.
-- INSERT and UPDATE grants are unchanged (submitting and moderating still work,
-- and RLS still decides who may write). With author_id gone, 0360's row filter
-- has nothing left to protect, so it is dropped.
--
-- ROLLBACK:
--   grant select on public.kratom_stories to authenticated;
--   then re-run 0360 to restore its policy.

revoke select on public.kratom_stories from authenticated;

grant select (
  id, title, body, anonymous, display_name, state, tags,
  moderation_status, approved_at, deleted_at, upvote_count, created_at
) on public.kratom_stories to authenticated;

drop policy if exists "stories_anonymous_not_by_client" on public.kratom_stories;
