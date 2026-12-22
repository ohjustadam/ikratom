/**
 * election-results.mjs — read who won each seat from a Wikipedia election
 * article. The pure core of scripts/ingest-election-results.mjs (officials
 * turnover, part c); tested in tests/election-results.test.ts against the
 * shapes the 2024 pages use.
 *
 * Wikipedia marks a winner three ways, and a page may use any of them:
 *   1. an "Elected senator / Elected representative / Winner" column;
 *   2. a green tick ("Y", or ✓) before a name in the Candidates column
 *      — the U.S. House and Senate pages;
 *   3. a Status column saying "Incumbent reelected", plus vote shares
 *      ("▌ Name - 86.3%") when someone new won.
 * Before results are in, none of the three is present, so a pre-election
 * page yields no winners — "running for reelection" never reads as elected.
 *
 * A winner read here is ONE source. The ingester confirms it on a second day
 * before it changes a seat's status, and the swap (part d) needs a second,
 * independent roster source before anyone goes inactive.
 */
import { createRequire } from "node:module";
import { normalizeDistrict, sameSurname, samePerson, sameFullName, nearlySamePerson } from "./term-calendar.mjs";
import { STATE_NAMES } from "./us-states.mjs";

const require = createRequire(import.meta.url);
const clean = (s) => String(s ?? "").replace(/\[[^\]]*\]/g, "").replace(/\s+/g, " ").trim();
const ABBR_BY_NAME = Object.fromEntries(Object.entries(STATE_NAMES).map(([a, n]) => [n.toLowerCase(), a]));

/**
 * A table as a rectangular grid of cell texts, rowspan and colspan expanded, so
 * a district cell spanning two rows (a two-member district) labels both.
 * @returns {{text:string, th:boolean}[][]}
 */
export function tableGrid(table) {
  const grid = [];
  const carry = [];
  for (const tr of table.querySelectorAll("tr")) {
    const cells = [...tr.children].filter((c) => c.tagName === "TD" || c.tagName === "TH");
    const row = [];
    let col = 0, i = 0;
    while (i < cells.length || carry[col]?.rows > 0) {
      if (carry[col]?.rows > 0) { row[col] = carry[col].cell; carry[col].rows--; col++; continue; }
      const c = cells[i++];
      // The green tick's hidden "Y" sits against the name ("YDerek Ennis"), which hid
      // the winner of 38 West Virginia House seats until 2026-12-22.
      for (const h of c.querySelectorAll('span[style*="display:none"]')) if (h.textContent.trim() === "Y") h.textContent = " Y ";
      const cs = Math.min(Number(c.getAttribute("colspan")) || 1, 50);
      const rs = Math.min(Number(c.getAttribute("rowspan")) || 1, 500);
      const cell = { text: clean(c.textContent), th: c.tagName === "TH" };
      for (let k = 0; k < cs; k++, col++) { row[col] = cell; if (rs > 1) carry[col] = { cell, rows: rs - 1 }; }
    }
    grid.push(row);
  }
  return grid;
}

/** Column roles from the header rows (the leading all-<th> rows). */
export function columnRoles(grid) {
  let h = 0;
  while (h < grid.length && grid[h].length && grid[h].every((c) => c?.th)) h++;
  const width = Math.max(0, ...grid.map((r) => r.length));
  const labels = [];
  for (let c = 0; c < width; c++) {
    labels.push([...new Set(grid.slice(0, Math.max(h, 1)).map((r) => r[c]?.text ?? "").filter(Boolean))].join(" "));
  }
  const find = (re, not) => labels.findIndex((l) => re.test(l) && !(not && not.test(l)));
  return {
    headerRows: Math.max(h, 1),
    district: find(/district|\bdist\.|^no\.?$|location|^state$/i),
    // A second district column: Minnesota's "1 | A", New Hampshire's "Belknap | 1", Idaho's "2 | Seat A".
    districtSub: labels.findIndex((l, i) => i > 0 && l && (/^seat$/i.test(l) || (l === labels[i - 1] && /district/i.test(l)))),
    incumbent: find(/incumbent|member|senator|representative/i, /party|first|status|elected|history|candidate/i),
    elected: find(/elected\s*(senator|representative|member|delegate|assembly)|winner|^elected$/i, /first/i),
    status: find(/status|result|outcome/i, /last result/i),
    candidates: find(/candidate/i),
  };
}

