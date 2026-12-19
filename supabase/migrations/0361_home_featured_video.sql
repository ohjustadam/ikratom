-- 0361_home_featured_video.sql (owner, 2026-12-19)
--
-- WHY. "Add this video to be featured on our homepage." /videos already has a
-- `featured` pick (0346), but the home page could not show one, and a pick had
-- no way to open our own write-up instead of YouTube.
--
-- WHAT. Two optional columns on community_videos:
--   feature_blurb  one or two sentences shown beside the player on the home page
--   feature_href   OUR page about the video (a path on this site, never a URL)
-- The home page shows the newest featured video that has a blurb, so the next
-- one is a row change, not a build.
--
-- ROLLBACK: alter table public.community_videos
--   drop column if exists feature_blurb, drop column if exists feature_href;

alter table public.community_videos
  add column if not exists feature_blurb text
    check (feature_blurb is null or char_length(feature_blurb) between 10 and 400),
  add column if not exists feature_href text
    check (feature_href is null or feature_href ~ '^/[a-z0-9][A-Za-z0-9/_-]{0,200}$');
