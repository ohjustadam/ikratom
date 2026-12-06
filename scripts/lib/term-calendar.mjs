/**
 * term-calendar.mjs — the pure core of the officials-turnover engine: when does
 * each office turn over, and which seats are on a given ballot.
 *
 * Nothing here is kratom-specific and nothing touches the database, so every
 * rule is unit-tested (tests/term-calendar.test.ts) and the engine can serve
 * any cause. Callers: scripts/sync-seat-watch.mjs.
 *
 * THE TERM-START RULE IS PROVEN, NOT TYPED IN. A state's constitution says when
 * newly elected legislators take office ("the fifteenth day after the general
 * election", "the second Monday in January", "December 1"). Rather than keep 99
 * of those by hand, deriveTermStart() tries every rule shape below against the
 * dates openstates/people actually recorded for the freshmen of the two most
 * recent cycles, and accepts a date for the coming cycle only when every rule
 * that fits BOTH observed cycles predicts the same day. A chamber that fits no
 * rule (Colorado moved its convening day between 2023 and 2025) gets no date:
 * a wrong handover date is worse than none.
 *
 * WHICH SEATS ARE UP comes from NCSL's per-chamber counts plus, for staggered
 * chambers, the district list on the Wikipedia page for that chamber's
 * election. The list is accepted only when its seat count equals NCSL's — two
 * independent sources agreeing — and the caller checks each listed district's
 * incumbent against our roster as well.
 */
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

const DAY = 86_400_000;

/** ISO day → UTC Date. */
function d(iso) { return new Date(`${iso}T00:00:00Z`); }
/** UTC Date → ISO day. */
function iso(date) { return date.toISOString().slice(0, 10); }

export function addDays(day, n) { return iso(new Date(d(day).getTime() + n * DAY)); }

/** US general election: the Tuesday after the first Monday in November. */
export function electionDay(year) {
  const nov1 = new Date(Date.UTC(year, 10, 1));
  const firstMon = 1 + ((8 - nov1.getUTCDay()) % 7);
  return iso(new Date(Date.UTC(year, 10, firstMon + 1)));
}

/** The nth (1-based) weekday (0=Sun) of a month (1-12). */
function nthWeekday(year, month, n, weekday) {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  return iso(new Date(Date.UTC(year, month - 1, 1 + ((weekday - first + 7) % 7) + (n - 1) * 7)));
}

/** November/December belong to the election year; January–March to the year after. */
function yearFor(cycle, month) { return month >= 11 ? cycle : cycle + 1; }

/**
 * Every rule shape tried, simplest first. Rule strings are stored in
 * term_calendar.term_start_rule, so keep them stable:
 *   election+Nd        N days after election day (0 = takes office on election day)
 *   fixed:MM-DD        a calendar day
 *   nth:M:N:W          the Nth weekday W (0=Sun) of month M
 *   firstmon+K:M       K days after the first Monday of month M ("the Wednesday after the first Monday")
 */
export const RULES = (() => {
  const out = [];
  for (let n = 0; n <= 45; n++) out.push(`election+${n}d`);
  for (const md of ["12-01", "12-15", "01-01", "01-02", "01-03"]) out.push(`fixed:${md}`);
  for (const m of [11, 12, 1]) for (let n = 1; n <= 4; n++) for (let w = 0; w <= 6; w++) out.push(`nth:${m}:${n}:${w}`);
  for (const m of [12, 1]) for (let k = 1; k <= 6; k++) out.push(`firstmon+${k}:${m}`);
  return out;
})();

/** The day a rule names for the cycle whose general election is in `cycle`. */
export function applyRule(rule, cycle) {
  let m;
  if ((m = /^election\+(\d+)d$/.exec(rule))) return addDays(electionDay(cycle), Number(m[1]));
  if ((m = /^fixed:(\d\d)-(\d\d)$/.exec(rule))) return `${yearFor(cycle, Number(m[1]))}-${m[1]}-${m[2]}`;
  if ((m = /^nth:(\d+):(\d):(\d)$/.exec(rule))) return nthWeekday(yearFor(cycle, Number(m[1])), Number(m[1]), Number(m[2]), Number(m[3]));
  if ((m = /^firstmon\+(\d):(\d+)$/.exec(rule))) {
    const month = Number(m[2]);
    return addDays(nthWeekday(yearFor(cycle, month), month, 1, 1), Number(m[1]));
  }
  throw new Error(`unknown term-start rule ${rule}`);
}

