/**
 * The "which products do you mean?" paragraph in campaign letters.
 *
 * Every neutral letter used to carry one long sentence listing five compound
 * classes as "a family of products" called kratom. PJ (2026-12-19) found it in
 * nearly every draft. It read like a lab report, and it counted synthetics as
 * kratom, which our own letter check refuses (kratom-conflation.ts). These say
 * the same thing in two or three plain sentences, worded for who is reading.
 *
 * Still neutral, per the owner's 2026-05-14 rule: none of them says whether the
 * leaf or 7-OH should be legal. The letters in the database carry the same
 * words (migration 0362); tests/letter-scope.test.ts holds the two together.
 */
export const LETTER_SCOPE = {
  // State bills and general policy news.
  policy:
    "Kratom is the leaf of a tree. Some of what is sold under the kratom name is something else: concentrated or lab-made 7-hydroxymitragynine (7-OH). A law written for one can easily catch the other.",
  // City and county ordinances.
  ordinance:
    "Kratom is a plant. Shops also sell concentrated and lab-made 7-hydroxymitragynine (7-OH) under the same name, and that is a different product. An ordinance that treats them as one thing can end up doing more, or less, than you intend.",
  // Enforcement, FDA and DEA actions.
  enforcement:
    "Natural kratom leaf and concentrated 7-hydroxymitragynine (7-OH) are often sold side by side under the same name, but they are not the same product. When an action doesn't say which one it means, shops and customers are left guessing.",
  // Boards of pharmacy and agency rules.
  rule:
    "Natural kratom leaf is one product. Concentrated or lab-made 7-hydroxymitragynine (7-OH) is another, even when the label says kratom. A rule that doesn't say which one it covers can reach much further than intended.",
};
