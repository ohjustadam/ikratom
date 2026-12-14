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
 *   + liveProceedings/billsOnAgenda), LegiScan getBill's `calendar`, which
 *   sync-bills-via-legiscan.mjs already fetches (no extra queries) but only
 *   when a bill's change_hash moves, and OpenStates' events API, read daily
 *   for every in-session state with a tracked bill (sync-openstates-hearings).
 *   bill_hearings.dedupe_key ("NJ:S2271:2026-12-14") and the alert's own
 *   dedupe_key make one hearing alert once, whichever source saw it first and
 *   whichever row of a twin bill it was on.
 *
 * Pure helpers first (tests/bill-hearings.test.ts), then the two DB writers.
 */
import { billNumberKey } from "./bill-number.mjs";
import { toUtcIso, TZ_BY_STATE } from "./meeting-discover.mjs";
import { deriveStatusFromAction, terminalStatusFromAction, promoteStatus, isTerminalStatus } from "./bill-status.mjs";
import { isTrackedRelevance } from "./kratom-stance.mjs";
import { sessionsForLabel, labelYears } from "./bill-session.mjs";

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

// ── OpenStates ───────────────────────────────────────────────────────────
//
// GET v3.openstates.org/events?jurisdiction=nj&include=agenda lists each
// upcoming meeting with the bills on its agenda (related_entities of type
// "bill"). Checked 2026-12-11: NJ's 12-10 Senate Law and Public Safety meeting
// came back as "Meeting of the Senate Law and Public Safety Committee",
// start_date "2026-12-10T15:00:00+00:00", with S 829 and S 2271 on it.

export const OPENSTATES_API = "https://v3.openstates.org";
/** OpenStates' default page size, and the size the 12-11 check used. */
export const OPENSTATES_PER_PAGE = 20;

/**
 * One page of a state's events with their agendas, sources and committees.
 * @param {{ state: string, after: string, before?: string | null, page?: number, perPage?: number }} opts
 */
export function openStatesEventsUrl({ state, after, before = null, page = 1, perPage = OPENSTATES_PER_PAGE }) {
  const u = new URL(`${OPENSTATES_API}/events`);
  u.searchParams.set("jurisdiction", String(state).toLowerCase());
  u.searchParams.set("after", after);
  if (before) u.searchParams.set("before", before);
  u.searchParams.set("require_bills", "true");
  for (const inc of ["agenda", "sources", "participants"]) u.searchParams.append("include", inc);
  u.searchParams.set("per_page", String(perPage));
  u.searchParams.set("page", String(page));
  return u.toString();
}

/**
 * Keys a bill number can match under. States write the chamber prefix both
 * ways ("SB 59" in LegiScan, "S 59" in OpenStates for North Carolina), so S/SB,
 * H/HB and A/AB are one key; every other prefix (HJR, LD, LB) stays exact.
 */
export function billMatchKeys(n) {
  const key = billNumberKey(n);
  const m = /^([A-Z]+)(\d+)$/.exec(key);
  if (!m) return [key];
  const alias = { S: "SB", H: "HB", A: "AB", SB: "S", HB: "H", AB: "A" }[m[1]];
  return alias ? [key, `${alias}${m[2]}`] : [key];
}

/**
 * A tracked bill that can still be heard: active, anti or pro, not enacted,
 * dead or otherwise finished, and its own session not adjourned. Anything else
 * that turns up on an agenda is another bill reusing the number.
 */
export function hearableBill(bill) {
  return !!bill?.active && isTrackedRelevance(bill.kratom_relevance)
    && !isTerminalStatus(bill.status) && bill.session_sine_die !== true;
}

/** The years of a bills row's session (its LegiScan id, assembly number or years), or null. */
export function billSessionYears(bill, sessions) {
  const own = (sessions ?? []).filter((s) => s.state === bill.state);
  const hit = sessionsForLabel(bill.session_id, own)[0];
  if (hit && Number(hit.year_start)) return { year_start: Number(hit.year_start), year_end: Number(hit.year_end ?? hit.year_start) };
  return labelYears(bill.session_id);
}

/**
 * Whether a hearing on `date` can belong to a bill of this session: from the
 * year before it opens (pre-filed bills) through its last year. No years
 * known proves nothing, so it never blocks.
 */
export function hearingFitsSession(date, years) {
  if (!years) return true;
  const y = Number(String(date).slice(0, 4));
  return y >= years.year_start - 1 && y <= years.year_end;
}

const wallClock = (d, tz) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}` };
};

/**
 * An event's start → { date, starts_at, time_known } in the state's own day.
 * "2026-12-10T15:00:00+00:00" is 10 AM in Trenton; a time with no offset is
 * the state's wall clock; a bare date, an all-day event or local midnight
 * (a placeholder) has no known time. Unreadable → null.
 */
export function openStatesStart(event, state) {
  const raw = String(event?.start_date ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return { date: raw, starts_at: null, time_known: false };
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(raw);
  if (!m) return null;
  const tz = TZ_BY_STATE[String(state).toUpperCase()] ?? "America/New_York";
  let iso;
  if (m[6]) {
    const off = m[6].toUpperCase() === "Z" ? "Z" : m[6].replace(/^([+-]\d{2})(\d{2})$/, "$1:$2");
    const t = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00${off}`);
    if (!Number.isFinite(t)) return null;
    iso = new Date(t).toISOString();
  } else {
    iso = toUtcIso({ y: Number(m[1]), m: Number(m[2]), d: Number(m[3]), hh: Number(m[4]), mm: Number(m[5]) }, state);
    if (!iso) return null;
  }
  const local = wallClock(new Date(iso), tz);
  const time_known = !event.all_day && local.hm !== "00:00";
  return { date: local.date, starts_at: time_known ? iso : null, time_known };
}

