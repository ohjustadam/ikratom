-- 0344_locality_intel_regulated.sql
--
-- Intent: a local law that licenses or age-gates kratom instead of banning it
-- had no honest legal_status. Kansas City, MO Ordinance 251028 (passed
-- 2026-02-12, in force 2026-04-13) requires a Kratom Retail License, bars sales
-- under 21 and bans adulterated, >2% 7-OH, vaporizable and child-appealing
-- products; the nightly sweep filed it as 'pending_measure' with "no local
-- kratom ordinance found". Adds 'regulated' (natural leaf stays legal under
-- local rules). The ban truth stays in bills; this is the intel layer.
--
-- Rollback:
--   update public.locality_intel set legal_status = 'uncertain' where legal_status = 'regulated';
--   alter table public.locality_intel drop constraint locality_intel_legal_status_check;
--   alter table public.locality_intel add constraint locality_intel_legal_status_check
--     check (legal_status in ('banned','repealed','pending_measure','no_local_law','uncertain'));

alter table public.locality_intel drop constraint if exists locality_intel_legal_status_check;
alter table public.locality_intel add constraint locality_intel_legal_status_check
  check (legal_status in ('banned','repealed','regulated','pending_measure','no_local_law','uncertain'));

comment on column public.locality_intel.legal_status is
  'banned=confirmed local ban in force · repealed=ban rescinded · regulated=local law licenses or age-gates kratom, leaf stays legal · pending_measure=kratom measure proposed/not yet effective · no_local_law=checked, nothing local found · uncertain=insufficient evidence';