/**
 * The modal start date of each cycle's freshmen in one chamber.
 * `starts` is every role start date recorded for the chamber (a career list is
 * fine: re-elected members keep their first start, so only newcomers land in a
 * cycle's window). A cycle counts only with >= MIN_N starts and a modal share
 * of at least half, so one appointee sworn in mid-January cannot set a rule.
 *
 * @param {string[]} starts ISO days
 * @param {number[]} cycles election years to look at
 * @returns {{cycle:number, date:string, n:number, of:number}[]}
 */
export const MIN_N = 3;
export function observedStarts(starts, cycles, minN = MIN_N) {
  const out = [];
  for (const cycle of cycles) {
    const from = addDays(electionDay(cycle), -1);
    const to = `${cycle + 1}-02-28`;
    const counts = new Map();
    let of = 0;
    for (const s of starts) {
      if (!s || s < from || s > to) continue;
      of++;
      counts.set(s, (counts.get(s) ?? 0) + 1);
    }
    const [date, n] = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] ?? [];
    if (date && n >= minN && n * 2 >= of) out.push({ cycle, date, n, of });
  }
  return out;
}

const evidenceOf = (obs) => obs.map((o) => `${o.cycle}: ${o.n}/${o.of} took office ${o.date}`).join("; ");

/**
 * Derive the handover day for `target` from observed cycles.
 * Starts from the two most recent observations; every rule that reproduces
 * them must agree on the target cycle's date. When they disagree (California's
 * "first Monday in December" and "27 days after the election" both fit 2022
 * and 2024), the next older cycle is added until one answer remains. A rule
 * that stops fitting as older cycles join is never chosen, so a state that
 * changed its law (Colorado, 2023 vs 2025) simply gets no date.
 *
 * @returns {{date:string, rule:string, evidence:string} | {date:null, reason:string}}
 */
export function deriveTermStart(observations, target) {
  const sorted = [...observations].sort((a, b) => b.cycle - a.cycle);
  if (sorted.length < 2) return { date: null, reason: `only ${sorted.length} observed cycle(s)` };
  let reason = "";
  for (let k = 2; k <= sorted.length; k++) {
    const obs = sorted.slice(0, k);
    const fits = RULES.filter((r) => obs.every((o) => applyRule(r, o.cycle) === o.date));
    if (fits.length === 0) return { date: null, reason: reason || `no rule fits ${obs.map((o) => o.date).join(" and ")}` };
    const dates = new Set(fits.map((r) => applyRule(r, target)));
    if (dates.size === 1) return { date: [...dates][0], rule: fits[0], evidence: evidenceOf(obs) };
    reason = `rules disagree for ${target}: ${[...dates].join(", ")}`;
  }
  return { date: null, reason };
}

/**
 * Both chambers of one state, with a fallback for a chamber too small to judge
 * alone. A partial-term senate can seat only two freshmen in a cycle (Texas,
 * 2024), below MIN_N. Such a chamber borrows its sibling's rule — one
 * constitution usually seats both houses — but only when every start it DID
 * record (one or more freshmen) lands exactly on that rule. A chamber whose
 * own evidence conflicts never borrows.
 *
 * @param {Record<string,string[]>} startsByChamber e.g. { upper: [...], lower: [...] }
 * @param {number[]} cycles observed election years
 * @param {number} target the cycle to predict
 * @returns {Record<string, {date:string|null, rule?:string, evidence?:string, reason?:string}>}
 */
