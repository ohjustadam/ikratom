-- 0348_campaign_send_counts.sql
-- Per-campaign send counts for the public /campaigns list (PJ round 5, 2026-12-06).
--
-- The list counted campaign_actions rows read through PostgREST, which stops at
-- 1000 rows: on 2026-12-08 active campaigns had 1,627 sends, so counts were
-- short. And a row is one letter, not one member: the ND campaign's 140 sends
-- were one member's. The card now says "N members sent", so it needs distinct
-- members, counted in the database. Aggregates only; no identities leave it.
--
-- Called by the service-role client inside the list's cache (src/app/campaigns/
-- page.tsx), so only service_role may execute it.
--
-- Rollback: drop function public.campaign_send_counts(uuid[]);

create or replace function public.campaign_send_counts(ids uuid[])
returns table (campaign_id uuid, members integer, letters integer)
language sql
stable
set search_path to ''
as $$
  select a.campaign_id, count(distinct a.user_id)::integer, count(*)::integer
  from public.campaign_actions a
  where a.campaign_id = any(ids)
  group by a.campaign_id
$$;

revoke all on function public.campaign_send_counts(uuid[]) from public, anon, authenticated;
grant execute on function public.campaign_send_counts(uuid[]) to service_role;

notify pgrst, 'reload schema';
