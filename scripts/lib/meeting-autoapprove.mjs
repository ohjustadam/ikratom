/**
 * meeting-autoapprove.mjs — which municipal_meetings rows a MACHINE may publish.
 *
 * auto-approve-meetings.mjs promotes a pending meeting straight to the public
 * /calendar and fires the 7d/3d/1d push reminders, with no human click. Until
 * 2026-09-17 its only gates were ai_confidence >= the site_config floor and a
 * non-empty source_url. That trusted the NUMBER without asking who wrote it.
 *
 * extract-news-events.mjs writes whatever confidence the model returns, so a
 * model could publish its own guess by being sure of it. That is what happened.
 * On 2026-09-17 three news-extracted rows were live and future-dated, and two
 * were not meetings at all: "Ban on retail sale of kratom products effective"
 * (a law's effective date, filed as a Naperville City Council meeting, 0.95) and
 * "Expiration of temporary kratom ban" (an expiry, filed as a North Dakota
 * Legislature meeting on 2027-01-01, 0.95). Both would have pushed reminders
 * for meetings that do not exist.
 *
 * So eligibility now depends on PROVENANCE first, confidence second. A row
 * qualifies only when its confidence was assigned by code from structured or
 * verified evidence — never when a model authored the number.
 *
 * ALLOWLIST, NOT DENYLIST, ON PURPOSE. A denylist lets every future writer
 * through by default, which is how this hole opened in the first place. With an
 * allowlist a new writer is held for human review until someone decides it is
 * trustworthy. tests/meeting-autoapprove.test.ts scans every discovered_via
 * literal in scripts/ and fails if one is in neither map, so that decision
 * cannot be skipped by accident.
 *
 * STATE CONSISTENCY (2026-10-03): two approved rows were filed under TX while
 * their body was "North Dakota State Board of Pharmacy" / "North Dakota
 * Legislature Special Session" — Texas members got alerts for a Bismarck
 * meeting. stateConflict() holds any row whose body or locality NAMES another
 * state. Full names only, and "<Name> County/Parish/Township" is ignored first,
 * so Washington County NY or Delaware County OH never trip it.
 */
import { mentionedStates } from "./us-states.mjs";
import { CORROBORATED_FLOOR } from "./vote-watch.mjs";

export { CORROBORATED_FLOOR };

/** Writers whose ai_confidence is assigned by code, not by a model. */
export const VERIFIED_VIA = Object.freeze({
  // meeting-discover.mjs: the model answers multiple choice about ONE fetched
  // page; code supplies url/date/confidence and binds the quote to an agenda
  // item context (#913).
  searxng_verified: "code-scored; quote, date and item context verified on the fetched page",
  gemini_lead_verified: "Gemini only supplies a URL; the page goes through the same verifier",
  // Structured agenda-platform scrapers. No model call anywhere in the path:
  // date, body and agenda text come from the platform's own records.
  legistar_fetch: "structured Legistar agenda record, no model",
  legistar_scan: "clerk's own agenda record (Legistar, NYC, Chicago eLMS), no model",
  open_agenda_scan: "clerk's own agenda record (CivicPlus, CivicClerk, PrimeGov), no model",
  town_site_scan: "agenda file on the town's own website; it must name the place, the day and the body, and list kratom on the docket, no model",
  granicus_fetch: "structured Granicus agenda record, no model",
  granicus_scan: "structured Granicus tenant scan, no model",
  boarddocs_fetch: "structured BoardDocs agenda record, no model",
  civicplus_fetch: "structured CivicPlus agenda record, no model",
});

/** Writers that must always wait for a human, and why. */
export const HUMAN_REVIEW_VIA = Object.freeze({
  news_article: "extract-news-events.mjs stores the MODEL's self-reported confidence",
  gemini_grounded_watchlist_recheck: "recheck-watchlist-meetings.mjs writes Gemini JSON at a fixed 0.85, exactly the floor",
  gemini_grounded: "legacy: the model authored the whole row",
  manual: "entered by a person; a person should publish it",
});

export const VERIFIED_VIA_LIST = Object.freeze(Object.keys(VERIFIED_VIA));

const PLACE_NAMED_AFTER_STATE = /\b[A-Z][a-z]+(?:\s[A-Z][a-z]+)?\s+(?:County|Parish|Township|Borough)\b/g;

/**
 * Reason string when the row's own words put it in a different state, else null.
 * @param {{state?:string|null, locality?:string|null, body_name?:string|null}} m
 */
export function stateConflict(m) {
  const st = String(m?.state ?? "").toUpperCase();
  if (!st) return null;
  const suffix = /,\s*([A-Z]{2})\s*$/.exec(String(m?.locality ?? ""));
  if (suffix && suffix[1] !== st) return `locality says ${suffix[1]}, row says ${st}`;
  const named = mentionedStates(`${m?.body_name ?? ""} ${m?.locality ?? ""}`.replace(PLACE_NAMED_AFTER_STATE, " "));
  if (named.size > 0 && !named.has(st)) return `body names ${[...named].join("/")}, row says ${st}`;
  return null;
}

/**
 * @param {{discovered_via?:string|null, ai_confidence?:number|null, source_url?:string|null, meeting_at?:string|null, state?:string|null, locality?:string|null, body_name?:string|null}} m
 * TWO SOURCES (Before the Vote, 2026-11-28). The verifier holds a meeting at
 * 0.75 when it proved the kratom quote and the date on the agenda page but the
 * page lists several items, so it cannot bind the two for certain. Every one of
 * those held between September and November passed with nobody reviewing it. A
 * pending local_vote_watch for the same state and place is an independent second
 * source: a news story, read separately, saying that body has a kratom vote
 * coming. Together they publish. Provenance, source, future date and state
 * checks still apply, and nothing under 0.75 qualifies.
 *
 * @param {{minConf:number, requireSource:boolean, now?:Date, watch?:{id:string}|null}} policy
 *   watch: the corroborating watch from vote-watch.mjs corroboratingWatch(), if any.
 * @returns {{ok:boolean, reason:string, corroboratedBy?:string}}
 */
export function isAutoApprovable(m, { minConf, requireSource, now = new Date(), watch = null }) {
  const via = String(m?.discovered_via ?? "");
  // Provenance first: a confident number from an untrusted author is still untrusted.
  if (!Object.hasOwn(VERIFIED_VIA, via)) {
    return { ok: false, reason: `unverified provenance (${via || "none"}) — human review` };
  }
  const conf = Number(m?.ai_confidence);
  const twoSources = !!watch?.id && Number.isFinite(conf) && conf >= CORROBORATED_FLOOR && conf < minConf;
  if (!Number.isFinite(conf) || (conf < minConf && !twoSources)) return { ok: false, reason: `confidence ${m?.ai_confidence} < ${minConf}` };
  if (requireSource && !(typeof m?.source_url === "string" && m.source_url.length > 0)) {
    return { ok: false, reason: "no source_url" };
  }
  const at = Date.parse(String(m?.meeting_at ?? ""));
  if (!Number.isFinite(at) || at < now.getTime()) return { ok: false, reason: "not future-dated" };
  const conflict = stateConflict(m);
  if (conflict) return { ok: false, reason: `wrong state? ${conflict} — human review` };
  if (twoSources) {
    return { ok: true, reason: `two sources: ${VERIFIED_VIA[via]}, and a news story says a vote is pending there`, corroboratedBy: watch.id };
  }
  return { ok: true, reason: VERIFIED_VIA[via] };
}