export function deriveStateTermStarts(startsByChamber, cycles, target) {
  /** @type {Record<string, any>} */
  const own = {};
  for (const [chamber, starts] of Object.entries(startsByChamber)) {
    own[chamber] = deriveTermStart(observedStarts(starts, cycles), target);
  }
  /** @type {Record<string, any>} */
  const out = {};
  for (const [chamber, starts] of Object.entries(startsByChamber)) {
    const mine = own[chamber];
    if (mine.date || !/^only \d/.test(mine.reason)) { out[chamber] = mine; continue; }
    const sibling = Object.entries(own).find(([c, r]) => c !== chamber && r.date);
    const weak = observedStarts(starts, cycles, 1);
    if (sibling && weak.length >= 1 && weak.every((o) => applyRule(sibling[1].rule, o.cycle) === o.date)) {
      out[chamber] = {
        date: applyRule(sibling[1].rule, target),
        rule: sibling[1].rule,
        evidence: `rule of the ${sibling[0]} chamber (${sibling[1].evidence}); this chamber agrees: ${evidenceOf(weak)}`,
      };
    } else out[chamber] = mine;
  }
  return out;
}

// ── Year-round: which cycles are coming up ─────────────────────────────────

/**
 * The election cycles still ahead on `today`: this year's and next year's,
 * each kept only until its November election day has passed. On 2026-11-28
 * that is [2027]; on 2027-01-05, [2027, 2028]. Odd years are real cycles:
 * Virginia, New Jersey, Louisiana and Mississippi elect their legislatures
 * then.
 */
export function upcomingCycles(today) {
  const y = Number(String(today).slice(0, 4));
  return [y, y + 1].filter((c) => electionDay(c) >= today);
}

/**
 * States that hold their legislative elections in odd years, read off an
 * even-year NCSL table: every chamber they have is on it with no seats up
 * (NCSL's own note: "No legislative races will be held in 2026 in Louisiana,
 * Mississippi, New Jersey or Virginia because they hold state elections in
 * odd-numbered years"). NCSL publishes no odd-year table, so the even year's
 * counts and term lengths are the official numbers an odd cycle checks against.
 * @param {ReturnType<typeof parseNcslRaces>} ncsl
 * @returns {string[]} state names
 */
export function oddYearStates(ncsl) {
  return [...ncsl].filter(([, r]) => {
    const chambers = [r.upper, r.lower].filter(Boolean);
    return chambers.length > 0 && chambers.every((c) => c.total > 0 && c.up === 0);
  }).map(([name]) => name);
}

