/**
 * bill-hearings.mjs — heads-up on state bill moves (PJ round 6, 2026-12-11).
 *
 * On 2026-12-10 New Jersey's S2271 ("CJ's Law") passed a Senate committee and
 * members heard nothing. Two gaps, two halves of this file:
 *
 *   AFTER the move: New Jersey's free, keyless API has every bill's history the
 *   same day (billDetail/billHistory/<BILL>/<SESSION YEAR>). The daily job
 *   writes new actions into bill_actions; the 0076/0196 trigger raises the
 *   alert and push-critical-alerts tells in-state members through the hourly
 *   fan-out. Migration 0351 taught the trigger NJ's wording.
 *
 *   BEFORE the vote: a committee hearing on a tracked bill raises one
 *   "hearing set" alert. Sources: NJ's public committee agendas (calendarEvents
 *   + liveProceedings/billsOnAgenda) and LegiScan getBill's `calendar`, which
 *   sync-bills-via-legiscan.mjs already fetches (no extra queries).
 *   bill_hearings.dedupe_key ("NJ:S2271:2026-12-14") and the alert's own
 *   dedupe_key make one hearing alert once, whichever source saw it first and
 *   whichever row of a twin bill it was on.
 *
 * Pure helpers first (tests/bill-hearings.test.ts), then the two DB writers.
 */
import { billNumberKey } from "./bill-number.mjs";
import { toUtcIso, TZ_BY_STATE } from "./meeting-discover.mjs";
import { deriveStatusFromAction, terminalStatusFromAction, promoteStatus } from "./bill-status.mjs";
import { isTrackedRelevance } from "./kratom-stance.mjs";

export const NJ_API = "https://www.njleg.state.nj.us/api";
export const NJ_SITE = "https://www.njleg.state.nj.us";
/** A hearing further out than this is recorded, not announced (agendas get revised). */
export const ALERT_WINDOW_DAYS = 21;
/** Same as the 0196 trigger: an action older than this is history, not news. */
export const ACTION_RECENCY_DAYS = 21;
const DAY = 86_400_000;

const ymd = (d) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

/** Today in Eastern time, "YYYY-MM-DD" (civic dates anchor to Eastern). */
export function easternToday(now = new Date()) {
  return ymd(now);
}

