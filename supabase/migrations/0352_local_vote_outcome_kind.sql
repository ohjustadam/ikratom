-- 0352_local_vote_outcome_kind.sql
--
-- What a local vote was ABOUT, so a regulation adopted in place of a ban can be
-- told apart from a ban (PJ round 6: "Recent wins"; Dawson County, GA adopted
-- sales rules on 2026-12-03 after a ban was proposed).
--
-- local_vote_outcomes.outcome names what happened to the MEASURE: 'passed' is a
-- ban passing when the measure is a ban (memory local-vote-outcomes-semantics).
-- Two flat, factual columns, never a verdict:
--   measure_kind    'ban' | 'regulation' | null (unknown). The extractor sets it
--                   from the headline; the backfill below does the same, and
--                   leaves anything unclear null.
--   instead_of_ban  true only when a source shows a ban was proposed and the body
--                   adopted regulation instead. Never inferred from a headline:
--                   set by hand from the sources, like Dawson below.
--
-- Table-level grants already cover new columns (no column grants on this table).
--
-- Rollback:
--   alter table public.local_vote_outcomes drop column instead_of_ban, drop column measure_kind;

alter table public.local_vote_outcomes
  add column if not exists measure_kind text,
  add column if not exists instead_of_ban boolean not null default false;

alter table public.local_vote_outcomes drop constraint if exists local_vote_outcomes_measure_kind_chk;
alter table public.local_vote_outcomes add constraint local_vote_outcomes_measure_kind_chk
  check (measure_kind is null or measure_kind in ('ban', 'regulation'));

-- Same rule as measureKind() in scripts/lib/local-vote-kind.mjs.
update public.local_vote_outcomes
   set measure_kind = case
     when measure ~* '\m(ban|bans|banned|banning|prohibit\w*|outlaw\w*)\M' then 'ban'
     when measure ~* '\m(regulat\w*|rules|licens\w*|permit\w*|age limit|minimum age)\M' then 'regulation'
   end
 where measure_kind is null;
