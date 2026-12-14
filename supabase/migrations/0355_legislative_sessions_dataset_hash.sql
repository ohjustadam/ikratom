-- 0355: remember which LegiScan dataset each session was last ingested from.
--
-- LegiScan suspends dataset access for "excessive downloads of unchanged
-- datasets, same session_id + dataset_hash", and repeats lengthen the
-- suspension up to permanent. sync-legiscan-datasets.mjs downloaded every
-- session on every run, and on 2026-12-14 a few test runs within minutes got
-- the key's dataset access suspended for the day. The script now skips a
-- session whose getDatasetList hash matches the one stored here, and stores
-- the hash after it ingests that session.
--
-- Additive. Rollback:
--   alter table public.legislative_sessions drop column dataset_hash, drop column dataset_ingested_at;

alter table public.legislative_sessions
  add column if not exists dataset_hash text,
  add column if not exists dataset_ingested_at timestamptz;

comment on column public.legislative_sessions.dataset_hash is
  'LegiScan dataset_hash last ingested by scripts/sync-legiscan-datasets.mjs; an unchanged hash is never downloaded again.';