/** "All 40 seats in the Senate of Virginia": the seat count an election article states, or null. */
export function parseAllSeats(html) {
  const text = String(html ?? "").replace(/<[^>]+>/g, " ").replace(/&#160;|&nbsp;/g, " ").replace(/\s+/g, " ");
  const m = /\bAll\s+(\d{1,3})\s+seats\b/i.exec(text);
  return m ? Number(m[1]) : null;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** Every "Month D, YYYY" in a text, as ISO days in order of appearance (duplicates dropped). */
export function longDates(text) {
  const out = [];
  const plainText = String(text ?? "").replace(/<[^>]+>/g, " ").replace(/&#160;|&nbsp;/g, " ");
  for (const m of plainText.matchAll(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s+(\d{4})\b/gi)) {
    const iso = `${m[3]}-${String(MONTHS.indexOf(m[1].toLowerCase()) + 1).padStart(2, "0")}-${String(Number(m[2])).padStart(2, "0")}`;
    if (!Number.isNaN(Date.parse(`${iso}T00:00:00Z`)) && !out.includes(iso)) out.push(iso);
  }
  return out;
}

/** The Saturdays of October of a year: the days Louisiana's fall primary can fall on. */
export function octoberSaturdays(year) {
  const out = [];
  for (let day = 1; day <= 31; day++) {
    const dt = new Date(Date.UTC(year, 9, day));
    if (dt.getUTCDay() === 6) out.push(iso(dt));
  }
  return out;
}

/**
 * Louisiana's Board of Ethics publishes a reporting schedule for each election,
 * named by its date (ethics.la.gov/Pub/CampFinan/Sched/20271009.pdf), whose
 * first line names the election and its runoff: "PRIMARY ELECTION – October 9,
 * 2027 GENERAL ELECTION – November 20, 2027". An official, keyless source for a
 * state that does not vote on the federal election day.
 * @returns {{primary:string, general:string|null} | null}
 */
export function parseEthicsSchedule(text) {
  const t = String(text ?? "").replace(/\s+/g, " ");
  const primary = /PRIMARY ELECTION\s*[–—-]\s*([A-Z][a-z]+ \d{1,2}, \d{4})/i.exec(t)?.[1];
  if (!primary) return null;
  const general = /GENERAL ELECTION\s*[–—-]\s*([A-Z][a-z]+ \d{1,2}, \d{4})/i.exec(t)?.[1];
  return { primary: longDates(primary)[0], general: general ? longDates(general)[0] : null };
}

export const LA_ETHICS_SCHEDULE = (day) => `https://www.ethics.la.gov/Pub/CampFinan/Sched/${day.replaceAll("-", "")}.pdf`;

/**
 * Is every seat of an odd-year chamber on this ballot? NCSL's count is the
 * official one; the chamber's Wikipedia election article must say "All N
 * seats" with the same N, and a district table on it, if there is one, must
 * list the same number of seats (per = members per district: New Jersey's
 * Assembly elects two in each of 40 districts).
 * @param {{total:number|null|undefined, allSeats:number|null, tableDistricts?:number|null, per?:number}} counts
 * @returns {{status:"all"|"unverified", reason:string}}
 */
export function oddCycleSeats({ total, allSeats, tableDistricts, per = 1 }) {
  if (!total) return { status: "unverified", reason: "no NCSL seat count" };
  if (allSeats == null) return { status: "unverified", reason: "the election article states no seat count" };
  if (allSeats !== total) return { status: "unverified", reason: `the article says all ${allSeats} seats, NCSL counts ${total}` };
  if (tableDistricts && tableDistricts * per !== total) return { status: "unverified", reason: `the article's district table lists ${tableDistricts * per} seats, NCSL counts ${total}` };
  return { status: "all", reason: `all ${total} seats (NCSL count; the article says all ${allSeats}${tableDistricts ? `, its table lists ${tableDistricts * per}` : ""})` };
}

/**
 * The day a chamber's odd-year election falls on. The federal election day
 * holds when the article names it. A state that votes on another day
 * (Louisiana: an October primary, a November runoff) needs an official
 * schedule, and the article must name the same days: two sources, never a
 * guessed date.
 * @param {string[]} articleDays  longDates() of the chamber's election article
 * @param {{primary:string, general:string|null}|null} official
 * @returns {{date:string|null, runoff:string|null, reason:string}}
 */
export function chamberElectionDate(cycle, articleDays, official) {
  const day = electionDay(cycle);
  if (official?.primary) {
    const named = [official.primary, official.general].filter(Boolean);
    if (named.every((d) => articleDays.includes(d))) {
      return { date: official.primary, runoff: official.general, reason: `official schedule and the article: ${named.join(", ")}` };
    }
    return { date: null, runoff: null, reason: `official schedule says ${named.join(", ")}; the article names ${articleDays.join(", ") || "no date"}` };
  }
  if (articleDays.includes(day)) return { date: day, runoff: null, reason: `the general election day, ${day}, as the article states` };
  return { date: null, runoff: null, reason: `the article does not name ${day}${articleDays.length ? ` (it names ${articleDays.slice(0, 3).join(", ")})` : ""}` };
}

// ── NCSL "2026 legislative races by state and chamber" ─────────────────────

/** NCSL's per-chamber table for an even cycle. It publishes none for odd years. */
export const ncslRacesUrl = (cycle) => `https://www.ncsl.org/elections-and-campaigns/${cycle}-legislative-races-by-state-and-chamber`;
export const NCSL_RACES_URL = ncslRacesUrl(2026);

function num(s) { const n = Number(String(s).replace(/[^\d]/g, "")); return String(s).trim() && Number.isFinite(n) && /\d/.test(s) ? n : null; }
function years(s) { const m = /(\d)\s*year/i.exec(String(s)); return m ? Number(m[1]) : null; }

/**
 * Parse NCSL's chamber table.
 * @returns {Map<string, {upper:{termYears,total,up}|null, lower:{termYears,total,up}|null}>} keyed by state NAME
 */
export function parseNcslRaces(html) {
  const { parseHTML } = require("linkedom");
  const { document } = parseHTML(html);
  const out = new Map();
  for (const table of document.querySelectorAll("table")) {
    const rows = [...table.querySelectorAll("tr")].map((tr) => [...tr.querySelectorAll("th,td")].map((c) => c.textContent.trim().replace(/\s+/g, " ")));
    const head = (rows[0] ?? []).join("|");
    if (!/Senate Seats up/i.test(head) || !/House Seats up/i.test(head)) continue;
    for (const r of rows.slice(1)) {
      if (r.length < 7 || /^totals?$/i.test(r[0])) continue;
      const upper = num(r[2]) != null ? { termYears: years(r[1]), total: num(r[2]), up: num(r[3]) ?? 0 } : null;
      const lower = num(r[5]) != null ? { termYears: years(r[4]), total: num(r[5]), up: num(r[6]) ?? 0 } : null;
      out.set(r[0], { upper, lower });
    }
  }
  return out;
}

// ── Wikipedia "<year> <State> <Chamber> election" district tables ──────────

/**
 * Normalize a district label to our legislators.district form:
 * "District 17", "17th", "17[a]" → "17"; "A" stays "A" (Alaska's senate).
 * Returns null for anything that is not a single district label.
 */
export function normalizeDistrict(text) {
  const t = String(text ?? "").replace(/\[[^\]]*\]/g, "").replace(/\s+/g, " ").trim();
  let m;
  if ((m = /^(?:(?:state\s+)?(?:senate|house|assembly)\s+)?(?:district\s+)?0*(\d{1,3})(?:st|nd|rd|th)?(?:\s+district)?$/i.exec(t))) return String(Number(m[1]));
  if ((m = /^(?:district\s+)?([A-T])$/.exec(t))) return m[1];
  return null;
}

const SKIP_SECTION = /predict|partisanship|competitive|primar|detailed|polling|fundrais|retire|opinion|endorse|result by|vote share/i;

function sectionOf(table) {
  for (let el = table; el; el = el.parentElement) {
    for (let p = el.previousElementSibling; p; p = p.previousElementSibling) {
      if (/^H[2-4]$/.test(p.tagName)) return p.textContent.trim();
      if (p.classList?.contains("mw-heading")) return p.textContent.replace(/\[edit\]/g, "").trim();
    }
  }
  return "";
}

/**
 * The seats on a chamber's ballot, from the page's district summary tables.
 * A table qualifies when its header names both a district and an incumbent;
 * the regular list is the qualifying table with the most districts, and a
 * table under a "Special election(s)" heading is the special list.
 *
 * Each district maps to the incumbent's name as listed (the first name-like
 * cell) plus every cell of the row, because column order varies by page
 * ("District | 2024 pres. | Incumbent", "Dist. | Location | Member") and the
 * caller corroborates by finding OUR incumbent anywhere in the row.
 *
 * @returns {{regular: Map<string,{name:string,cells:string[]}>, special: Map<string,{name:string,cells:string[]}>}}
 */
export function parseWikiSeatTables(html) {
  const { parseHTML } = require("linkedom");
  const { document } = parseHTML(`<html><body>${html}</body></html>`);
  let regular = new Map();
  const special = new Map();
  for (const table of document.querySelectorAll("table.wikitable")) {
    const trs = [...table.querySelectorAll("tr")];
    const head = trs.slice(0, 2).map((tr) => [...tr.querySelectorAll("th")].map((c) => c.textContent.trim()).join("|")).join("|");
    if (!/district|\bdist\.|(^|\|)no\.?(\||$)/i.test(head) || !/incumbent|member/i.test(head)) continue;
    const section = sectionOf(table);
    const isSpecial = /special/i.test(section);
    if (!isSpecial && SKIP_SECTION.test(section)) continue;
    const seats = new Map();
    for (const tr of trs) {
      const cells = [...tr.children].filter((c) => c.tagName === "TD" || c.tagName === "TH");
      // Some pages mark the district cell as a row header (<th>1st</th>); header
      // rows never normalize to a district, so they still fall out below.
      if (cells.length < 2 || !cells.slice(1).some((c) => c.tagName === "TD")) continue;
      const district = normalizeDistrict(cells[0].textContent);
      if (!district || seats.has(district)) continue;
      const texts = cells.slice(1).map((c) => c.textContent.replace(/\[[^\]]*\]/g, "").replace(/\s+/g, " ").trim()).filter(Boolean);
      const name = texts.find((s) => /[a-z]{2,}\s+[a-z]/i.test(s) && !/^(rep|dem|republican|democratic|independent|vacant|incumbent)/i.test(s));
      seats.set(district, { name: (name ?? "").replace(/[†‡*]/g, "").trim(), cells: texts });
    }
    if (isSpecial) for (const [k, v] of seats) special.set(k, v);
    else if (seats.size > regular.size) regular = seats;
  }
  return { regular, special };
}

/** Wikipedia titles to try for one chamber's election article, most likely first. */
export function wikiTitles(year, stateName, office) {
  const s = stateName;
  if (office === "state_senate") {
    if (s === "Nebraska") return [`${year} Nebraska Legislature election`];
    return [`${year} ${s} Senate election`, `${year} ${s} State Senate election`, `${year} ${s} Senate elections`, `${year} ${s} State Senate elections`];
  }
  return [`${year} ${s} House of Representatives election`, `${year} ${s} State House of Representatives election`,
    `${year} ${s} House of Delegates election`, `${year} ${s} General Assembly election`, `${year} ${s} State Assembly election`,
    `${year} ${s} Assembly election`, `${year} ${s} House of Representatives elections`];
}

/** "J. D. Mesnard" and "A.J. McCampbell" read as "JD Mesnard": paired initials are a first name. */
const joinInitials = (s) => String(s ?? "").replace(/\b([A-Za-z])\.\s*([A-Za-z])\.(?=\s)/g, "$1$2");

/**
 * Surname agreement between a listed name and ours. Accents, footnote marks
 * (Wikipedia's † for "retiring"), party tags and suffixes are ignored, and a
 * hyphenated surname matches either part ("Michael Brooks-Jimenez" is our
 * "Michael Brooks"). A surname found in the MIDDLE of the other name counts
 * only when the first names agree too: "Suzy Glowiak" is "Suzy Glowiak
 * Hilton", but "Lindsey Graham" is NOT "Darline Graham Nordone" — the
 * senator who replaced him (2026-07-14), whom a looser rule confirmed as him.
 */
// "Van Schoiack" and "VanSchoiack" are one surname (MO House 9, 2026).
const PARTICLES = new Set(["van", "von", "de", "del", "della", "der", "den", "di", "da", "du", "la", "le", "st"]);
const joinParticles = (w) => w.reduce((out, t, i) => {
  if (i > 0 && PARTICLES.has(w[i - 1]) && i - 1 > 0) out[out.length - 1] += t; else out.push(t);
  return out;
}, []);

export function sameSurname(a, b) {
  const words = (s) => joinParticles(wordsOf(s));
  const x = words(a), y = words(b);
  if (x.length < 2 || y.length < 2) return false;
  const lastParts = (w) => w.at(-1).split("-").filter((p) => p.length > 1);
  const lx = lastParts(x), ly = lastParts(y);
  if (lx.some((p) => ly.includes(p))) return true; // same surname, or one part of a hyphenated one
  const sameFirst = x[0] === y[0];
  return sameFirst && (y.slice(1, -1).some((w) => lx.includes(w)) || x.slice(1, -1).some((w) => ly.includes(w)));
}

function wordsOf(s) {
  return joinInitials(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/\(.*?\)/g, " ").replace(/[^a-z\s'-]/g, " ").replace(/\b(jr|sr|ii|iii|iv)\b/g, " ")
    .split(/\s+/).map((w) => w.replace(/^[-']+|[-']+$/g, "")).filter((t, i) => t.length > 1 || (i === 0 && t)); // a leading initial still counts: "J. Correa"
}

/**
 * The same PERSON, not just the same family name: surname agreement plus the
 * same first initial. congress-legislators lists Sen. Darline Graham Nordone
 * as "Darline Graham", whose surname alone matches "Lindsey Graham", the
 * senator she replaced. Use this wherever a match retires or announces
 * someone. Common nicknames count (Bill / William, Bob / Robert, and clipped
 * names like Van / Ivan or Mando / Armando); anything else fails safe into
 * review.
 *
 * A leading initial is skipped, and one name's first name may be the other's
 * middle name: "N. Scott Phillips", "C. Anthony Muse" and "Michael Sarge
 * Pollock" are how the 2026 Wikipedia tables list our Scott Phillips, Anthony
 * Muse and Sarge Pollock. A shared middle name alone ("Mary Ann" / "Kim Ann")
 * still is not the same person.
 */
export function samePerson(a, b) {
  if (!sameSurname(a, b)) return false;
  const initial = (s) => String(s ?? "").normalize("NFD").replace(/[^A-Za-z\s]/g, " ").trim().toLowerCase()[0];
  if (initial(a) === initial(b)) return true;
  const given = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\(.*?\)/g, " ")
    .replace(/[^a-z\s'-]/g, " ").replace(/\b(jr|sr|ii|iii|iv)\b/g, " ").split(/\s+/).filter((t) => t.length > 1).slice(0, -1);
  const x = given(a), y = given(b);
  if (!x.length || !y.length) return false;
  return x[0][0] === y[0][0] || y.includes(x[0]) || x.includes(y[0]) || sameGivenName(x[0], y[0]);
}

/** Given names and short forms that don't start with the same letter. */
const NICKNAMES = [
  ["william", "bill", "billy"], ["robert", "bob", "bobby"], ["richard", "rick", "dick"], ["edward", "ted", "ned"],
  ["theodore", "ted"], ["charles", "chuck"], ["margaret", "peggy"], ["rebecca", "becky"],
  ["elizabeth", "liz", "beth", "betsy", "betty"], ["anthony", "tony"], ["henry", "hank"], ["gerald", "jerry"],
  ["andrew", "drew"], ["catherine", "kathy", "kate"], ["patricia", "tricia", "trish"],
  ["michael", "mike"], ["james", "jim", "jimmy"], ["john", "jack"], ["steven", "stephen", "steve"], ["lawrence", "larry"],
];
const sameGivenName = (p, q) => NICKNAMES.some((set) => set.includes(p) && set.includes(q))
  || (p.length >= 3 && q.endsWith(p)) || (q.length >= 3 && p.endsWith(q));

/**
 * Stricter than samePerson: the first names must agree outright, or be a known
 * short form. A shared initial is not enough, because Josh Clark and Jasmine
 * Clark can sit in one chamber. Use it when the two names come from different
 * districts, where a same-surname neighbour is a real possibility.
 */
export function sameFullName(a, b) {
  if (!sameSurname(a, b)) return false;
  const first = (s) => joinInitials(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z\s]/g, " ").trim().split(/\s+/)[0];
  const x = first(a), y = first(b);
  const clipped = (p, q) => p.length >= 3 && q.startsWith(p); // Greg / Gregorio, Dan / Daniel
  return x === y || sameGivenName(x, y) || clipped(x, y) || clipped(y, x);
}

/**
 * The same first name and a surname one letter apart: "John Burkey" on the 2026
 * Minnesota House page is our John Burkel. A typo must not announce a
 * departure, so callers send this to review instead of reading a new winner.
 */
export function nearlySamePerson(a, b) {
  const words = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\(.*?\)/g, " ")
    .replace(/[^a-z\s'-]/g, " ").replace(/\b(jr|sr|ii|iii|iv)\b/g, " ").split(/\s+/).filter((t) => t.length > 1);
  const x = words(a), y = words(b);
  if (x.length < 2 || y.length < 2 || x[0] !== y[0]) return false;
  const p = x.at(-1), q = y.at(-1);
  if (p === q || Math.min(p.length, q.length) < 4 || Math.abs(p.length - q.length) > 1) return false;
  let i = 0;
  while (i < p.length && p[i] === q[i]) i++;
  return p.slice(i + 1) === q.slice(i + 1) || p.slice(i + 1) === q.slice(i) || p.slice(i) === q.slice(i + 1);
}

/** Does our official's surname appear anywhere in a listed table row? */
export function rowNamesOfficial(row, fullName) {
  return [row.name, ...row.cells].some((c) => sameSurname(c, fullName));
}