const CANCELLED = /\b(cancell?ed|postponed)\b/i;

/** The committee an event is a meeting of, or null when it isn't a committee meeting (a floor session). */
export function openStatesCommittee(event) {
  const name = String(event?.name ?? "").replace(/\s+/g, " ").trim()
    .replace(/^(?:joint\s+)?(?:meeting|hearing|session)\s+of\s+(?:the\s+)?/i, "");
  if (/committee|commission/i.test(name)) return name.slice(0, 200);
  const org = (Array.isArray(event?.participants) ? event.participants : [])
    .find((p) => p?.entity_type === "organization" && p?.name && !/legislature|general assembly|general court/i.test(p.name))?.name;
  const isCommittee = /committee|hearing/i.test(String(event?.classification ?? "")) || !!org;
  if (!isCommittee) return null;
  const base = String(org ?? name).trim();
  if (!base) return null;
  return (/committee|commission/i.test(base) ? base : `${base} Committee`).slice(0, 200);
}

/** One event → the hearing fields every source shares, or null (cancelled, deleted, a floor session, no date). */
export function openStatesHearing(event, state) {
  if (!event || event.deleted) return null;
  if (CANCELLED.test(String(event.status ?? "")) || CANCELLED.test(String(event.name ?? ""))) return null;
  const start = openStatesStart(event, state);
  const committee = openStatesCommittee(event);
  if (!start || !committee) return null;
  const link = [...(event.sources ?? []), ...(event.links ?? []), event.location ?? {}]
    .map((l) => l?.url).find((u) => /^https?:\/\//i.test(String(u ?? "")));
  return {
    ...start,
    committee,
    location: event.location?.name ? String(event.location.name).replace(/\s+/g, " ").trim().slice(0, 200) : null,
    description: /hearing/i.test(String(event.classification ?? "")) ? "Hearing" : "Committee meeting",
    source_ref: event.id ? String(event.id) : null,
    source_url: link ?? null,
  };
}

/** The bills an event's agenda names: [{ identifier, session, title }]. */
export function openStatesAgendaBills(event) {
  const out = [];
  for (const item of Array.isArray(event?.agenda) ? event.agenda : []) {
    for (const e of Array.isArray(item?.related_entities) ? item.related_entities : []) {
      if (e?.entity_type !== "bill") continue;
      const identifier = String(e.bill?.identifier ?? e.name ?? "").trim();
      if (identifier) out.push({ identifier, session: e.bill?.session ?? null, title: e.bill?.title ?? null });
    }
  }
  return out;
}

/**
 * A state's events → [{ bill, hearing }] for its tracked bills. `bills` are
 * that state's rows; a twin's two rows hear once, on the LegiScan row. A bill
 * whose session can't hold the hearing (the number reused in a later session,
 * by OpenStates' session label or the date) is skipped and listed in `skipped`.
 * @param {any[]} events
 * @param {{ state: string, bills: any[], sessions?: any[] }} opts
 */
export function hearingsFromOpenStatesEvents(events, { state, bills, sessions = [] }) {
  const rank = (b) => (b.legiscan_bill_id ? 2 : 0) + (isTrackedRelevance(b.kratom_relevance) ? 1 : 0);
  const byKey = new Map();
  for (const b of [...(bills ?? [])].filter(hearableBill).sort((a, z) => rank(z) - rank(a))) {
    for (const k of billMatchKeys(b.bill_number)) if (!byKey.has(k)) byKey.set(k, b);
  }
  const matches = [];
  const skipped = [];
  const seen = new Set();
  for (const ev of Array.isArray(events) ? events : []) {
    const hearing = openStatesHearing(ev, state);
    if (!hearing) continue;
    for (const ab of openStatesAgendaBills(ev)) {
      const bill = billMatchKeys(ab.identifier).map((k) => byKey.get(k)).find(Boolean);
      if (!bill) continue;
      const years = billSessionYears(bill, sessions);
      const theirs = labelYears(ab.session);
      const otherSession = (years && theirs && !(theirs.year_start <= years.year_end && years.year_start <= theirs.year_end))
        || !hearingFitsSession(hearing.date, years);
      if (otherSession) { skipped.push({ bill, hearing, identifier: ab.identifier, session: ab.session }); continue; }
      const key = `${bill.id}|${hearing.date}`;
      if (seen.has(key)) continue;
      seen.add(key);
      matches.push({ bill, hearing, identifier: ab.identifier });
    }
  }
  return { matches, skipped };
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
  const sourceName = { nj_leg: "New Jersey Legislature committee agenda", openstates: "Open States legislative events calendar" }[source]
    ?? "LegiScan hearing calendar";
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