// Two words, or initials and a surname ("C. D. Caldwell").
const NAME_OK = (s) => (/[a-z]{2,}.*\s+.*[a-z]{2,}/i.test(s) || /^(?:[A-Z]\.\s?){1,3}\s*[A-Z][a-z]{2,}/.test(s)) && !/^(none|vacant|tbd|tba|new (seat|district))\b/i.test(s);
const tidy = (s) => clean(s).replace(/[†‡*]/g, "").replace(/^(?:Sen|Rep|Del|Hon)\.\s+/, "").replace(/^Y\s+(?=[A-Z])/, "")
  .replace(/\s*\((?:incumbent|retiring|[A-Z][a-z]+(?:\s[A-Z][a-z]+)?)\)\s*$/gi, "")
  .replace(/(?:\s+|(?<=[a-z]))(Redistricted|Retiring|Elected|Eliminated)\b.*$/, "").trim();
const surname = (s) => tidy(s).normalize("NFD").replace(/[̀-ͯ]/g, "").split(/[\s-]+/).filter((t) => t.length > 1).pop() ?? "";

/**
 * The winner(s) a row names, or [] when it names none yet.
 * @param {{text:string}[]} row
 * @param {ReturnType<typeof columnRoles>} cols
 */
export function winnersFromRow(row, cols) {
  const at = (i) => (i >= 0 ? row[i]?.text ?? "" : "");
  const elected = tidy(at(cols.elected));
  if (cols.elected >= 0 && NAME_OK(elected) && elected !== tidy(at(cols.district))) return [elected];

  const cand = cols.candidates >= 0 ? at(cols.candidates) : row.map((c) => c?.text ?? "").join(" ▌ ");
  const ticked = [...cand.matchAll(/(?:✓|(?:^|[\s▌])Y)\s+([^()▌%✓]+?)\s*\(/g)].map((m) => tidy(m[1])).filter(NAME_OK);
  if (ticked.length) return [...new Set(ticked)];

  const status = at(cols.status);
  // "Incumbent reelected", or a bare "Reelected" (the 2026 Pennsylvania House page).
  if (/\bincumbent\s+re-?elected\b|^\s*re-?elected\b/i.test(status)) {
    const inc = tidy(at(cols.incumbent));
    // A stale status beside a candidate list that eliminates the incumbent
    // (2026 OK Senate D20, seen 2026-10-23) is a contradiction: no winner.
    const last = surname(inc);
    if (last && new RegExp(`${last}[^▌]*\\b(eliminated|lost|withdrew|disqualified)`, "i").test(cand)) return [];
    return NAME_OK(inc) ? [inc] : [];
  }
  if (/\b(new member elected|elected|gain|hold)\b/i.test(status) && !/running|retiring|seeking/i.test(status)) {
    const shares = [...cand.matchAll(/▌?\s*([^▌]+?)\s+-\s+([\d.]+)%/g)].map((m) => ({ name: tidy(m[1]), pct: Number(m[2]) }));
    const top = shares.filter((s) => NAME_OK(s.name)).sort((a, b) => b.pct - a.pct)[0];
    if (top) return [top.name];
  }
  return [];
}

const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
const SUFFIX = ["st", "nd", "rd", "th", "th", "th", "th", "th", "th", "th"];

/** A named district in one spelling: our "Third Suffolk" and the page's "3rd Suffolk". */
export function districtKey(text) {
  return String(text ?? "").toLowerCase().replace(/\b[a-z]+\b/g, (w) => {
    const i = ORDINALS.indexOf(w);
    return i < 0 ? w : `${i + 1}${SUFFIX[i]}`;
  });
}

/**
 * District key for a row: "17", "A" for a state chamber; "OK-5" / "AK-0"
 * (at-large) for the U.S. House national page; "OH" for the Senate page.
 */
export function rowKey(text, mode) {
  const t = clean(text);
  if (mode === "district" && /^\d{1,3}[A-Z]$/.test(t)) return t.toLowerCase(); // Minnesota's "1A"
  // Named districts ("Hillsborough 40", "Second Essex", Massachusetts' "10th Bristol") are matched as text, lowercased.
  if (mode === "district") return normalizeDistrict(t) ?? (/^(?:\d{1,2}(?:st|nd|rd|th) )?[A-Za-z][A-Za-z ,.'&-]{2,58}\d{0,3}$/.test(t) && !/^(total|district)/i.test(t) ? districtKey(t) : null);
  const m = /^([A-Za-z .]+?)\s+(at-large|\d{1,2})\b/i.exec(t.replace(/ /g, " "));
  if (mode === "state-district") {
    if (!m) return null;
    const abbr = ABBR_BY_NAME[m[1].toLowerCase()];
    return abbr ? `${abbr}-${/at-large/i.test(m[2]) ? "0" : String(Number(m[2]))}` : null;
  }
  const abbr = ABBR_BY_NAME[t.replace(/\s*\(.*$/, "").toLowerCase()];
  return abbr ?? null;
}

/**
 * Every result row on the page, keyed. A key may map to several rows (a
 * two-member district, or a state with a regular and a special Senate race).
 * @param {string} html  the parsed article HTML (action=parse&prop=text)
 * @param {"district"|"state-district"|"state"} mode
 * @returns {Map<string, {incumbent:string, winners:string[]}[]>}
 */
export function parseWikiResults(html, mode = "district") {
  const { parseHTML } = require("linkedom");
  // A <br> joins its neighbours in textContent: "Elected<br>representative"
  // would read "Electedrepresentative" and the column would go unrecognised
  // (the Alaska, Hawaii and Florida Senate 2026 pages).
  const { document } = parseHTML(`<html><body>${String(html).replace(/<br\s*\/?>/gi, " ")}</body></html>`);
  const out = new Map();
  for (const table of document.querySelectorAll("table.wikitable")) {
    const grid = tableGrid(table);
    const cols = columnRoles(grid);
    if (cols.district < 0 || (cols.elected < 0 && cols.candidates < 0 && cols.status < 0)) continue;
    // One candidate per row with a "%" cell (Pennsylvania House 2026): when the
    // status says the seat changed or was left open, the top share won.
    const pct = (grid[cols.headerRows - 1] ?? []).findIndex((c) => /^(%|percent(age)?)$/i.test(clean(c?.text)));
    const top = new Map();
    for (const row of grid.slice(cols.headerRows)) {
      if (pct < 0 || cols.candidates < 0 || cols.status < 0) break;
      const status = clean(row[cols.status]?.text);
      if (!/\b(defeated|lost|retired|elected|hold|gain|open)\b/i.test(status) || /re-?elected|running|seeking/i.test(status)) continue;
      const key = rowKey(clean(row[cols.district]?.text), mode);
      const name = tidy(row[cols.candidates]?.text ?? ""), share = Number(clean(row[pct]?.text).replace(/%$/, ""));
      if (!key || !NAME_OK(name) || !Number.isFinite(share) || share <= 0) continue;
      const best = top.get(key);
      if (!best || share > best.share) top.set(key, { share, name, incumbent: tidy(row[cols.incumbent]?.text ?? ""), second: best?.share ?? 0 });
      else if (share > best.second) best.second = share;
    }
    for (const [key, b] of top) {
      if (b.share === b.second) continue; // a tie is not a result
      const list = out.get(key) ?? [];
      list.push({ incumbent: b.incumbent, winners: [b.name] });
      out.set(key, list);
    }
    for (const row of grid.slice(cols.headerRows)) {
      const main = clean(row[cols.district]?.text);
      const sub = cols.districtSub >= 0 ? clean(row[cols.districtSub]?.text).replace(/^Seat\s+/i, "") : "";
      const key = rowKey(/^[A-Z]$/.test(sub) ? `${main}${sub}` : /^\d{1,3}$/.test(sub) && sub !== main ? `${main} ${sub}` : main, mode);
      if (!key) continue;
      const entry = { incumbent: tidy(row[cols.incumbent]?.text ?? ""), winners: winnersFromRow(row, cols) };
      const list = out.get(key) ?? [];
      if (!list.some((e) => e.incumbent === entry.incumbent && e.winners.join() === entry.winners.join())) list.push(entry);
      out.set(key, list);
    }
  }
  if (mode === "district") {
    for (const [key, rows] of electionBoxes(document)) {
      if (!(out.get(key) ?? []).some((r) => r.winners.length)) out.set(key, rows);
    }
  }
  return out;
}

/**
 * Pages with no district table (Indiana, Illinois, Vermont's named districts)
 * give each district its own heading and a vote box. The winner is the bold
 * row, and a "hold" or "gain" line says the race is closed: a box without one
 * is still being filled in. Primary and special-election boxes are skipped, so
 * neither reads as this election's result.
 * @returns {Map<string, {incumbent:string, incumbents:string[], winners:string[], box:true}[]>}
 */
const SUBSECTION = /^(general|results?|candidates?|declared|withdr|disqualified|publicly|declined|potential|primary|republican|democratic|libertarian|green|independent|polling|endorsements?|fundraising|debates?|predictions?|campaign|background|overview|summary|notes?|references)\b/i;

const NOT_A_DISTRICT = /primary|runoff|withdr|eliminat|endors|nominat|convention|independents|declined|party/i;

/** A vote box's "Total votes" row holds a number: the count is in. */
function countedTotal(table) {
  return [...table.querySelectorAll("tr")].some((tr) => {
    const cells = [...tr.children].map((c) => clean(c.textContent));
    return /^total/i.test(cells[0] ?? "") && cells.slice(1).some((c) => /^\d{1,3}(,\d{3})*$|^\d+$/.test(c) && Number(c.replace(/,/g, "")) > 0);
  });
}

function electionBoxes(document) {
  const out = new Map();
  // top: the heading level districts sit at. Anything deeper ("Withdrawn",
  // "Eliminated in primary") belongs to the district above it.
  let district = null, section = "", special = false, top = 9;
  for (const el of document.querySelectorAll("h2, h3, h4, h5, table")) {
    if (el.tagName !== "TABLE") {
      const text = clean(el.textContent);
      const level = Number(el.tagName[1]);
      const m = /^(?:District\s+(\d{1,3}[A-Z]?)|(\d{1,3})(?:st|nd|rd|th)\s+district)\b/i.exec(text);
      if (el.tagName === "H2") { special = /special/i.test(text); top = 9; }
      if (m) { district = (m[1] ?? m[2]).replace(/^0+/, "").toLowerCase(); section = ""; top = level; }
      else if (/special/i.test(text)) { district = null; section = ""; }
      // A named district at the top level (Vermont Senate 2026: "Addison"). An
      // H2 that is not a district ("Retirements") keys boxes no seat matches.
      else if (el.tagName === "H2") {
        district = SUBSECTION.test(text) || NOT_A_DISTRICT.test(text) ? null : rowKey(text, "district");
        section = "";
        if (district) top = 2;
      }
      else if (level > top || SUBSECTION.test(text) || NOT_A_DISTRICT.test(text)) section = text;
      else { district = rowKey(text, "district"); section = ""; top = level; } // a named district: "Addison", "1st Essex"
      continue;
    }
    if (!district || special) continue;
    const all = clean(el.textContent);
    const head = [...el.querySelectorAll("tr")].map((tr) => [...tr.children]).find((c) => c.some((x) => /^candidate$/i.test(clean(x.textContent))));
    if (!head) continue;
    const label = `${clean(el.querySelector("caption")?.textContent)} ${section}`;
    if (/primary|runoff/i.test(label)) continue;
    // Closed: a "hold"/"gain" line, or, on pages that never add one (South
    // Dakota, the Rhode Island Senate, 2026), a general-election box whose
    // Total row carries a count.
    if (!/\b(hold|gain)\b/i.test(all) && !(/\bgeneral\b/i.test(label) && countedTotal(el))) continue;
    const fromEnd = head.length - head.findIndex((x) => /^candidate$/i.test(clean(x.textContent))); // columns after it vary (Votes, %, ±%)
    const winners = [], incumbents = [];
    for (const tr of el.querySelectorAll("tr")) {
      const cells = [...tr.children];
      if (cells.length < 4) continue;
      const cell = cells[cells.length - fromEnd];
      const name = tidy(cell.textContent);
      if (!NAME_OK(name) || /^(total|candidate)/i.test(name)) continue;
      if (/\(incumbent\)/i.test(cell.textContent)) incumbents.push(name);
      if (cell.querySelector("b")) winners.push(name);
    }
    if (winners.length) out.set(district, [{ incumbent: incumbents[0] ?? "", incumbents, winners, box: true }]);
  }
  return out;
}

/**
 * Two readings name the same winners: one person, or a two-member district's
 * pair in either order ("Steve Sauter, Greg Vetter" on Wikipedia is North
 * Dakota's "Greg Vetter, Steve Sauter").
 */
export function sameWinners(a, b) {
  // A list is two or more full names; "John Smith, Jr." is one person.
  const list = (s) => { const p = String(s ?? "").split(/,\s*/); return p.length > 1 && p.every((n) => /\S+\s+\S+/.test(n)) ? p : null; };
  const x = list(a), y = list(b);
  if (!x || !y) return !x && !y && samePerson(a ?? "", b ?? "");
  return x.length === y.length && x.every((n) => y.some((m) => samePerson(n, m))) && y.every((m) => x.some((n) => samePerson(n, m)));
}

/**
 * What a seat's rows say, before any reading is stored. "ambiguous" sends the
 * seat to a person: a departure is never announced on a doubtful match.
 * @param {{seat?:string, incumbent_name:string}} seat
 * @param {{incumbent:string, incumbents?:string[], winners:string[], box?:boolean}[]} rows
 * @param {string[]} [elsewhere]  winners of the chamber's other districts in this state
 * @returns {{decision:"incumbent_reelected"|"successor_elected"|"ambiguous"|null, winner?:string, reason?:string}}
 */
export function decideSeat(seat, rows, elsewhere = []) {
  const out = readRows(seat, rows);
  // Redistricting moved them: Ami Bera won the 3rd after holding the 6th, so a
  // new name in the 6th does not mean he is leaving Congress.
  if (out.decision !== "incumbent_reelected" && elsewhere.some((w) => sameFullName(w, seat.incumbent_name))) {
    return { decision: "incumbent_reelected", winner: seat.incumbent_name };
  }
  return out;
}

function readRows(seat, rows) {
  const ours = seat.incumbent_name;
  const reelected = (winner) => ({ decision: "incumbent_reelected", winner });
  const successor = (winner) => ({ decision: "successor_elected", winner });
  const shared = (winner) => ({ decision: "ambiguous", winner, reason: `winner ${winner} shares the incumbent's surname (${ours}); confirm who won` });

  if (seat.seat) {
    // Multi-member district: decided only when every row in it names a winner.
    if (!rows.length || !rows.every((r) => r.winners.length)) return { decision: null };
    const all = [...new Set(rows.flatMap((r) => r.winners))];
    const listed = rows.flatMap((r) => r.incumbents ?? [r.incumbent]).filter(Boolean);
    const pageName = listed.find((n) => sameSurname(n, ours));
    if (all.some((w) => samePerson(w, ours))) return reelected(ours);
    if (pageName && all.some((w) => samePerson(w, pageName))) return reelected(pageName);
    if (all.some((w) => nearlySamePerson(w, ours))) return shared(all[0]);
    return successor(all.filter((w) => !listed.some((n) => sameSurname(w, n))).join(", ") || all.join(", "));
  }

  const mine = rows.some((r) => r.box) ? rows : rows.filter((r) => sameSurname(r.incumbent, ours));
  // A page can list a district twice: a results table and a candidate table.
  const named = mine.flatMap((r) => r.winners);
  const w = named.filter((n, i) => !named.slice(0, i).some((p) => samePerson(p, n)));
  if (w.length === 1) {
    const [x] = w;
    const pageName = mine.find((r) => sameSurname(r.incumbent, ours))?.incumbent;
    if (samePerson(x, ours)) return reelected(ours);
    // The page's own incumbent won, and our roster knows them by another name
    // (Rick Crawford is our Eric Crawford): that is a re-election.
    if (pageName && samePerson(x, pageName)) return reelected(x);
    if (sameSurname(x, ours) || nearlySamePerson(x, ours)) return shared(x);
    return successor(x);
  }
  // The only row for this district names someone else as incumbent: a recent
  // appointment, or a stale roster. Our incumbent winning settles it; anything
  // else needs a person, because it may mean our roster is out of date.
  if (!mine.length && rows.length === 1 && rows[0].winners.length === 1) {
    const [x] = rows[0].winners;
    if (samePerson(x, ours)) return reelected(ours);
    return { decision: "ambiguous", winner: x, reason: `the page lists ${rows[0].incumbent} as incumbent and ${x} as the winner; our roster has ${ours}` };
  }
  return { decision: null };
}

/**
 * Each race's result, from running vote totals. Read only once every precinct
 * has reported, and a margin under half a point between the last seat won and
 * the next name is left alone, because that is recount territory.
 *
 * A race fills `seats` seats (North Dakota's House districts elect two). The
 * write-in line, where a file has one, is not a candidate but is still someone
 * to beat. With no one to beat, a one-name race names nobody and the seat stays
 * with Wikipedia, unless the file is the certified canvass: then an unopposed
 * candidate was elected. Where the state marks its own winners, they must be
 * the ones the counts give.
 * @param {Map<string, {done:boolean, seats?:number, votes:Map<string, number>, writeIn?:number, certified?:boolean, called?:string[]}>} races
 */
function finishedRaces(races) {
  const out = new Map();
  for (const [key, race] of races) {
    const n = race.seats ?? 1, writeIn = race.writeIn ?? 0;
    const ranked = [...race.votes].sort((a, b) => b[1] - a[1]);
    const total = ranked.reduce((s, [, v]) => s + v, writeIn);
    const last = ranked[n - 1]?.[1] ?? 0, next = Math.max(ranked[n]?.[1] ?? 0, writeIn);
    const contested = ranked.length > n || writeIn > 0 || race.certified;
    const clear = ranked.length >= n && contested && last > 0 && (last - next) / total >= 0.005;
    let winners = race.done && clear ? ranked.slice(0, n).map(([name]) => name) : [];
    if (winners.length && race.called?.length && (race.called.length !== n || winners.some((w) => !race.called.includes(w)))) winners = [];
    out.set(key, [{ incumbent: "", winners, box: true }]);
  }
  return out;
}

const addVotes = (races, key, name, votes, done) => {
  const race = races.get(key) ?? { done: true, votes: new Map() };
  if (!done) race.done = false;
  race.votes.set(name, (race.votes.get(name) ?? 0) + votes);
  races.set(key, race);
};

const FL_RACE = { STR: "state_house", STS: "state_senate", USR: "us_house", USS: "us_senate" };

/**
 * Florida's own election-night file, one row per candidate per county.
 * @param {string} text  the tab-separated results file
 * @returns {Map<string, {incumbent:string, winners:string[], box:true}[]>}  keyed "state_house-62", "us_senate-"
 */
export function parseFloridaResults(text) {
  const lines = String(text).trim().split(/\r?\n/);
  const head = lines[0].split("\t");
  const col = (name) => head.indexOf(name);
  const races = new Map();
  for (const line of lines.slice(1)) {
    const c = line.split("\t");
    const office = FL_RACE[c[col("RaceCode")]];
    if (!office) continue;
    const district = /District\s+(\d+)/.exec(c[col("RaceName")])?.[1] ?? "";
    addVotes(races, `${office}-${district}`, clean(`${c[col("CanNameFirst")]} ${c[col("CanNameLast")]}`), Number(c[col("CanVotes")]),
      Number(c[col("PrecinctsReporting")]) >= Number(c[col("Precincts")]));
  }
  return finishedRaces(races);
}

/**
 * Minnesota's published media files, one row per candidate statewide:
 * MN;;;0188;State Representative District 1A;1A;0301;John Burkel;;;R;174;174;13223;71.72;18437
 * @param {string} text  the semicolon-separated files, joined
 * @returns {Map<string, {incumbent:string, winners:string[], box:true}[]>}  keyed "state_house-1a"
 */
export function parseMinnesotaResults(text) {
  const races = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const c = line.split(";");
    const office = /^State Senator\b/.test(c[4] ?? "") ? "state_senate" : /^State Representative\b/.test(c[4] ?? "") ? "state_house" : null;
    if (!office || !c[7] || /^write-?in/i.test(c[7])) continue;
    addVotes(races, `${office}-${c[5].trim().toLowerCase()}`, clean(c[7]), Number(c[13]), Number(c[11]) >= Number(c[12]));
  }
  return finishedRaces(races);
}

/** A legislative contest's key: "state_house-10a"; "-special" for a race to fill an unexpired term. */
const chamberKey = (senate, district, special) => `${senate ? "state_senate" : "state_house"}-${district}${special ? "-special" : ""}`;
const isWriteInLine = (name) => /^write-?ins?$/i.test(name);

/**
 * Idaho's results API (results.voteidaho.gov): the election, which says whether
 * these are the official results, then its ballot items. House seats are
 * "State Representative District 10 Seat A", keyed "state_house-10a".
 * @param {string[]} files  [election JSON, ballot-items JSON]
 * @returns {Map<string, {incumbent:string, winners:string[], box:true}[]>}
 */
export function parseIdahoResults([electionText, itemsText]) {
  const certified = JSON.parse(electionText)?.isOfficialResults === true;
  const en = (texts) => clean((texts ?? []).find((t) => t.languageId === "en")?.text);
  const races = new Map();
  for (const item of JSON.parse(itemsText)?.data ?? []) {
    const m = /^State (Senator|Representative) District (\d{1,2})(?: Seat ([AB]))?$/i.exec(en(item.name));
    if (!m || /senator/i.test(m[1]) === Boolean(m[3])) continue;
    const votes = new Map(), called = [];
    let writeIn = 0;
    for (const o of item.summaryResults?.ballotOptions ?? []) {
      const name = en(o.name), count = Number(o.voteCount) || 0;
      if ((o.isWriteIn && !o.isQualifiedWriteIn) || isWriteInLine(name)) { writeIn += count; continue; }
      votes.set(name, (votes.get(name) ?? 0) + count);
      if (o.isWinner) called.push(name);
    }
    const { reportingUnits, totalUnits } = item.reportingStatus ?? {};
    races.set(chamberKey(/senator/i.test(m[1]), `${Number(m[2])}${(m[3] ?? "").toLowerCase()}`), {
      done: totalUnits > 0 && reportingUnits >= totalUnits, seats: Number(/\d+/.exec(en(item.voteFor))?.[0]) || 1,
      votes, writeIn, certified, called,
    });
  }
  return finishedRaces(races);
}

/** "JOHN K JORDAN" as "John K Jordan": the Clarity files print names in capitals. */
const nameCase = (s) => (/[a-z]/.test(s) ? clean(s) : clean(s).toLowerCase()
  .replace(/(^|[\s'-])([a-z])/g, (_, p, c) => p + c.toUpperCase()).replace(/\bMc([a-z])/g, (_, c) => `Mc${c.toUpperCase()}`));

/**
 * A Clarity results summary (West Virginia's results.enr.clarityelections.com):
 * the sum.json that sits beside summary.json, one entry per contest, names in
 * CH, votes in V, and units (counties) reporting, PR of TP. Clarity's other
 * summary, summary.json, showed some finished counties as still out on
 * 2026-11-28, while sum.json and the published CSV agreed.
 * @param {string} text  sum.json
 * @returns {Map<string, {incumbent:string, winners:string[], box:true}[]>}  keyed "state_house-42", "state_senate-3-special"
 */
export function parseClarityResults(text) {
  const j = JSON.parse(text);
  const races = new Map();
  for (const c of (Array.isArray(j) ? j : j?.Contests) ?? []) {
    const m = /^(STATE SENATOR|HOUSE OF DELEGATES), (\d{1,3})(?:st|nd|rd|th) (?:Senatorial )?District( - UNEXPIRED TERM)?$/i.exec(clean(c.C));
    if (!m) continue;
    const votes = new Map();
    let writeIn = 0;
    (c.CH ?? []).forEach((name, i) => {
      const count = Number(c.V?.[i]) || 0;
      if (isWriteInLine(clean(name))) writeIn += count;
      else votes.set(nameCase(name), count);
    });
    races.set(chamberKey(/senator/i.test(m[1]), Number(m[2]), Boolean(m[3])), {
      done: c.TP > 0 && c.PR >= c.TP, seats: Number(c.VF) || 1, votes, writeIn,
    });
  }
  return finishedRaces(races);
}

/**
 * North Dakota's results API (resultsnd.sos.nd.gov): the contest list names the
 * candidates and how many each district elects (two, for the House), and the
 * legislative results carry the counts, the state's own winner marks and
 * whether the results are official. "write-in" is the lumped write-in line.
 * @param {string[]} files  [contest list JSON, legislative results JSON]
 * @returns {Map<string, {incumbent:string, winners:string[], box:true}[]>}  keyed "state_house-1", "state_house-20-special"
 */
export function parseNorthDakotaResults([listText, resultsText]) {
  const list = JSON.parse(listText)?.response?.contests ?? {};
  const results = JSON.parse(resultsText);
  const races = new Map();
  for (const c of Object.values(results?.response?.contests ?? {})) {
    const meta = list[c.contestID];
    const m = /^State (Senator|Representative)( Unexpired\b.*)? District 0*(\d{1,2})$/i.exec(clean(meta?.contestName));
    if (!m) continue;
    const votes = new Map(), called = [];
    let writeIn = 0;
    for (const choice of c.choices ?? []) {
      const name = clean(meta.choices?.[choice.choiceID]?.name), count = Number(choice.totalVotes) || 0;
      if (!name || isWriteInLine(name)) { writeIn += count; continue; }
      votes.set(name, (votes.get(name) ?? 0) + count);
      if (choice.isWinner) called.push(name);
    }
    races.set(chamberKey(/senator/i.test(m[1]), m[3], Boolean(m[2])), {
      done: c.totalPrecincts > 0 && c.precinctsReporting >= c.totalPrecincts && !c.precinctsPartiallyReporting && !c.hasRecount,
      seats: Number(meta.voteFor) || 1, votes, writeIn, certified: results.isOfficial === true, called,
    });
  }
  return finishedRaces(races);
}

/**
 * The result in a single-race article's infobox ("2026 Oklahoma gubernatorial
 * election"): "<Office> before election" names the incumbent and "Elected
 * <Office>" the winner. Before results are in, the box says "Incumbent
 * <Office>" and has no "Elected" line, so it yields no winner. The national
 * statewide-office pages carry only a surname and a share ("Stitt 55.4% R"),
 * which is why statewide seats read this instead.
 * @param {string} html  the parsed article HTML (action=parse&prop=text)
 * @returns {{incumbent:string, winners:string[]} | null}
 */
export function parseInfoboxResult(html) {
  const { parseHTML } = require("linkedom");
  const { document } = parseHTML(`<html><body>${String(html).replace(/<br\s*\/?>/gi, " ")}</body></html>`);
  const box = document.querySelector("table.infobox");
  if (!box) return null;
  // The first link after the bold label, before the next label: the name is
  // linked, the party after it is a single word and fails NAME_OK.
  const nameAfter = (label) => {
    const b = [...box.querySelectorAll("b")].find((x) => label.test(clean(x.textContent)));
    let a = null;
    for (let el = b?.nextElementSibling; el && !a; el = el.nextElementSibling) {
      if (el.tagName === "B") break;
      a = el.tagName === "A" ? el : el.querySelector("a");
    }
    const name = tidy(a?.textContent ?? "");
    return NAME_OK(name) ? name : "";
  };
  const incumbent = nameAfter(/\bbefore election$/i) || nameAfter(/^incumbent\b/i);
  const winner = nameAfter(/^elected\b/i);
  return incumbent ? { incumbent, winners: winner ? [winner] : [] } : null;
}
