/**
 * legistar-events.mjs — pure helpers for reading upcoming agendas from the
 * keyless Legistar webapi (`/v1/{client}/events` + `/events/{id}/eventitems`),
 * and from the two clerk sites read directly (clerk-readers.mjs), which map
 * their meetings and items to the same field names.
 *
 * WHY (2026-10-08): scan-legistar-tenants.mjs scraped Calendar.aspx HTML, which
 * is built client-side — every tenant returned "no meeting links found", so the
 * job wrote "0 hits" nightly while scanning nothing. The webapi returns the same
 * meetings and agenda items as structured JSON, no model anywhere in the path.
 */
import { KRATOM_KEYWORD_RX } from "./kratom-keywords.mjs";
import { toUtcIso, TZ_BY_STATE } from "./meeting-discover.mjs";
import { putOffWords } from "./put-off.mjs";

// Unambiguous kratom terms. KRATOM_KEYWORD_RX also matches a bare "7-OH" /
// "7 OH", which an agenda can print for other reasons ("Item 7 OH..."), so an
// item matched ONLY that way is kept but held below the auto-publish floor.
const STRONG_RX = /\b(kratom[s]?|kratomite|mitragyna|mitragynine|7-?hydroxymitragynine|gas[- ]?station\s+(?:drugs?|heroin|opioids?)|tianeptine)\b/i;

/** Confidence this code assigns: strong term → auto-publishable; "7-OH" only → human review. */
export const CONF_STRONG = 0.95;
export const CONF_WEAK = 0.8; // below AUTOPUBLISH_FLOOR (0.85) on purpose

// A street-furniture or sign permit for a shop whose NAME contains "Kratom"
// ("Awning(s) for CBD Kratom", "Grant(s) of privilege in public way for CBD
// Kratom", both real Chicago Council items) is not kratom policy. Kept for a
// human, never auto-published: members would be told their city is voting on kratom.
const PREMISES_RX = /\b(awning|canop(?:y|ies)|sign ?boards?|permits? for signs?|privileges? in (?:the )?public way|driveway|loading zone)\b|\bsign\(s\)|\bsidewalk caf/i;

/** Why a tenant could not be read, from the HTTP answer. */
export function classifyFailure(status, text) {
  // Akamai's block page. Not a missing token, and no token would fix it.
  if (status === 403 && /Access Denied/i.test(text ?? "")) return "blocked";
  if (status === 401 || status === 403) return "token";   // tenant requires an API token
  return `http-${status}`;
}

const stripTags = (s) => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

/**
 * Agenda items that mention kratom. Looks at the item title, its matter name
 * and the agenda note (HTML stripped). The same item listed twice (New York
 * prints one row per action) counts once.
 * @param {string|null} [ymd] the day of the meeting, to tell an item the clerk puts off (lib/put-off.mjs)
 * @returns {{ title: string, strong: boolean, premises: boolean, putOff: string|null }[]}
 */
export function kratomItems(items, ymd = null) {
  const out = [];
  const seen = new Set();
  for (const it of items ?? []) {
    const hay = [it.EventItemTitle, it.EventItemMatterName, stripTags(it.EventItemAgendaNote)].filter(Boolean).join(" · ");
    if (!KRATOM_KEYWORD_RX.test(hay)) continue;
    const title = stripTags(it.EventItemTitle || it.EventItemMatterName || hay).slice(0, 600);
    if (seen.has(title.toLowerCase())) continue;
    seen.add(title.toLowerCase());
    const premises = PREMISES_RX.test(hay);
    out.push({ title, strong: STRONG_RX.test(hay) && !premises, premises, putOff: ymd ? putOffWords(hay, ymd) : null });
  }
  return out;
}

/**
 * Agenda PDFs have no item rows, so quote the text around each kratom mention
 * as an item of its own. Overlapping mentions share one quote.
 */
export function kratomExcerpts(text, { around = 220, max = 6 } = {}) {
  const s = String(text ?? "").replace(/\s+/g, " ");
  const rx = new RegExp(KRATOM_KEYWORD_RX.source, [...new Set(`${KRATOM_KEYWORD_RX.flags}g`)].join(""));
  const out = [];
  let end = -1;
  for (const m of s.matchAll(rx)) {
    if (m.index < end) continue;
    let a = Math.max(0, m.index - around);
    end = Math.min(s.length, m.index + m[0].length + around);
    if (a > 0) a = s.indexOf(" ", a) + 1;                  // start and end on whole words
    const b = end < s.length ? s.lastIndexOf(" ", end) : end;
    out.push({ EventItemTitle: `${a > 0 ? "…" : ""}${s.slice(a, b).trim()}${b < s.length ? "…" : ""}` });
    if (out.length >= max) break;
  }
  return out;
}

