// scripts/lib/data-invariants.mjs
// Contradictions production data must never hold (health check, 2026-12-08).
// Each counter is a pure function over rows the runner reads
// (scripts/check-data-invariants.mjs), so tests pin it with real past cases.
// The rules come from the shared modules, never re-derived here.

import { stoppedWithoutLaw, terminalStatusFromAction } from "./bill-status.mjs";
import { STATE_ABBRS } from "./us-states.mjs";
import { emailRank } from "./legislator-contacts.mjs";

const DAY = 86_400_000;

/** What each counter means, in the words the owner reads in the page. */
export const INVARIANTS = Object.freeze({
  bill_dead_but_enacted: "bills marked dead/failed/vetoed whose last action says signed or enacted",
  bill_enacted_but_failed: "bills marked enacted whose last action says failed, died or vetoed",
  vote_before_term: "roll-call votes credited to an official whose term began 30+ days later, and not the same LegiScan person",
  campaign_past_end: "active campaigns past their end date",
  alert_bill_wrong_state: "alerts about a bill from a different state",
  leaf_derived_banned_vs_admin: "states an admin marked legal/KCPA/protected whose derived leaf status says banned",
  legislator_email_wrong_district: "officials whose district-numbered inbox (district07@, rep42@, sd12@) names another district",
  bill_twin_pairs: "bills stored twice in one session (LegiScan and OpenStates labels), see scripts/merge-bill-twins.mjs",
});

/**
 * LA SB 154 read "Dead" while its last action was "Effective date 8/1/2025."
 * (#1129); TN SB 0370 read "enacted" after "Failed in Senate Judiciary
 * Committee" (2026-12-12, the wrong LegiScan code map). Both directions count.
 * @param {Array<{ status?: string | null, last_action?: string | null }>} bills
 */
export function billStatusContradictions(bills) {
  const deadButEnacted = [];
  const enactedButFailed = [];
  for (const b of bills ?? []) {
    const fromAction = terminalStatusFromAction(b.last_action);
    if (stoppedWithoutLaw(b.status) && fromAction === "enacted") deadButEnacted.push(b);
    else if (String(b.status ?? "").toLowerCase() === "enacted" && (fromAction === "dead" || fromAction === "vetoed")) enactedButFailed.push(b);
  }
  return { deadButEnacted, enactedButFailed };
}

/**
 * A vote cast before the official took office belongs to someone else: the
 * roster matched a namesake or a successor (#1245 backfilled members per roll
 * call). The grace covers swearing-in dates recorded a little late.
 *
 * term_start_date is the CURRENT term's start, so a long-serving member's old
 * votes always look "early" (1,099 rows on 2026-12-12, every one the same
 * LegiScan person). When both sides carry a LegiScan people id and they agree,
 * the vote is theirs and it does not count.
 * @param {Array<{ vote_date?: string | null, term_start_date?: string | null, vote_people_id?: number | null, legislator_people_id?: number | null }>} rows
 */
export function votesBeforeTerm(rows, graceDays = 30) {
  return (rows ?? []).filter((r) => {
    if (r.vote_people_id && r.legislator_people_id && r.vote_people_id === r.legislator_people_id) return false;
    const vote = Date.parse(r.vote_date ?? "");
    const start = Date.parse(r.term_start_date ?? "");
    return Number.isFinite(vote) && Number.isFinite(start) && start - vote > graceDays * DAY;
  });
}

/**
 * PJ round 5 found a May vote campaign still live in December (#1253). This is
 * the plain reading: active, not standing, and its ends_at has passed.
 * @param {Array<{ active?: boolean | null, is_standing?: boolean | null, ends_at?: string | null }>} rows
 */
export function campaignsPastEnd(rows, now = Date.now()) {
  return (rows ?? []).filter((c) => {
    const end = Date.parse(c.ends_at ?? "");
    return c.active === true && !c.is_standing && Number.isFinite(end) && end < now;
  });
}

/**
 * An alert filed under one state about another state's bill. FED, ALL and
 * federal bills ("US") are not states, so they never count.
 * @param {Array<{ locality?: string | null, bill_state?: string | null }>} rows
 */
export function alertsOnWrongStateBill(rows) {
  return (rows ?? []).filter((a) => {
    const alertState = String(a.locality ?? "").toUpperCase();
    const billState = String(a.bill_state ?? "").toUpperCase();
    return STATE_ABBRS.has(alertState) && STATE_ABBRS.has(billState) && alertState !== billState;
  });
}

/**
 * The admin's leaf status wins on every public page, so today these states
 * read right. But the derived value is what shows if the admin value is ever
 * cleared, and 9 states would then read "banned" though they are not
 * (IA, NJ, UT, RI and others, read 2026-12-12).
 * @param {Array<{ state?: string, admin_leaf_status?: string | null, derived_leaf_status?: string | null }>} rows
 */
export function leafDerivedBannedAgainstAdmin(rows) {
  const permits = new Set(["legal", "kcpa", "protected"]);
  return (rows ?? []).filter((r) =>
    String(r.derived_leaf_status ?? "").toLowerCase() === "banned" && permits.has(String(r.admin_leaf_status ?? "").toLowerCase()));
}

// A seat's inbox, not the person's: "district07@senate.virginia.gov",
// "rep42@ohiohouse.gov", "sd12@ohiosenate.gov", "hse81@legis.la.gov",
// "h76@iga.in.gov". After redistricting or a move to another seat the old
// address reaches someone else or bounces.
const DISTRICT_INBOX = /^(?:district|dist|rep|sen|senator|sd|hd|ad|hse|house|assembly|h|s)[._-]?0*(\d{1,3})$/i;

/**
 * The district a seat inbox names, or null for a personal address. Only an
 * official domain counts (emailRank 2): "jas2nm@gmail.com" is a person.
 * @param {string | null | undefined} email
 */
export function districtInboxNumber(email) {
  const [local, domain] = String(email ?? "").trim().split("@");
  if (!local || !domain || emailRank(email) < 2) return null;
  const m = local.match(DISTRICT_INBOX);
  return m ? Number(m[1]) : null;
}

/**
 * VA Sen. Aaron Rouse moved from District 7 to 22 in 2024 and kept
 * "district07@senate.virginia.gov" here; PJ's letter bounced (2026-12-11).
 * Flags an official whose seat inbox names a district other than theirs.
 * A district with no number in it (at-large) is never flagged.
 * @param {Array<{ email?: string | null, district?: string | null }>} rows
 */
export function districtEmailMismatches(rows) {
  return (rows ?? []).filter((r) => {
    const inbox = districtInboxNumber(r.email);
    const seat = String(r.district ?? "").match(/\d+/)?.[0];
    return inbox != null && seat != null && Number(seat) !== inbox;
  });
}

/**
 * Counters that went up since the last run. No last run (the first one, or
 * an unreadable note) means no baseline, so nothing has "risen".
 * @param {Record<string, number> | null | undefined} prev
 * @param {Record<string, number>} cur
 */
export function risenCounts(prev, cur) {
  if (!prev || typeof prev !== "object") return [];
  return Object.keys(cur).filter((k) => Number(cur[k]) > Number(prev[k] ?? 0));
}
