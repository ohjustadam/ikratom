// scripts/lib/us-states.mjs
// THE list of US states (50 + DC) for the site and the scripts alike. The site
// reads it through src/lib/state-names.ts. Until 2026-12-12 there were 21
// copies of the name table and 29 of the code list, and they disagreed on
// whether DC was in and what to call it.
//
// Core job beyond the table: mentionedStates() corroborates an AI-claimed
// locality against article text so we NEVER publish a wrong-state alert. The
// wrong-state gate itself is reconcileLocality in geo-resolver.mjs.

/** Official names, by postal code. @type {Readonly<Record<string, string>>} */
export const STATE_NAMES = Object.freeze({
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California",
  CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "District of Columbia",
  FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana",
  IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri",
  MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey",
  NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota",
  OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island",
  SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin",
  WY: "Wyoming",
});

/** The 51 postal codes, in the table's order. @type {readonly string[]} */
export const US_STATE_CODES = Object.freeze(Object.keys(STATE_NAMES));

export const STATE_ABBRS = new Set(US_STATE_CODES);

/** Postal code by official name ("District of Columbia" -> "DC"). @type {Readonly<Record<string, string>>} */
export const STATE_CODE_BY_NAME = Object.freeze(Object.fromEntries(Object.entries(STATE_NAMES).map(([code, name]) => [name, code])));

/** What the site shows: the official name, except DC reads "D.C.". @type {Readonly<Record<string, string>>} */
export const STATE_LABELS = Object.freeze({ ...STATE_NAMES, DC: "D.C." });

// Longest names first so "West Virginia" matches before "Virginia".
const NAME_ENTRIES = Object.entries(STATE_NAMES)
  .map(([abbr, name]) => [name.toLowerCase(), abbr])
  .sort((a, b) => b[0].length - a[0].length);

/**
 * Set of state abbrs whose FULL NAME appears in the text. Full-name matching
 * only — 2-letter abbreviations ("IN"/"OR"/"ME"/"OK"/"HI"…) are far too noisy
 * in prose. High precision; low recall is fine, because a missed mention just
 * routes the alert to human review instead of publishing a guessed state.
 */
export function mentionedStates(text) {
  const out = new Set();
  if (!text) return out;
  let t = String(text);
  for (const [name, abbr] of NAME_ENTRIES) {
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // Negative lookahead for "<name> City" — "Kansas City" is in Missouri,
    // not Kansas; "Oklahoma City"/"New York City" are unambiguous but excluding
    // them just means status-quo, never a wrong flag.
    const re = new RegExp(`(^|[^a-z])${esc}(?!\\s+city\\b)(?=[^a-z]|$)`, "gi");
    if (!re.test(t)) continue;
    out.add(abbr);
    // Blank the match so "West Virginia" is not read again as Virginia (it
    // was, until 2026-12-12: a WV story labelled VA passed the wrong-state guard).
    t = t.replace(re, (m, pre) => pre + " ".repeat(m.length - pre.length));
  }
  return out;
}
