// The session a reader sees on a bill: "2024 session", "2025-2026 session".
//
// bills.session_id is a matching key, not text. LegiScan rows hold LegiScan's
// own number for the session, so Oklahoma HB 3574, a 2024 bill, read "2055", and
// about 340 bills showed a number like that where a year belongs (found
// 2026-12-19). OpenStates rows hold "101st", "891" or "2025_26". The stored value
// stays, because the syncs match on it; this turns it into years on the way out.

import { labelYears } from "./bill-session.mjs";
import { calledSession, matchSession } from "./review-dates.mjs";

const LOCAL = new Set(["municipal", "county"]);
const span = (a, b) => (!b || a === b ? `${a}` : `${a}-${b}`);
const suffix = (n) => (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th");
const yearOf = (date) => Number(String(date ?? "").slice(0, 4)) || null;

/** "119" is the 119th Congress, which sits 2025-2026. */
function congressText(label) {
  const n = Number(label.match(/^(\d{2,3})(?:st|nd|rd|th)?$/i)?.[1]);
  if (!n) return null;
  const start = 1789 + (n - 1) * 2;
  return `${n}${suffix(n)} Congress, ${start}-${start + 1}`;
}

/**
 * The session in plain words, or null when there is nothing true to say. A city
 * or county rule has no session. With no session row to go by, the years written
 * in the label are used, then the year of the last action. A bare number is never
 * returned: if it can't be placed, it isn't shown.
 * @param {{ state?: string | null, scope?: string | null, session_id?: string | null, last_action_at?: string | null }} bill
 * @param {Array<Record<string, unknown>> | null | undefined} rows the state's legislative_sessions
 * @returns {string | null}
 */
export function sessionText(bill, rows) {
  if (LOCAL.has(bill.scope ?? "")) return null;
  const label = String(bill.session_id ?? "").trim();
  if (bill.state === "US") {
    const congress = congressText(label);
    if (congress) return congress;
  }
  const row = matchSession(bill, rows);
  if (row?.year_start) {
    const named = String(row.legiscan_session_id) === label || calledSession(label, rows) === row;
    return `${span(row.year_start, row.year_end)} ${row.special && named ? "special session" : "session"}`;
  }
  const acted = yearOf(bill.last_action_at);
  const written = /^\d{4}$/.test(label) && (!acted || Math.abs(Number(label) - acted) > 1) ? null : labelYears(label);
  if (written) return `${span(written.year_start, written.year_end)} session`;
  return acted ? `${acted} session` : null;
}