/** "6:30 PM" → { hh: 18, mm: 30 }; anything unparseable → null. */
export function parseEventTime(s) {
  const m = /^\s*(\d{1,2}):(\d{2})\s*([AP])\.?M\.?\s*$/i.exec(String(s ?? ""));
  if (!m) return null;
  let hh = Number(m[1]) % 12;
  if (m[3].toUpperCase() === "P") hh += 12;
  return { hh, mm: Number(m[2]) };
}

/**
 * Legistar prints EventDate as a local midnight with no zone ("2026-10-14T00:00:00")
 * and EventTime as local wall-clock text. Combine them in the tenant state's
 * zone. When no time is published, use local noon (keeps the date right in
 * every US zone) and say so.
 * @returns {{ iso: string, timeKnown: boolean, tz: string } | null}
 */
export function eventMeetingAt(event, state) {
  const zone = TZ_BY_STATE[String(state).toUpperCase()] ?? "America/New_York";
  // Chicago's clerk publishes the real instant, so there is no wall clock to place.
  if (event?.EventUtc) {
    const t = Date.parse(event.EventUtc);
    return Number.isFinite(t) ? { iso: new Date(t).toISOString(), timeKnown: true, tz: zone } : null;
  }
  const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(event?.EventDate ?? ""));
  if (!d) return null;
  const t = parseEventTime(event.EventTime);
  const wall = { y: Number(d[1]), m: Number(d[2]), d: Number(d[3]), hh: t?.hh ?? 12, mm: t?.mm ?? 0 };
  return { iso: toUtcIso(wall, state), timeKnown: !!t, tz: zone };
}

/**
 * One municipal_meetings row for an event that has kratom agenda items.
 * @param {string} [source] where it was read, for the reviewer's note
 */
export function buildMeetingRow(tenant, event, hits, source = `Legistar webapi (${tenant.client})`, via = "legistar_scan") {
  const when = eventMeetingAt(event, tenant.state);
  if (!when || hits.length === 0) return null;
  const strong = hits.some((h) => h.strong);
  const detail = event.EventInSiteURL || null;
  return {
    state: tenant.state,
    locality: tenant.locality,
    body_name: event.EventBodyName || tenant.body || null,
    meeting_at: when.iso,
    time_tba: !when.timeKnown,
    format: "hybrid",
    in_person_address: event.EventLocation ? String(event.EventLocation).slice(0, 300) : null,
    agenda_url: event.EventAgendaFile || detail,
    source_url: detail || event.EventAgendaFile || null,
    agenda_text: hits.map((h) => `• ${h.title}`).join("\n").slice(0, 4000),
    discovered_via: via,
    ai_confidence: strong ? CONF_STRONG : CONF_WEAK,
    ai_notes: `${source} event ${event.EventId}: ${hits.length} kratom agenda item(s)` +
      `${strong ? "" : hits.some((h) => h.premises) ? ", looks like a permit for a shop's premises, held for review" : ", matched only on a bare '7-OH', held for review"}; ` +
      `${when.timeKnown ? `time read in ${when.tz}` : `no time published, set to local noon (${when.tz})`}.`,
    kratom_relevance: "confirmed",
    moderation_status: "pending_review", // auto-approve-meetings publishes legistar_scan rows at/above the floor
  };
}

/**
 * A run that finds no kratom items is normal; a run that READ nothing is
 * broken, and the two must not share a status. Broken = no tenant answered,
 * or there were meetings but not one agenda parsed (an /eventitems shape change
 * or auth wall would look exactly like a quiet week otherwise).
 */
export function scanIsBroken({ answered, events, agendaOk }) {
  return answered === 0 || (events > 0 && agendaOk === 0);
}

/**
 * The run's status word. "partial" = some cities were read and others could not
 * be, so an outage at most of them never hides behind the few that still answer.
 */
export function scanStatus({ broken, unread, inserted }) {
  if (broken) return "error";
  if (unread > 0) return "partial";
  return inserted > 0 ? "success" : "empty";
}

/**
 * Merge the live DB tenants with the static list, one entry per webapi client.
 * DB rows win: they were probed against the webapi itself.
 */
export function mergeTenants(dbRows, staticList, clientFor) {
  const byClient = new Map();
  for (const r of dbRows ?? []) {
    if (!r.webapi_client) continue;
    byClient.set(r.webapi_client, { client: r.webapi_client, state: r.state, locality: r.locality, body: r.body ?? null, fromDb: true });
  }
  const knownLocalities = new Set([...byClient.values()].map((t) => t.locality));
  for (const t of staticList ?? []) {
    const client = clientFor(t);
    if (!client || byClient.has(client) || knownLocalities.has(t.locality)) continue;
    byClient.set(client, { client, state: t.state, locality: t.locality, body: t.body ?? null });
  }
  return [...byClient.values()];
}