/** "YYYY-MM-DD" plus n days. */
export function addDays(date, n) {
  return new Date(Date.parse(`${date}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
}

/** One key per hearing: state, bill number (twins and "S 2271"/"S2271" collapse), date. */
export function hearingKey({ state, billNumber, date }) {
  return `${String(state).toUpperCase()}:${billNumberKey(billNumber)}:${date}`;
}

// ── New Jersey ───────────────────────────────────────────────────────────

/** NJ's two-year sessions start in even years; the API names them by that year. */
export function njSessionYear(now = new Date()) {
  const y = Number(easternToday(now).slice(0, 4));
  return y % 2 === 0 ? y : y - 1;
}

/** "12/10/2026" → "2026-12-10"; anything else → null. */
export function parseNjDate(s) {
  const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(String(s ?? ""));
  if (!m) return null;
  const [mo, d, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * billHistory JSON → [{ date, description }], oldest first. Entries without a
 * readable date or text are dropped; same-day entries keep NJ's order (the
 * later one is the newer action). Not an array → null (the API failed).
 */
export function parseNjHistory(json) {
  if (!Array.isArray(json)) return null;
  const rows = [];
  json.forEach((h, i) => {
    const date = parseNjDate(h?.ActionDate);
    const description = String(h?.HistoryAction ?? "").replace(/\s+/g, " ").trim();
    if (date && description) rows.push({ date, description: description.slice(0, 800), i });
  });
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.i - b.i);
  return rows.map(({ date, description }) => ({ date, description }));
}

/** Committee meetings worth reading from a calendarEvents/selectedDay list (cancelled ones dropped). */
export function njMeetings(events) {
  return (Array.isArray(events) ? events : []).filter((e) =>
    e?.Agenda_Type === "M" && e.Agenda_Status !== "C" && e.Committee_House && e.Agenda_Date_Parameter && e.AgendaTypeDescription);
}

/** liveProceedings/billsOnAgenda path for one meeting. */
export function njAgendaPath(meeting) {
  return `${meeting.Agenda_Date_Parameter}/${meeting.Committee_House}/${meeting.AgendaTypeDescription}`;
}

/** Bill numbers an agenda row names ("S2271 (SCS)" → "S2271"), including its identical bill. */
export function njAgendaBillKeys(row) {
  return [row?.Bill, row?.IdenticalBillNumber].filter(Boolean).map((b) => billNumberKey(b)).filter((k) => /^[A-Z]+\d+$/.test(k));
}

/** One meeting → the hearing fields every source shares. */
export function njHearing(meeting) {
  const date = String(meeting.Agenda_Date_Parameter).slice(0, 10);
  const start = Date.parse(meeting.Agenda_Time_Start ?? "");
  return {
    date,
    starts_at: Number.isFinite(start) ? new Date(start).toISOString() : null,
    time_known: Number.isFinite(start),
    committee: meeting.Code_Description ? `${meeting.Code_Description} Committee` : null,
    location: meeting.Agenda_Location ?? null,
    description: "Committee meeting",
    source_ref: `${meeting.Committee_House}:${meeting.Agenda_Date_Parameter}`,
    source_url: `${NJ_SITE}/live-proceedings/${njAgendaPath(meeting)}`,
  };
}

// ── LegiScan ─────────────────────────────────────────────────────────────

// LegiScan calendar type_id: 1 Hearing, 2 Executive Session, 3 Markup Session.
const LEGISCAN_HEARING_TYPES = new Set([1, 2, 3]);

/** "10:00" (24 h) or "1:30 PM" → { hh, mm }; anything else → null. */
export function parseClock(s) {
  const t = String(s ?? "").trim();
  let m = /^(\d{1,2}):(\d{2})\s*([AP])\.?M\.?$/i.exec(t);
  if (m) return { hh: (Number(m[1]) % 12) + (m[3].toUpperCase() === "P" ? 12 : 0), mm: Number(m[2]) };
  m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(t);
  if (m && Number(m[1]) < 24 && Number(m[2]) < 60) return { hh: Number(m[1]), mm: Number(m[2]) };
  return null;
}

/** getBill's `calendar` → hearings. The time is the state's wall clock. */
export function hearingsFromLegiscanCalendar(calendar, state) {
  const out = [];
  for (const c of Array.isArray(calendar) ? calendar : []) {
    const typeId = Number(c?.type_id);
    if (!LEGISCAN_HEARING_TYPES.has(typeId) && !/hearing|session/i.test(String(c?.type ?? ""))) continue;
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(c?.date ?? ""));
    if (!d) continue;
    const clock = parseClock(c.time);
    const desc = String(c.description ?? "").trim();
    const name = desc.replace(/\s+(hearing|executive session|markup session|meeting)$/i, "").trim();
    out.push({
      date: c.date,
      starts_at: clock ? toUtcIso({ y: Number(d[1]), m: Number(d[2]), d: Number(d[3]), hh: clock.hh, mm: clock.mm }, state) : null,
      time_known: !!clock,
      committee: name ? (/committee/i.test(name) ? name : `${name} Committee`) : null,
      location: c.location ? String(c.location).trim() : null,
      description: c.type ? String(c.type) : "Hearing",
      source_ref: c.event_hash ? String(c.event_hash) : null,
      source_url: null,
    });
  }
  return out;
}

// ── Status ───────────────────────────────────────────────────────────────

/**
 * Status a bill's whole history proves: a terminal action (newest first, so
 * post-enactment notes can't hide it) wins, otherwise the furthest stage any
 * action reached. promoteStatus keeps it from ever moving a bill backward.
 * @param {{ date: string, description: string }[]} history
 * @param {string | null} [current]
 * @returns {string | null}
 */
export function statusFromHistory(history, current = null) {
  for (let i = history.length - 1; i >= 0; i--) {
    const t = terminalStatusFromAction(history[i].description);
    if (t) return promoteStatus(current, t);
  }
  let best = current;
  for (const h of history) best = promoteStatus(best, deriveStatusFromAction(h.description));
  return best;
}

/** The newest action (same-day ties go to the later entry). */
export function latestAction(history) {
  return history.length ? history[history.length - 1] : null;
}

// ── Alerts ───────────────────────────────────────────────────────────────

const RANK = { critical: 3, alert: 2, watch: 1 };

/**
 * What the 0076/0196 trigger will do with a new action, for dry runs and
 * logs: null when it stays quiet, else { severity, pattern }.
 */
export function triggerVerdict({ bill, action, keywords, today }) {
  if (!bill?.active || !action?.date) return null;
  if (action.date < addDays(today, -ACTION_RECENCY_DAYS)) return null;
  const desc = String(action.description ?? "").toLowerCase();
  const hit = (keywords ?? [])
    .filter((k) => k.active !== false && desc.includes(String(k.pattern).toLowerCase()))
    .sort((a, b) => (RANK[b.severity] ?? 0) - (RANK[a.severity] ?? 0))[0];
  if (!hit) return null;
  const rel = bill.kratom_relevance;
  const severity = rel === "anti" ? (hit.severity === "critical" ? "critical" : hit.severity === "alert" ? "alert" : "watch")
    : rel === "pro" ? (hit.severity === "critical" ? "alert" : "watch")
    : "watch";
  return { severity, pattern: hit.pattern };
}

/** Members hear about a hearing on an active anti or pro bill, once, while it is still ahead. */
export function hearingAlertable({ bill, hearing, now = new Date(), windowDays = ALERT_WINDOW_DAYS }) {
  if (!bill?.active || !isTrackedRelevance(bill.kratom_relevance)) return false;
  const today = easternToday(now);
  if (hearing.date < today || hearing.date > addDays(today, windowDays)) return false;
  if (hearing.time_known && hearing.starts_at && Date.parse(hearing.starts_at) <= now.getTime()) return false;
  return true;
}

function whenText(hearing, state) {
  const noon = new Date(`${hearing.date}T17:00:00Z`);
  const day = noon.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });
  if (!hearing.time_known || !hearing.starts_at) return day;
  const tz = TZ_BY_STATE[String(state).toUpperCase()] ?? "America/New_York";
  const time = new Date(hearing.starts_at).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  return `${day} at ${time}`;
}

/** The policy_alerts row a hearing raises. Approved: the data is the legislature's own, matched by bill number in code. */
export function hearingAlertRow({ bill, hearing, key, source }) {
  const label = `${bill.state} ${bill.bill_number}`;
  const committee = hearing.committee ?? "a committee";
  const when = whenText(hearing, bill.state);
  const shortDay = new Date(`${hearing.date}T17:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
  const sourceName = source === "nj_leg" ? "New Jersey Legislature committee agenda" : "LegiScan hearing calendar";
  return {
    kind: "bill_event",
    severity: "alert",
    title: `${label} hearing set: ${committee}, ${shortDay}`.slice(0, 200),
    body: [
      `${label} is on the ${committee} agenda for ${when}. Members of that committee decide whether it moves, so now is the time to weigh in.`,
      bill.title ? `Bill: ${String(bill.title).slice(0, 300)}` : null,
      hearing.location ? `Where: ${hearing.location}` : null,
      `Source: ${sourceName}${hearing.source_url ? ` (${hearing.source_url})` : ""}`,
    ].filter(Boolean).join("\n\n"),
    locality: bill.state,
    source_url: hearing.source_url ?? bill.official_url ?? bill.source_url ?? null,
    bill_id: bill.id,
    // A heads-up, not a new campaign: the 0183 auto-campaign trigger stays out.
    action_required: false,
    moderation_status: "approved",
    occurs_at: hearing.starts_at ?? `${hearing.date}T17:00:00Z`,
    dedupe_key: `hearing:${key}`,
  };
}

// ── DB writers ───────────────────────────────────────────────────────────

/**
 * Record hearings for one bill and raise an alert for each new upcoming one.
 * Idempotent: a hearing already in bill_hearings (same state, bill, date) is
 * skipped, and the alert's dedupe_key catches a race between the two sources.
 * @returns {{ seen: number, added: number, alerted: number, lines: string[] }}
 */
export async function recordHearings(sb, { bill, hearings, source, dry = false, now = new Date() }) {
  const res = { seen: 0, added: 0, alerted: 0, lines: [] };
  for (const h of hearings ?? []) {
    res.seen++;
    const key = hearingKey({ state: bill.state, billNumber: bill.bill_number, date: h.date });
    const alertable = hearingAlertable({ bill, hearing: h, now });
    const { data: known } = await sb.from("bill_hearings").select("id").eq("dedupe_key", key).maybeSingle();
    if (known) continue;
    res.lines.push(`hearing ${key} ${h.committee ?? ""}${alertable ? " → alert" : ""}`);
    if (dry) { res.added++; if (alertable) res.alerted++; continue; }

    const { data: row, error } = await sb.from("bill_hearings").upsert({
      bill_id: bill.id, state: bill.state, bill_number: bill.bill_number,
      hearing_date: h.date, starts_at: h.starts_at, time_known: !!h.time_known,
      committee: h.committee, location: h.location, description: h.description,
      source, source_ref: h.source_ref, source_url: h.source_url, dedupe_key: key,
    }, { onConflict: "dedupe_key", ignoreDuplicates: true }).select("id").maybeSingle();
    if (error) { res.lines.push(`  ✗ bill_hearings write: ${error.message.slice(0, 120)}`); continue; }
    if (!row) continue; // the other source won the race
    res.added++;
    if (!alertable) continue;

    const alert = hearingAlertRow({ bill, hearing: h, key, source });
    let { data: ins, error: aErr } = await sb.from("policy_alerts").insert(alert).select("id").maybeSingle();
    if (aErr?.code === "23505") {
      ({ data: ins } = await sb.from("policy_alerts").select("id").eq("dedupe_key", alert.dedupe_key).eq("moderation_status", "approved").maybeSingle());
      aErr = null;
    } else if (!aErr) {
      res.alerted++;
    }
    if (aErr) { res.lines.push(`  ✗ alert insert: ${aErr.message.slice(0, 120)}`); continue; }
    if (ins?.id) await sb.from("bill_hearings").update({ alert_id: ins.id }).eq("id", row.id);
  }
  return res;
}
