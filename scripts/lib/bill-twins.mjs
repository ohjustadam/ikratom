// One bill stored as two rows ("twins").
//
// LegiScan labels a session by its own id ("2250" is New Jersey's 2026-2027
// session); the OpenStates sweep labels it by the assembly or the years ("222",
// "2025-2026"). The bills key is (state, bill_number, session_id), so the same
// bill under both labels became two rows, and one of them stalls: NJ's "CJ's
// Law" S 2271 cleared a Senate committee on 2026-12-10 while its twin still read
// "in committee" (PJ round 6). 279 pairs existed on 2026-12-11.
//
// Two rows are the same bill when they share a state, a bill number (spacing and
// leading zeros ignored) and the session matchSession() resolves them to. A
// number is unique within one session, so that alone identifies the bill; the
// merge also asks for the same last-action day or the same title, so a
// mis-resolved special session (where numbers restart) can never be folded into
// the regular one.

import { matchSession } from "./review-dates.mjs";
import { normBillNumber } from "./bill-session.mjs";
import { isTerminalStatus } from "./bill-status.mjs";

const FINAL = new Set(["enacted", "vetoed"]);

const titleKey = (t) => String(t ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().slice(0, 60);

/** The legislative_sessions row a bill belongs to, as a comparable key. */
export function sessionKey(bill, sessions) {
  const s = matchSession(bill, sessions ?? []);
  return s ? String(s.legiscan_session_id ?? s.id ?? `${s.year_start}-${s.year_end}`) : null;
}

/** Index legislative_sessions rows by state. */
export function sessionsByState(rows) {
  const m = new Map();
  for (const r of rows ?? []) {
    if (!m.has(r.state)) m.set(r.state, []);
    m.get(r.state).push(r);
  }
  return m;
}

/**
 * Groups of rows that are one bill in one session. Local rows have no session
 * and are skipped. Rows whose session can't be resolved are never grouped.
 */
export function findTwinGroups(bills, byState) {
  const groups = new Map();
  for (const b of bills ?? []) {
    if (b.scope && !["state", "federal"].includes(b.scope)) continue;
    const sk = sessionKey(b, byState.get(b.state));
    if (!sk) continue;
    const k = `${b.state}::${normBillNumber(b.bill_number)}::${sk}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(b);
  }
  return [...groups.entries()].filter(([, rows]) => rows.length > 1).map(([key, rows]) => ({ key, rows }));
}

const day = (r) => String(r.last_action_at ?? "").slice(0, 10);

/**
 * Which row to keep and which to fold in, or why the pair is held for a person.
 *
 * The row to keep is the one LegiScan's dataset wrote: its session label is the
 * session's own LegiScan id, so its bill id is right too. (All 78 pairs left on
 * 2026-12-19 had exactly one such row, checked against LegiScan bill by bill.)
 * Failing that, the only row with a LegiScan id.
 *
 * Two rows that last moved on the same day are one bill, however each source
 * words the title: New York's copies differ in nothing else. On different days
 * the titles must agree, and the row being folded in must not carry a LegiScan id
 * of its own, because an old lookup by number could have filled it with another
 * year's bill (MS HB 1077: 2024's facts on a 2025 label).
 *
 * `stray` is the dropped row's own LegiScan id. No two rows can hold one id, so
 * it belongs to some other bill, and whatever LegiScan gave that row (roll calls,
 * actions) must be thrown away before the merge, never moved.
 *
 * `after` is what the merge function can't know: a law either row showed as
 * current stays current, and "dead" beats an open status once the session is over.
 */
export function planTwinMerge(group) {
  const rows = group.rows ?? [];
  if (rows.length !== 2) return { hold: `${rows.length} rows` };
  const ls = rows.filter((r) => r.legiscan_bill_id != null);
  if (!ls.length) return { hold: "no LegiScan row" };
  const own = ls.filter((r) => String(r.session_id) === String(group.key ?? "").split("::")[2]);
  const keep = own.length === 1 ? own[0] : ls.length === 1 ? ls[0] : null;
  if (!keep) return { hold: "both rows carry a LegiScan id" };
  const drop = rows.find((r) => r !== keep);
  const sameDay = Boolean(day(keep)) && day(keep) === day(drop);
  if (!sameDay && drop.legiscan_bill_id != null) return { hold: "the other row may hold another year's bill" };
  if (!sameDay && titleKey(keep.title) !== titleKey(drop.title)) return { hold: "titles differ" };

  const statuses = [...new Set(rows.map((r) => r.status))];
  const law = statuses.includes("enacted");
  const over = rows.every((r) => r.active === false);
  const terminal = statuses.filter(isTerminalStatus);
  if (terminal.length > 1 || (statuses.length > 1 && terminal.length && !law && !(over && terminal[0] === "dead"))
    || (law && statuses.length > 1 && !sameDay)) {
    return { hold: `final status disagrees (${statuses.join(" vs ")})` };
  }
  /** @type {{ active?: true, status?: "dead" }} */
  const after = {};
  if (law && rows.some((r) => r.active)) after.active = true;
  if (statuses.length > 1 && terminal[0] === "dead") after.status = "dead";
  return { keep, drop, after, stray: drop.legiscan_bill_id ?? null };
}

/**
 * The sweep's answer to "does this bill already have a row under another
 * session label?" An exact label match is the upsert's own business, so this
 * only routes a row when no row carries its label yet.
 */
export function existingTwin(row, existing, sessions) {
  const num = normBillNumber(row.bill_number);
  const same = (existing ?? []).filter((e) => e.state === row.state && normBillNumber(e.bill_number) === num);
  if (same.some((e) => String(e.session_id ?? "") === String(row.session_id ?? ""))) return null;
  const sk = sessionKey(row, sessions);
  if (!sk) return null;
  return same.find((e) => sessionKey(e, sessions) === sk) ?? null;
}

/**
 * What a newer OpenStates reading adds to the bill's existing row: progress
 * only (last action, status, committee), and only when it acted later. A final
 * outcome is never replaced by a non-final one, and nothing else on the row
 * (title, relevance, links, AI work) is touched.
 * @returns {Record<string, unknown> | null}
 */
export function progressPatch(existing, row) {
  const newer = row.last_action_at && (!existing.last_action_at || String(row.last_action_at) > String(existing.last_action_at).slice(0, 10));
  if (!newer) return null;
  /** @type {Record<string, unknown>} */
  const patch = { last_action: row.last_action, last_action_at: row.last_action_at, last_synced_at: row.last_synced_at };
  if (row.status && !(FINAL.has(existing.status) && !FINAL.has(row.status))) patch.status = row.status;
  if (row.current_committee_name) {
    patch.current_committee_name = row.current_committee_name;
    patch.current_committee_chamber = row.current_committee_chamber ?? null;
    patch.current_committee_updated_at = row.current_committee_updated_at ?? null;
  }
  return patch;
}
