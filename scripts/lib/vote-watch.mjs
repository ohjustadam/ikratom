/**
 * vote-watch.mjs — the pure half of "Before the Vote" (migration 0341).
 *
 * WHY. 62 of the 65 local kratom bans recorded since May were first alerted
 * AFTER the vote. A dry run on 2026-11-27 showed the platform already saw most
 * of them coming: a third of recent local stories describe a vote still
 * pending, and the meeting finder had found the dates of eight hearings. But
 * the stories almost never state the date (1 of 22), and every meeting held for
 * review passed unreviewed (8 of 8), so no member was told.
 *
 * A local_vote_watch is one place where a vote is pending. This file holds the
 * rules every writer and reader shares, with no I/O, so tests pin them:
 *   - placeKey / coreKey: how a place is matched across tables;
 *   - readVerdict: what we accept from the model reading a story;
 *   - pinState: when a watch is sure enough of its state to tell members;
 *   - corroboratingWatch: the second source that lets a held meeting publish;
 *   - scoreWarnings: the Before the Vote scoreboard.
 */
import { resolveLocality, STATE_NAMES } from "./geo-resolver.mjs";

export const STAGES = Object.freeze(["proposed", "first_reading", "hearing", "final_vote", "other"]);
const STATUSES = new Set(["pending", "decided", "not_a_local_vote"]);

/** A story worth reading for a local vote. The model decides; this only skips obvious state/federal items. */
const LOCAL_RE = /\b(city|council|county|commission(?:ers?)?|aldermen|alderman|ordinance|town(?:ship)?|village|borough|parish|supervisors|selectmen|board of health)\b/i;
/** @param {{ title?: string, specificLocality?: string | null }} [input] */
export function isLocalStory({ title = "", specificLocality = null } = {}) {
  return !!(specificLocality && String(specificLocality).trim()) || LOCAL_RE.test(String(title));
}

const ST_SUFFIX = /,\s*([A-Za-z]{2})\s*$/;

/**
 * Strict match key. Keeps "county"/"parish", so Jackson (a city) and Jackson
 * County never corroborate each other. Drops a ", ST" suffix and "City of".
 */
