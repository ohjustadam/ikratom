-- 0360_stories_anonymous_rows_members.sql (owner yes, 2026-12-18)
--
-- WHY. 0359 stopped signed-out visitors from reading kratom_stories.author_id.
-- A signed-in member could still read it with a direct API call, and
-- get_public_profile() turns that id into an @username: an approved ANONYMOUS
-- story was one call from being named.
--
-- WHAT. A restrictive policy: a signed-in member's own client cannot read
-- anonymous story rows at all, except the author's own and for story
-- moderators. The app serves anonymous stories from the server instead.
-- On 2026-12-19 no anonymous story had been approved, so nothing disappears.
--
-- NEXT. Once the build that reads the moderation list and the author's delete
-- through the server is live, a follow-up revokes author_id itself from
-- `authenticated` (the 0359 column list) and can drop this policy.
--
-- ROLLBACK: drop policy "stories_anonymous_not_by_client" on public.kratom_stories;

drop policy if exists "stories_anonymous_not_by_client" on public.kratom_stories;
create policy "stories_anonymous_not_by_client" on public.kratom_stories
  as restrictive for select to authenticated
  using (
    not anonymous
    or author_id = (select auth.uid())
    or public.is_admin((select auth.uid()))
    or public.has_permission((select auth.uid()), 'moderate_stories')
  );
