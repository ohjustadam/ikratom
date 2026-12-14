-- 0350_merge_bill_twin.sql
--
-- One bill, two rows. LegiScan labels a session by its own id ("2250" is New
-- Jersey's 2026-2027 session) and the OpenStates sweep by the assembly or the
-- years ("222", "2025-2026"). The bills key is (state, bill_number,
-- session_id), so the same bill under both labels became two rows: 279 pairs on
-- 2026-12-11, NJ's "CJ's Law" (S 2271 / A 1203) among them. One twin moved, the
-- other stalled, and members saw the stalled one (PJ round 6).
--
-- merge_bill_twin(keep, drop) folds the dropped row into the kept one in one
-- transaction:
--   * campaigns, news, alerts, call sessions and shares follow the bill;
--   * the bill's facts (actions, sponsors, roll calls, research links, clusters)
--     move only where the kept row lacks them. LegiScan and OpenStates word the
--     same action and the same sponsor differently, so moving both copies would
--     show every step and every vote twice. A roll call held by both keeps the
--     copy with more member votes;
--   * progress (last action, status, committee) and whether the bill is live
--     come from whichever row acted last, but a final outcome (enacted, vetoed)
--     is never replaced by a non-final one. The sweep marks every row it
--     touches active, so "either row is active" would wake bills the nightly
--     review retired;
--   * empty fields on the kept row are filled from the dropped one;
--   * the dropped row is deleted; its remaining facts were duplicates and go
--     with it (ON DELETE CASCADE).
-- It refuses two rows that aren't the same state and number. Which pairs are
-- twins is decided by scripts/merge-bill-twins.mjs (same session, same title),
-- which writes a JSON backup of both rows and everything pointing at them first.
-- Moving rows is an UPDATE, so the bill_actions insert trigger (critical action
-- alerts) does not fire, and campaign notifications fire only on activation.
--
-- Rollback: drop function public.merge_bill_twin(uuid, uuid);
-- Merged rows come back from the backup file the script wrote.

create or replace function public.merge_bill_twin(p_keep uuid, p_drop uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  k public.bills%rowtype;
  d public.bills%rowtype;
  n jsonb := '{}'::jsonb;
  c int;
  keep_latest date;
  final_k boolean;
  final_d boolean;
  live boolean;
begin
  if p_keep is null or p_drop is null or p_keep = p_drop then
    raise exception 'merge_bill_twin: need two different bill ids';
  end if;
  select * into k from public.bills where id = p_keep for update;
  select * into d from public.bills where id = p_drop for update;
  if k.id is null or d.id is null then
    raise exception 'merge_bill_twin: bill row missing (keep %, drop %)', p_keep, p_drop;
  end if;
  if k.state is distinct from d.state
     or regexp_replace(upper(regexp_replace(k.bill_number, '[^A-Za-z0-9]', '', 'g')), '^([A-Z]+)0+([0-9])', '\1\2')
        <> regexp_replace(upper(regexp_replace(d.bill_number, '[^A-Za-z0-9]', '', 'g')), '^([A-Z]+)0+([0-9])', '\1\2')
  then
    raise exception 'merge_bill_twin: % % and % % are different bills', k.state, k.bill_number, d.state, d.bill_number;
  end if;

  -- Things about the bill follow it.
  update public.campaigns set bill_id = p_keep where bill_id = p_drop;
  get diagnostics c = row_count; n := n || jsonb_build_object('campaigns', c);
  update public.news_items set bill_id = p_keep where bill_id = p_drop;
  get diagnostics c = row_count; n := n || jsonb_build_object('news_items', c);
  update public.policy_alerts set bill_id = p_keep where bill_id = p_drop;
  get diagnostics c = row_count; n := n || jsonb_build_object('policy_alerts', c);
  update public.call_sessions set bill_id = p_keep where bill_id = p_drop;
  get diagnostics c = row_count; n := n || jsonb_build_object('call_sessions', c);
  update public.campaign_shares set bill_id = p_keep where bill_id = p_drop;
  get diagnostics c = row_count; n := n || jsonb_build_object('campaign_shares', c);
  update public.bill_subscriptions s set bill_id = p_keep
   where s.bill_id = p_drop
     and not exists (select 1 from public.bill_subscriptions x where x.user_id = s.user_id and x.bill_id = p_keep);
  get diagnostics c = row_count; n := n || jsonb_build_object('bill_subscriptions', c);

  -- Links that are the same fact on either row: move the ones the kept row lacks.
  update public.bill_research_alignment r set bill_id = p_keep
   where r.bill_id = p_drop
     and not exists (select 1 from public.bill_research_alignment x where x.bill_id = p_keep and x.paper_id = r.paper_id);
  get diagnostics c = row_count; n := n || jsonb_build_object('bill_research_alignment', c);
  update public.bill_cluster_members m set bill_id = p_keep
   where m.bill_id = p_drop
     and not exists (select 1 from public.bill_cluster_members x where x.bill_id = p_keep and x.cluster_id = m.cluster_id);
  get diagnostics c = row_count; n := n || jsonb_build_object('bill_cluster_members', c);

  -- Sponsors and stakeholders: the kept row's own list wins; the other source's
  -- list (named differently) comes over only when the kept row has none.
  if not exists (select 1 from public.bill_sponsors where bill_id = p_keep) then
    update public.bill_sponsors set bill_id = p_keep where bill_id = p_drop;
    get diagnostics c = row_count; n := n || jsonb_build_object('bill_sponsors', c);
  end if;
  if not exists (select 1 from public.bill_stakeholders where bill_id = p_keep) then
    update public.bill_stakeholders set bill_id = p_keep where bill_id = p_drop;
    get diagnostics c = row_count; n := n || jsonb_build_object('bill_stakeholders', c);
  end if;

  -- Actions: all of them when the kept row has none, otherwise only the steps
  -- dated after its latest one (progress the kept row's source hasn't seen).
  select max(action_date) into keep_latest from public.bill_actions where bill_id = p_keep;
  update public.bill_actions a set bill_id = p_keep
   where a.bill_id = p_drop
     and (keep_latest is null or a.action_date > keep_latest)
     and not exists (select 1 from public.bill_actions x
                      where x.bill_id = p_keep and x.action_date = a.action_date and x.description = a.description);
  get diagnostics c = row_count; n := n || jsonb_build_object('bill_actions', c);

  -- Roll calls. The same vote held by both rows (same date, chamber and tally,
  -- or the same LegiScan roll call) keeps the copy with more member votes.
  delete from public.bill_votes kv
   using public.bill_votes dv
   where kv.bill_id = p_keep and dv.bill_id = p_drop
     and ((kv.legiscan_roll_call_id is not null and kv.legiscan_roll_call_id = dv.legiscan_roll_call_id)
          or (kv.vote_date = dv.vote_date and lower(coalesce(kv.chamber, '')) = lower(coalesce(dv.chamber, ''))
              and kv.yea_count is not distinct from dv.yea_count and kv.nay_count is not distinct from dv.nay_count))
     and (select count(*) from public.bill_vote_members m where m.bill_vote_id = dv.id)
       > (select count(*) from public.bill_vote_members m where m.bill_vote_id = kv.id);
  get diagnostics c = row_count; n := n || jsonb_build_object('bill_votes_replaced', c);
  update public.bill_votes dv set bill_id = p_keep
   where dv.bill_id = p_drop
     and not exists (
       select 1 from public.bill_votes kv
        where kv.bill_id = p_keep
          and ((kv.legiscan_roll_call_id is not null and kv.legiscan_roll_call_id = dv.legiscan_roll_call_id)
               or (kv.vote_date = dv.vote_date and lower(coalesce(kv.chamber, '')) = lower(coalesce(dv.chamber, ''))
                   and kv.yea_count is not distinct from dv.yea_count and kv.nay_count is not distinct from dv.nay_count)));
  get diagnostics c = row_count; n := n || jsonb_build_object('bill_votes', c);

  -- The bill itself: progress from whichever row acted last, a final outcome
  -- never undone, empty fields filled.
  live := k.active;
  final_k := k.status in ('enacted', 'vetoed');
  final_d := d.status in ('enacted', 'vetoed');
  if coalesce(d.last_action_at, '-infinity'::date) > coalesce(k.last_action_at, '-infinity'::date) then
    k.last_action := d.last_action;
    k.last_action_at := d.last_action_at;
    live := d.active;
    if not (final_k and not final_d) then k.status := coalesce(d.status, k.status); end if;
    if d.current_committee_name is not null then
      k.current_committee_name := d.current_committee_name;
      k.current_committee_chamber := d.current_committee_chamber;
      k.current_committee_updated_at := d.current_committee_updated_at;
    end if;
  elsif final_d and not final_k then
    k.status := d.status;
  end if;
  if (k.kratom_relevance is null or k.kratom_relevance = 'neutral')
     and d.kratom_relevance in ('pro', 'anti')
     and coalesce(d.relevance_confidence, 0) >= coalesce(k.relevance_confidence, 0) then
    k.kratom_relevance := d.kratom_relevance;
    k.relevance_confidence := d.relevance_confidence;
  end if;

  delete from public.bills where id = p_drop;

  update public.bills set
    active = live,
    status = k.status,
    last_action = k.last_action,
    last_action_at = k.last_action_at,
    current_committee_name = coalesce(k.current_committee_name, d.current_committee_name),
    current_committee_chamber = coalesce(k.current_committee_chamber, d.current_committee_chamber),
    current_committee_updated_at = coalesce(k.current_committee_updated_at, d.current_committee_updated_at),
    kratom_relevance = k.kratom_relevance,
    relevance_confidence = k.relevance_confidence,
    title = coalesce(k.title, d.title),
    summary = coalesce(k.summary, d.summary),
    summary_ai = coalesce(k.summary_ai, d.summary_ai),
    summary_long = coalesce(k.summary_long, d.summary_long),
    advocacy_callout = coalesce(k.advocacy_callout, d.advocacy_callout),
    official_url = coalesce(k.official_url, d.official_url),
    source_url = coalesce(k.source_url, d.source_url),
    effective_date = coalesce(k.effective_date, d.effective_date),
    signed_at = coalesce(k.signed_at, d.signed_at),
    sunset_date = coalesce(k.sunset_date, d.sunset_date),
    targets_natural_leaf = coalesce(k.targets_natural_leaf, d.targets_natural_leaf),
    targets_synthetic_only = coalesce(k.targets_synthetic_only, d.targets_synthetic_only),
    substance_targeting = coalesce(k.substance_targeting, d.substance_targeting),
    journey_narrative = coalesce(k.journey_narrative, d.journey_narrative),
    opposition_summary_md = coalesce(k.opposition_summary_md, d.opposition_summary_md),
    repeal_plan_md = coalesce(k.repeal_plan_md, d.repeal_plan_md),
    forum_thread_id = coalesce(k.forum_thread_id, d.forum_thread_id),
    review_by = coalesce(k.review_by, d.review_by),
    verification_note = left(concat_ws(' | ', k.verification_note,
      format('merged twin %s (session label %s) on %s', d.id, coalesce(d.session_id, '-'), current_date)), 2000)
  where id = p_keep;

  return n || jsonb_build_object('kept', p_keep, 'dropped', p_drop);
end;
$$;

revoke all on function public.merge_bill_twin(uuid, uuid) from public, anon, authenticated;
grant execute on function public.merge_bill_twin(uuid, uuid) to service_role;