export function placeKey(s) {
  return String(s ?? "")
    .replace(ST_SUFFIX, "")
    .toLowerCase()
    .replace(/^\s*(?:the\s+)?(?:city|town|village|borough|township)\s+of\s+/, "")
    .replace(/\bsaint\b/g, "st")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Loose key for the scoreboard: local_vote_outcomes writes "Warren" for Warren County. */
export function coreKey(s) {
  return placeKey(s).replace(/\b(county|parish|borough|city|town|village|township)\b/g, " ").replace(/\s+/g, " ").trim();
}

/** "Pocatello and Chubbuck, ID" -> ["pocatello", "chubbuck"]. */
export function coreKeys(s) {
  return String(s ?? "").replace(ST_SUFFIX, "").split(/\s*(?:,|\/|&|\band\b)\s*/i).map(coreKey).filter((k) => k.length >= 2);
}

/** The two-letter state at the end of "Place, ST", or null. */
export function stateSuffix(s) {
  const m = ST_SUFFIX.exec(String(s ?? ""));
  const st = m ? m[1].toUpperCase() : null;
  return st && STATE_NAMES[st] ? st : null;
}

/** Display form of the model's place: trimmed, no ", ST", never a whole state. */
export function cleanPlace(s) {
  const p = String(s ?? "").replace(ST_SUFFIX, "").replace(/\s+/g, " ").trim();
  if (p.length < 2 || p.length > 120) return null;
  if (Object.values(STATE_NAMES).some((n) => n.toLowerCase() === p.toLowerCase())) return null;
  return p;
}

export const WATCH_SYSTEM_PROMPT = `You read one local news story about kratom. Decide whether a LOCAL government vote on kratom (city or town council, county board or legislature, board of health) was STILL PENDING on the day the story was published.
Return ONLY JSON: {"status":"pending"|"decided"|"not_a_local_vote","stage":"proposed"|"first_reading"|"hearing"|"final_vote"|"other","body":string|null,"place":string|null,"state":string|null,"next_date":"YYYY-MM-DD"|null,"date_quote":string|null}
- "decided" = the story reports the final vote already taken (passed, approved, adopted, banned, rejected, voted down). A first reading that passed with a second reading still to come is "pending" with stage "first_reading". A vote that was tabled or postponed to a later meeting is "pending".
- "not_a_local_vote" = a state or federal action, a shop or arrest story, research, or no vote at all.
- place: the city, town or county whose officials vote, as written (e.g. "Whatcom County", "Sequim").
- state: the two-letter code ONLY if the story names the state or a place that can only be in one state. Never guess from a city name alone.
- next_date: ONLY if the text gives the date of the next vote or hearing. date_quote must copy the exact words from the text that give it. Never guess a date.`;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 86_400_000;

/**
 * What we accept from the model for one story. Anything malformed is null, a
 * date is kept only when its quote is really in the text and it falls within
 * 120 days after publication (a law's effective date a year out is not a vote).
 * @param {any} parsed
 * @param {{text:string, published:string}} ctx  published = YYYY-MM-DD
 */
export function readVerdict(parsed, { text, published }) {
  if (!parsed || typeof parsed !== "object" || !STATUSES.has(parsed.status)) return null;
  const stage = STAGES.includes(parsed.stage) ? parsed.stage : "other";
  const aiState = String(parsed.state ?? "").toUpperCase();
  let nextDate = null, dateQuote = null;
  const nd = String(parsed.next_date ?? "");
  const quote = typeof parsed.date_quote === "string" ? parsed.date_quote.trim() : "";
  if (ISO_DAY.test(nd) && quote.length >= 4 && String(text).includes(quote)) {
    const lead = (Date.parse(nd) - Date.parse(published)) / DAY;
    if (lead > 0 && lead <= 120) { nextDate = nd; dateQuote = quote.slice(0, 300); }
  }
  return {
    status: parsed.status,
    stage,
    place: cleanPlace(parsed.place),
    body: typeof parsed.body === "string" && parsed.body.trim() ? parsed.body.trim().slice(0, 200) : null,
    aiState: STATE_NAMES[aiState] ? aiState : null,
    nextDate,
    dateQuote,
  };
}

/** True when the gazetteer knows this place in this state. */
function placeIn(place, st) {
  const r = resolveLocality({ text: `${place}, ${st}` });
  return r.locality === st && r.confidence === "high";
}

/**
 * The state of a watch: { state, pinned, why }.
 *
 * PINNED (members may be told) needs all three:
 *   1. the story's OWN text pins one state with real evidence (confidence
 *      "high"; the resolver's no-evidence fallback says corroborated:true, so
 *      corroborated alone is not enough — memory: wrong-state-roster-gate).
 *      Pass source text only: an alert summary our classifier wrote once said
 *      "Jackson County, Kansas" about a Missouri story;
 *   2. the place exists in that state in the gazetteer;
 *   3. the model, asked separately, does not name a different state.
 *
 * LIKELY (pinned:false; searched and usable as a second source for a meeting
 * verified in that state, but never a member heads-up): the text gives no
 * state either way, the classifier's tag and the model's read do not disagree,
 * and the place exists in that state. Warren County NY's hearing story never
 * named New York; its ban passed a week later.
 *
 * @param {{ title?: string, text?: string, place: string | null, specificLocality?: string | null,
 *   newsState?: string | null, alertState?: string | null, aiState?: string | null }} input
 * @returns {{ state: string | null, pinned: boolean, why: string }}
 */
export function pinState({ title = "", text = "", place, specificLocality = null, newsState = null, alertState = null, aiState = null }) {
  if (!place) return { state: null, pinned: false, why: "no place" };
  const tagged = stateSuffix(specificLocality) ?? (STATE_NAMES[newsState] ? newsState : null) ?? (STATE_NAMES[alertState] ? alertState : null);
  const r = resolveLocality({ title, text, candidateState: tagged });
  if (STATE_NAMES[r.locality] && r.confidence === "high") {
    if (aiState && aiState !== r.locality) return { state: null, pinned: false, why: `model says ${aiState}, text says ${r.locality}` };
    if (!placeIn(place, r.locality)) return { state: null, pinned: false, why: `${place} not found in ${r.locality}` };
    return { state: r.locality, pinned: true, why: r.reason };
  }
  // The text proves nothing. Fall back only where the text does not contradict.
  if (r.locality === "ALL" && r.confidence === "medium") return { state: null, pinned: false, why: `contradicted (${r.reason})` };
  const likely = aiState ?? tagged;
  if (!likely) return { state: null, pinned: false, why: `no state at all (${r.reason})` };
  if (aiState && tagged && aiState !== tagged) return { state: null, pinned: false, why: `model says ${aiState}, tag says ${tagged}` };
  if (!placeIn(place, likely)) return { state: null, pinned: false, why: `${place} not found in ${likely}` };
  return { state: likely, pinned: false, why: `likely ${likely}, not named in the text` };
}

export const CORROBORATED_FLOOR = 0.75;
export const CORROBORATION_WINDOW_DAYS = 45;

/**
 * The pending watch that independently says a vote is coming where this
 * meeting is: same state, same strict place, seen within 45 days before the
 * meeting and opened no later than it. Null when there is none.
 * @param {{state?:string|null, locality?:string|null, meeting_at?:string|null}} m
 * @param {Array<{id:string,state:string,place_key:string,status:string,first_seen_at:string,last_seen_at:string}>} watches
 */
export function corroboratingWatch(m, watches) {
  const st = String(m?.state ?? "").toUpperCase();
  const key = placeKey(m?.locality);
  const at = Date.parse(String(m?.meeting_at ?? ""));
  if (!st || !key || !Number.isFinite(at)) return null;
  return (watches ?? []).find((w) =>
    w.status === "pending" && w.state === st && w.place_key === key &&
    Date.parse(w.first_seen_at) <= at &&
    Date.parse(w.last_seen_at) >= at - CORROBORATION_WINDOW_DAYS * DAY) ?? null;
}

/**
 * Why the meeting a watch points at does not answer "when is the vote?", or
 * null if it does. A watch with a good meeting is left out of the priority date
 * search and sends no heads-up, so counting a rejected row or last month's
 * session as good hides the next vote. Whatcom County, WA stayed tied to its December 1 session while the
 * council set a January 12 hearing (2026-12-22). A day's grace, because a
 * meeting with no known start time is stored at local noon.
 */
export function staleMeeting(meeting, now = new Date()) {
  if (!meeting) return "gone";
  if (meeting.moderation_status === "rejected") return "rejected";
  if (Date.parse(meeting.meeting_at) < now.getTime() - DAY) return "past";
  return null;
}

/** The soonest upcoming meeting in the watch's own state and strict place. */
export function nextMeetingFor(watch, meetings) {
  return (meetings ?? [])
    .filter((m) => m.state === watch.state && placeKey(m.locality) === watch.place_key)
    .sort((a, b) => Date.parse(a.meeting_at) - Date.parse(b.meeting_at))[0] ?? null;
}

/**
 * The scoreboard. For each ban that passed, two questions:
 *   heard: did anything reach members naming the place 3+ days before the vote?
 *   dated: did members have the DATE 3+ days before (an approved meeting or a
 *          heads-up whose date is within 3 days of the vote)? The date is what
 *          lets someone email in time, sign up to speak or show up.
 * The first baseline (2026-11-28) was most bans heard, almost none dated.
 * @param {Array<{state:string|null, locality:string, vote_date:string}>} bans
 * @param {Array<{state:string|null, keys:string[], at:string, via:string, date?:string|null}>} notices
 *   date: the meeting or vote date a notice gave, if it gave one.
 */
export function scoreWarnings(bans, notices) {
  const dayOf = (iso) => Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`);
  const rows = bans.map((b) => {
    const keys = coreKeys(b.locality);
    const vote = dayOf(b.vote_date);
    const hits = notices.filter((n) =>
      (!b.state || !n.state || n.state === b.state) &&
      n.keys.some((k) => keys.includes(k)) &&
      dayOf(n.at) <= vote && dayOf(n.at) > vote - 120 * DAY);
    hits.sort((a, c) => Date.parse(a.at) - Date.parse(c.at));
    const lead = (n) => (n ? Math.round((vote - dayOf(n.at)) / DAY) : null);
    const first = hits[0] ?? null;
    const firstDated = hits.find((n) => n.date && Math.abs(dayOf(n.date) - vote) <= 3 * DAY) ?? null;
    const leadDays = lead(first), datedLeadDays = lead(firstDated);
    return {
      ...b, leadDays, via: first?.via ?? null, datedLeadDays,
      heard: leadDays != null && leadDays >= 3,
      dated: datedLeadDays != null && datedLeadDays >= 3,
    };
  });
  const pct = (n) => (rows.length ? Math.round((100 * n) / rows.length) : 0);
  const heard = rows.filter((r) => r.heard).length;
  const dated = rows.filter((r) => r.dated).length;
  return { rows, total: rows.length, heard, dated, heardPct: pct(heard), datedPct: pct(dated) };
}
