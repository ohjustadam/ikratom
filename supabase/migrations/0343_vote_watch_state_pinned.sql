-- 0343_vote_watch_state_pinned.sql
--
-- Before the Vote follow-up (2026-11-28). A local story often never names its
-- state ("Warren County to hold public hearings on kratom ban"). Requiring proof
-- of the state before opening a watch lost real votes: Warren County NY passed
-- its ban on 11-26 a week after such a story.
--
-- A watch can now open on a likely state (the classifier's tag and the model's
-- read agree, and the place exists in that state) with state_pinned = false.
-- Such a watch still drives the date search and can be the second source for a
-- meeting the verifier found on an official page in that same state. It never
-- sends members a heads-up until a later story proves the state.
--
-- Rollback: alter table public.local_vote_watches drop column state_pinned;

alter table public.local_vote_watches
  add column if not exists state_pinned boolean not null default true;

comment on column public.local_vote_watches.state_pinned is
  'True when the story''s own text proves the state. Only pinned watches send members a heads-up (0343).';
