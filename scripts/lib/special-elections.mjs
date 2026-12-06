/**
 * special-elections.mjs: state legislative special elections and their
 * runoffs, read from Wikipedia's "<year> United States state legislative
 * elections" article (its "Special elections" section, one table per state).
 * Pure, no I/O; tested in tests/special-elections.test.ts.
 *
 * Why this page: it is the one free, keyless list that covers every state, and
 * it keeps each race's history in one row. The Results cell says why the seat
 * is open and when it is filled:
 *   "Incumbent died November 12, 2026. New member to be elected March 13, 2027."
 *   "New member elected February 3, 2026. Republican hold."
 *   "New member elected January 6, 2026, after no candidate received over 50%
 *    of the vote on December 9, 2025."  (a runoff)
 * and the Candidates cell ticks the winner ("▌Y Kristin Nelson (Republican) 84.7%").
 *
 * Never read: Ballotpedia, and Nevada's legislature site (owner rule).
 */
import { createRequire } from "node:module";
import { longDates, normalizeDistrict } from "./term-calendar.mjs";
import { tableGrid, winnersFromRow } from "./election-results.mjs";
import { STATE_NAMES } from "./us-states.mjs";

const require = createRequire(import.meta.url);
const ABBR = Object.fromEntries(Object.entries(STATE_NAMES).map(([a, n]) => [n.toLowerCase(), a]));

export const specialsPageTitle = (year) => `${year} United States state legislative elections`;

/** A chamber label on the page → our legislators.role. DC's council and Nebraska's unicameral legislature are stored as state_senate. */
export function officeOf(chamber) {
  const c = String(chamber ?? "").toLowerCase();
  if (/senate|council|legislature/.test(c)) return "state_senate";
  if (/house|assembly|delegates/.test(c)) return "state_house";
  return null;
}

/** The page's district label in our legislators.district form. DC's wards are "Ward 4" and "At-Large" in our roster. */
export function districtFor(state, chamber, label) {
  const t = String(label ?? "").replace(/\[[^\]]*\]/g, "").trim();
  if (state === "DC") {
    if (/at-?\s?large/i.test(t)) return "At-Large";
    const n = normalizeDistrict(t.replace(/^ward\s+/i, ""));
    return n ? `Ward ${n}` : null;
  }
  return normalizeDistrict(t) ?? (/^[A-Za-z][A-Za-z0-9 .'-]{1,40}$/.test(t) ? t : null);
}

/**
 * What the Results cell says about the race's date.
 *   date        the day the seat is filled (the runoff's day when there is one), or null (TBD)
 *   firstRound  the first round's day when a runoff follows it
 *   held        true once the page says "elected", not "to be elected"
 *   runoff      the day is a runoff's
 *   tbd         announced, with no date yet ("New member to be elected TBD")
 */
const DATE = "(?:January|February|March|April|May|June|July|August|September|October|November|December)\\s+\\d{1,2},\\s+\\d{4}";

export function raceDates(results) {
  const t = String(results ?? "").replace(/\s+/g, " ");
  const round = new RegExp(`no candidate received (?:over|more than|a majority)[^.]*?on\\s+(${DATE})`, "i").exec(t);
  const firstRound = round ? longDates(round[1])[0] : null;
  const filled = new RegExp(`New members?\\s+(to be\\s+)?elected\\s+(TBD|${DATE})`, "i").exec(t);
  if (filled) return { date: /TBD/i.test(filled[2]) ? null : longDates(filled[2])[0], firstRound, held: !filled[1], runoff: !!firstRound, tbd: /TBD/i.test(filled[2]) };
  // Before a runoff some rows say only "A runoff will be held January 6, 2026".
  const runoff = new RegExp(`runoff(?:\\s+election)?\\s+(?:will be\\s+|to be\\s+|is\\s+)?(?:held|scheduled)\\s+(?:for\\s+|on\\s+)?(${DATE})`, "i").exec(t);
  if (runoff) return { date: longDates(runoff[1])[0], firstRound, held: false, runoff: true, tbd: false };
  // Anything else ("Interim appointee elected ...", "elected outright after ...")
  // is a race already over that the reader does not need.
  return { date: null, firstRound: null, held: false, runoff: false, tbd: false };
}

function sectionOf(table) {
  for (let el = table; el; el = el.parentElement) {
    for (let p = el.previousElementSibling; p; p = p.previousElementSibling) {
      if (/^H[2-4]$/.test(p.tagName)) return p.textContent.replace(/\[edit[^\]]*\]/g, "").trim();
      if (p.classList?.contains("mw-heading")) return p.textContent.replace(/\[edit[^\]]*\]/g, "").trim();
    }
  }
  return "";
}

