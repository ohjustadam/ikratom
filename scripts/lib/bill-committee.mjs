/**
 * The committee a bill action names: the one rule (docs/DECISIONS.md
 * "Business rules live in scripts/lib"). src/lib/bill-committee.ts re-exports
 * it typed; sync-bills, sync-bills-via-legiscan and backfill-bill-committees
 * import it. Until 2026-12-14 each of those three scripts carried its own copy.
 *
 * Bill-tracking sources (OpenStates, LegiScan, state-house scrapers) emit
 * action descriptions like:
 *   "Referred to Senate Health Committee"
 *   "Action deferred in Senate Judiciary Committee to 3/25/2026"
 *   "House Recommended for passage, refer to Senate Finance, Ways, and Means Committee"
 *   "To be heard in Assembly Codes Committee"
 *
 * parseCommitteeFromAction(description) extracts the canonical name (e.g.
 * "Senate Health Committee") and a chamber guess, so the bill row can carry a
 * structured current_committee pointer that the UI uses to cross-reference a
 * member's reps with legislator_committees rows.
 *
 * Returns null when no committee is mentioned. Conservative: never returns a
 * name longer than 80 chars or shorter than 8.
 */

// Form A: `<Chamber> <Body> Committee`
//   "Senate Health Committee", "Senate Finance, Ways, and Means Committee",
//   "Assembly Codes Committee".
// The negative lookahead stops the match running across a second chamber
// word: in "House Recommended for passage, refer to Senate Finance, Ways, and
// Means Committee" it skips "House" and locks onto "Senate Finance".
const COMMITTEE_RE_FORM_A =
  /((?:Senate|House|Assembly|Joint)(?:(?!Senate|House|Assembly|Joint)[^.;]){2,80}?Committee)/i;

// Form B: `<Chamber> Committee on <Body>`
//   "Senate Committee on Healthcare", "House Committee on Public Health".
// Far more common in OpenStates last_action text. The body runs 1-60 chars to
// the next punctuation or the end, and is rewritten to "<Chamber> <Body>
// Committee" so the stored name matches legislator_committees rows.
const COMMITTEE_RE_FORM_B =
  /(Senate|House|Assembly|Joint)\s+Committee\s+on\s+((?:(?!Senate|House|Assembly|Joint)[^.;,]){2,60}?)(?=\s*[.;,]|$)/i;

/**
 * @param {string | null | undefined} description
 * @returns {{ name: string, chamber: "house" | "senate" | "joint" | null } | null}
 */
export function parseCommitteeFromAction(description) {
  if (!description) return null;
  const text = String(description);

  const a = text.match(COMMITTEE_RE_FORM_A);
  if (a) {
    const raw = a[1].trim();
    if (raw.length >= 8 && raw.length <= 80) {
      /** @type {"house" | "senate" | "joint" | null} */
      let chamber = null;
      if (/^senate/i.test(raw)) chamber = "senate";
      else if (/^(house|assembly)/i.test(raw)) chamber = "house";
      else if (/^joint/i.test(raw)) chamber = "joint";
      return { name: raw, chamber };
    }
  }

  const b = text.match(COMMITTEE_RE_FORM_B);
  if (b) {
    const chamberRaw = b[1].trim();
    const body = b[2].trim().replace(/\s+/g, " ");
    if (body.length >= 3 && body.length <= 60) {
      const chamberCanonical =
        /^senate/i.test(chamberRaw) ? "Senate"
        : /^(house|assembly)/i.test(chamberRaw) ? chamberRaw[0].toUpperCase() + chamberRaw.slice(1).toLowerCase()
        : "Joint";
      const name = `${chamberCanonical} ${body} Committee`;
      if (name.length >= 8 && name.length <= 80) {
        /** @type {"house" | "senate" | "joint"} */
        const chamber =
          /^senate/i.test(chamberRaw) ? "senate"
          : /^(house|assembly)/i.test(chamberRaw) ? "house"
          : "joint";
        return { name, chamber };
      }
    }
  }

  return null;
}

/**
 * Loose name for cross-referencing a bill's committee with
 * legislator_committees rows: lowercase, drop "Committee", collapse
 * whitespace. "Senate Health Committee" → "senate health".
 * @param {string} s
 * @returns {string}
 */
export function normalizeCommitteeName(s) {
  return s
    .toLowerCase()
    .replace(/\bcommittee\b/g, "")
    .replace(/[^\p{Letter}\p{Number}\s,&-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Two names match if either normalized form contains the other, and the
 * shorter is at least 8 chars (so "senate" alone never matches everything).
 * Tolerates drift such as "Sen. Health & Welfare" vs "Senate Health Committee".
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function committeesMatch(a, b) {
  const na = normalizeCommitteeName(a);
  const nb = normalizeCommitteeName(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const short = na.length <= nb.length ? na : nb;
  const long = short === na ? nb : na;
  return short.length >= 8 && long.includes(short);
}
