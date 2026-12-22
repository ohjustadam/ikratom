/**
 * official-due.mjs: when an official is due a check that they are still in
 * office, and what the evidence says (migration 0371, scripts/settle-officials.mjs).
 *
 * The rule: 30 days before the term ends; with no end date, 90 days after we
 * last saw them in office. Inside those last 30 days one confirmation carries
 * them to the end date. From the end date on, only an official's own list or
 * office page counts: a volunteer dataset can still show last term's members.
 */
import { addDays } from "./term-calendar.mjs";

export const WINDOW = 30;   // days before the end date
export const RECHECK = 90;  // days after the last confirmation, with no end date
export const OVERDUE = 14;  // days a person may stay due before the run is called unhealthy
const FRESH = 30;           // a confirmation is written again only when it is this old, or when the person is due

export const eastern = (at) => (at ? new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(at)) : null);

/** A body's own list or page, not a dataset that may lag a change of hands. */
export const ownWord = (by) => Boolean(by) && !/openstates|^names only/i.test(by);

export function nextCheck({ end, seen, today }) {
  if (!end) return seen ? addDays(seen, RECHECK) : today;
  const window = addDays(end, -WINDOW);
  if (today < window) return window;
  return today < end && seen && seen >= window ? end : today < end ? window : end;
}

// Offices filled by appointment, or by a chamber choosing its own president, have no term of their own to roll forward.
const NOT_ELECTED = {
  attorney_general: new Set(["AK", "HI", "ME", "NH", "NJ", "TN", "WY"]),
  secretary_of_state: new Set(["DE", "FL", "MD", "ME", "NH", "NJ", "NY", "OK", "PA", "TN", "TX", "VA"]),
  lt_governor: new Set(["TN", "WV"]),
  governor: new Set(),
};
const TWO_YEARS = new Set(["NH", "VT"]);

/** The end of the term that began when this one ended. Null when no fixed rule gives it: then they are checked every 90 days. */
export function newEnd({ role, state, level, term_end_date: end }) {
  if (level !== "state" || !end || !NOT_ELECTED[role] || NOT_ELECTED[role].has(state)) return null;
  return `${Number(end.slice(0, 4)) + (TWO_YEARS.has(state) ? 2 : 4)}${end.slice(4)}`;
}

/** Staying (with the next check date, and a new end date when a term has just ended), or not confirmed. */
export function settleOne(r, today) {
  let end = r.term_end_date ?? null;
  const seen = eastern(r.last_confirmed_at), patch = {};
  if (end && end <= today) {
    if (!seen || seen < end || !ownWord(r.confirmed_by)) return { verdict: "not_confirmed" };
    patch.term_end_date = end = newEnd(r);
  }
  const next = nextCheck({ end, seen, today });
  return next > today ? { verdict: "staying", patch: { ...patch, verify_by: next } } : { verdict: "not_confirmed" };
}

/** What a city or county page says about one person, judged by how many of their colleagues it names. */
export function pageVerdict({ onPage, colleagues }) {
  if (onPage) return "listed";
  const named = colleagues.filter(Boolean).length;
  return named >= 2 && named >= colleagues.length * 0.6 ? "absent" : "unreadable";
}

/**
 * A saved letter list after people left. A list this long is a whole
 * legislature, so whoever took a seat takes its place on it, one for one. A
 * shorter list is a committee or a hand-picked few: the new person in the seat
 * was not chosen, so the name only comes off. Never emptied: an empty list
 * would widen the letter to everyone.
 */
export const WHOLE_LIST = 41;
export function savedList(ids, left, inSeat) {
  const keep = ids.filter((id) => !left.has(id)), on = new Set(keep);
  if (ids.length >= WHOLE_LIST) for (const id of ids) {
    if (!left.has(id)) continue;
    const next = inSeat(left.get(id)).find((x) => !on.has(x));
    if (next) { on.add(next); keep.push(next); }
  }
  return keep.length ? keep : ids;
}

/** What a new official's record still lacks. */
export function missingDetails(r, { committees }) {
  const want = [["email", r.email], ["phone", r.phone], ["office address", r.office_address], ["website", r.website], ["photo", r.portrait_url], ["party", r.party]];
  const out = want.filter(([, v]) => !v).map(([k]) => k);
  if (!r.district && ["state_house", "state_senate"].includes(r.role)) out.push("district");
  if (!committees && ["state_house", "state_senate", "us_house", "us_senate"].includes(r.role)) out.push("committees");
  return out;
}

/** A reader saw these people in office. Written only for those who are due or not confirmed in the last 30 days. */
export async function confirmSeen(sb, ids, by, today = eastern(new Date())) {
  const now = new Date().toISOString(), old = new Date(Date.now() - FRESH * 86_400_000).toISOString();
  const chunks = [];
  for (let i = 0; i < ids.length; i += 150) chunks.push(ids.slice(i, i + 150));
  let n = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (chunks.length) {
      const { count, error } = await sb.from("legislators").update({ last_confirmed_at: now, confirmed_by: by }, { count: "exact" })
        .in("id", chunks.shift()).eq("active", true).or(`last_confirmed_at.is.null,last_confirmed_at.lt.${old},verify_by.lte.${today}`);
      if (error) console.log(`  ! confirming ${by}: ${error.message}`); else n += count ?? 0;
    }
  }));
  return n;
}
