-- 0364: which kratom matters most to a member (owner, 2026-12-21).
--
-- Letters to a single official start neutral. When the member's own profile
-- says they care most about the leaf, extracts or 7-OH, the draft says so in a
-- sentence they can edit. profiles.seven_oh_stance (0143) already covers views
-- on 7-OH; nothing recorded leaf or extracts.
--
-- Optional and private to the member. NULL = no preference, letter stays
-- neutral. Never used to filter or rank anything they see.
--
-- Rollback: alter table public.profiles drop column if exists kratom_focus;

alter table public.profiles
  add column if not exists kratom_focus text
    constraint profiles_kratom_focus_check
    check (kratom_focus is null or kratom_focus in ('leaf', 'extract', 'seven_oh'));

comment on column public.profiles.kratom_focus is
  'Optional: the kratom that matters most to this member (leaf, extract, seven_oh). NULL = no preference. Used ONLY to word their own letters (src/modules/compose/product-position.ts); never for feeds or ranking.';