/**
 * Every special-election race on the page.
 * @returns {{state:string, office:string, district:string, incumbent:string, results:string,
 *   date:string|null, firstRound:string|null, held:boolean, winners:string[]}[]}
 */
export function parseSpecialElections(html) {
  const { parseHTML } = require("linkedom");
  const { document } = parseHTML(`<html><body>${html}</body></html>`);
  const out = [];
  for (const table of document.querySelectorAll("table.wikitable")) {
    const grid = tableGrid(table);
    let h = 0;
    while (h < grid.length && grid[h].length && grid[h].every((c) => c?.th)) h++;
    if (h === 0) continue;
    const labels = Array.from({ length: Math.max(...grid.slice(0, h).map((r) => r.length)) }, (_, c) =>
      [...new Set(grid.slice(0, h).map((r) => r[c]?.text ?? "").filter(Boolean))].join(" "));
    if (!labels.some((l) => /this race/i.test(l))) continue;
    const col = (re, not) => labels.findIndex((l) => re.test(l) && !(not && not.test(l)));
    const chamber = col(/chamber/i);
    const district = col(/\bno\.?$|\bnumber\b|district no/i, /chamber/i);
    const incumbent = col(/representative|senator|member|delegate|incumbent/i, /party|first|chamber|no\.|result|candidate/i);
    const results = col(/result|status/i);
    const candidates = col(/candidate/i);
    if (chamber < 0 || district < 0 || results < 0) continue;
    const state = ABBR[sectionOf(table).toLowerCase()];
    if (!state) continue;
    for (const row of grid.slice(h)) {
      const office = officeOf(row[chamber]?.text);
      const dist = districtFor(state, row[chamber]?.text, row[district]?.text);
      if (!office || !dist) continue;
      const res = row[results]?.text ?? "";
      const when = raceDates(res);
      const winners = when.held ? winnersFromRow(row, { elected: -1, candidates, status: -1, incumbent, district }) : [];
      out.push({ state, office, district: dist, incumbent: (row[incumbent]?.text ?? "").replace(/[†‡*]/g, "").trim(), results: res, ...when, winners });
    }
  }
  return out;
}

/** The key a reading is filed under: one seat, one day. */
export const specialKey = (state, office, district, date) => `${state}|${office}|${String(district).toLowerCase()}|${date}`;

/**
 * The seat_elections rows a race stands for. A race decided in one round is a
 * 'special' row on its day; one that went to a runoff is a 'special' row for
 * the first round (closed: nobody won it) and a 'runoff' row for the second.
 * A race whose date is still TBD has no row yet: election_date is required,
 * and a guessed date is worse than none.
 * @returns {{kind:"special"|"runoff", election_date:string, closed:boolean}[]}
 */
export function raceRows(race) {
  if (!race.date) return [];
  if (!race.runoff) return [{ kind: "special", election_date: race.date, closed: false }];
  return [
    ...(race.firstRound ? [{ kind: "special", election_date: race.firstRound, closed: true }] : []),
    { kind: "runoff", election_date: race.date, closed: false },
  ];
}

/**
 * Readings for the results stage: one per race with a ticked winner, keyed by
 * the day that decided it, so a first round's row never takes a runoff's
 * winner.
 * @returns {Map<string, {incumbent:string, winners:string[]}[]>}
 */
export function specialReadings(races) {
  const out = new Map();
  for (const r of races) {
    if (!r.held || !r.date || !r.winners.length) continue;
    const k = specialKey(r.state, r.office, r.district, r.date);
    (out.get(k) ?? out.set(k, []).get(k)).push({ incumbent: r.incumbent, winners: r.winners });
  }
  return out;
}
