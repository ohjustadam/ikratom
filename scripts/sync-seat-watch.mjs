/**
 * sync-seat-watch.mjs — which seats are on an upcoming ballot, and when each
 * one changes hands. The officials-turnover engine, parts (a) and (b)
 * (private/plans/OFFICIALS_TURNOVER_ELECTIONS_GROUPS.md §1). Runs all year.
 *
 * Writes two tables (migration 0277; kinds widened in 0342):
 *   term_calendar  — per state chamber and cycle: seats up, the handover day
 *                    (a rule proven against observed cycles of
 *                    openstates/people start dates, scripts/lib/term-calendar.mjs),
 *                    and whether the seat list is verified. Plus Congress.
 *   seat_elections — one row per seat on a ballot (status on_ballot), the flag
 *                    behind the "on the ballot" profile banner.
 * and fills legislators.term_end_date for state legislators whose seats are
 * up, from the SEAT's handover day — never from start date + term length,
 * which is wrong for every appointee.
 *
 * WHICH CYCLES. Every cycle whose November election is still ahead: this
 * year's and next year's (upcomingCycles). On 2026-11-28 that is 2027.
 *
 * EVEN CYCLES (as built for 2026):
 *   - NCSL's per-chamber table says every seat (or none) is up: the count decides.
 *   - Staggered chambers: the district list on the chamber's Wikipedia election
 *     article, accepted only when its seat count equals NCSL's.
 *   - Congress: the term end congress-legislators publishes.
 *   - Statewide executives: a sourced term_end_date in the window.
 *   A cycle whose NCSL table is not published yet is skipped, not failed.
 *
 * ODD CYCLES (Virginia, New Jersey, Louisiana, Mississippi; 2027 first).
 * NCSL publishes no odd-year table, so the previous even year's table gives
 * the official seat counts and names the odd-year states (every chamber
 * there has zero seats up in the even year). A chamber is on the ballot only
 * when its own Wikipedia election article says "All N seats" with NCSL's N,
 * and its district table, if it has one, lists the same number. The day: the
 * federal election day when the article names it; Louisiana votes on other
 * days (an October primary, a November runoff), which its Board of Ethics'
 * official schedule and the article must both name.
 *
 * SPECIAL ELECTIONS AND RUNOFFS (every run): Wikipedia's "<year> United States
 * state legislative elections" lists each state's specials with the day the
 * seat is filled (scripts/lib/special-elections.mjs). A race with a date gets a
 * 'special' row; one that went to a runoff gets a closed first-round row and a
 * 'runoff' row. TBD dates are reported and get a row once the page names the
 * day. The incumbent is matched by name (samePerson) in that district; a list
 * that names someone other than our sitting member files needs_review.
 *
 * Never touches a row past on_ballot/needs_review: once results are in
 * (ingest-election-results.mjs) the ledger belongs to that stage and the swap.
 *
 * Self-gates to every 3 days; --force overrides. --cycle 2027 runs one cycle.
 * Telemetry: scraper_runs source "seat_watch".
 *
 *   node --env-file=.env.local scripts/sync-seat-watch.mjs --dry-run --force
 *   node --env-file=.env.local scripts/sync-seat-watch.mjs --force --state LA
 */
import { createClient } from "@supabase/supabase-js";
import yaml from "js-yaml";
import { PEOPLE_TARBALL, collectFromTarball, toIsoDay } from "./lib/openstates-people.mjs";
import { STATE_NAMES } from "./lib/us-states.mjs";
import { fetchPdfText } from "./lib/page-text.mjs";
import {
  electionDay, deriveStateTermStarts, parseNcslRaces, ncslRacesUrl, upcomingCycles, oddYearStates,
  parseWikiSeatTables, parseAllSeats, longDates, wikiTitles, rowNamesOfficial, oddCycleSeats, chamberElectionDate,
  octoberSaturdays, parseEthicsSchedule, LA_ETHICS_SCHEDULE, normalizeDistrict, samePerson,
} from "./lib/term-calendar.mjs";
import { parseSpecialElections, raceRows, specialsPageTitle } from "./lib/special-elections.mjs";

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const FORCE = args.includes("--force");
const ONLY = args.includes("--state") ? args[args.indexOf("--state") + 1]?.toUpperCase() : null;
const t0 = Date.now();
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const CYCLES = args.includes("--cycle") ? [Number(args[args.indexOf("--cycle") + 1])] : upcomingCycles(today);
const UA = "iKratomBot/1.0 (https://www.ikratom.org; contact@ikratom.org)";
const GATE_DAYS = 3;
const MAX_NAME_MISMATCH = 0.2; // above this share, the page or table is wrong, not the incumbents
const SPECIALS_LOOKBACK_DAYS = 45; // a special held this recently may still be waiting for its result
const MAX_SPECIAL_WRITES = 200;    // a few dozen is a busy month; more means a bad read
const LIST_MARK = "- Special elections list:";
const OPEN = new Set(["on_ballot", "needs_review"]);
const CHAMBERS = [["upper", "state_senate"], ["lower", "state_house"]];

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

async function telemetry(status, notes, rows = 0) {
  if (DRY) return;
  try {
    await sb.from("scraper_runs").insert({
      source: "seat_watch", started_at: new Date(t0).toISOString(), finished_at: new Date().toISOString(),
      status, rows_updated: rows, notes: String(notes).slice(0, 500),
    });
  } catch { /* best-effort */ }
}

async function fail(msg) { console.error(msg); await telemetry("error", msg); process.exit(1); }

if (!FORCE) {
  const { data: last } = await sb.from("scraper_runs").select("finished_at").eq("source", "seat_watch")
    .in("status", ["success", "empty"]).order("finished_at", { ascending: false }).limit(1);
  const ageDays = last?.[0] ? (Date.now() - Date.parse(last[0].finished_at)) / 86_400_000 : Infinity;
  if (ageDays < GATE_DAYS) { console.log(`seat watch ran ${ageDays.toFixed(1)}d ago; next run after ${GATE_DAYS}d (--force to run now)`); process.exit(0); }
}

// ── Shared sources ─────────────────────────────────────────────────────────
console.log(`seat watch ${today}: cycles ${CYCLES.join(", ") || "none"} + special elections${DRY ? " — DRY RUN" : ""}`);
const wikiCache = new Map();
async function wikiParse(title) {
  if (wikiCache.has(title)) return wikiCache.get(title);
  const url = `https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(title)}&prop=text&format=json&formatversion=2&redirects=1`;
  let out = null;
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30_000) });
    const j = await r.json();
    if (!j.error && j.parse?.text) out = { html: j.parse.text, title: j.parse.title, url: `https://en.wikipedia.org/wiki/${encodeURIComponent(j.parse.title.replace(/ /g, "_"))}` };
  } catch { /* missing or unreachable: null */ }
  await new Promise((res) => setTimeout(res, 300));
  wikiCache.set(title, out);
  return out;
}
async function ncslTable(cycle) {
  const res = await fetch(ncslRacesUrl(cycle), { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(60_000) }).catch((e) => ({ ok: false, status: e.message }));
  // An unpublished year redirects to NCSL's 404 page.
  if (!res.ok || /404-error-page/.test(res.url ?? "")) return null;
  const table = parseNcslRaces(await res.text());
  return table.size >= 45 ? table : null;
}

console.log("downloading openstates/people…");
const PATH_RE = /(?:^|\/)data\/(?!us\/)([a-z]{2})\/(?:legislature|retired)\/[^/]+\.ya?ml$/i;
let files;
try { files = await collectFromTarball(PEOPLE_TARBALL, PATH_RE); } catch (e) { await fail(`openstates tarball: ${e.message}`); }
const starts = {}; // state -> { upper|lower|legislature -> [iso] }
for (const [p, txt] of files) {
  const st = p.match(PATH_RE)[1].toUpperCase();
  let doc; try { doc = yaml.load(txt); } catch { continue; }
  for (const r of doc?.roles ?? []) {
    if (!["upper", "lower", "legislature"].includes(r?.type)) continue;
    ((starts[st] ??= {})[r.type] ??= []).push(toIsoDay(r.start_date));
  }
}

const { data: stateRows } = await sb.from("states").select("abbr");
const tracked = [...new Set((stateRows ?? []).map((s) => s.abbr))].filter((s) => STATE_NAMES[s] && (!ONLY || s === ONLY)).sort();

async function readAll(build, { optional = false } = {}) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().order("id").range(from, from + 999);
    if (error && optional) { console.log(`  (read skipped: ${error.message})`); return out; }
    if (error) await fail(`read: ${error.message}`);
    out.push(...data);
    if (data.length < 1000) return out;
  }
}
const officials = await readAll(() => {
  let q = sb.from("legislators").select("id, state, level, role, district, full_name, term_end_date")
    .eq("active", true).in("level", ["state", "federal"]);
  return ONLY ? q.eq("state", ONLY) : q;
});

// Louisiana's election days, from the Board of Ethics' schedule for each one.
const laDays = new Map();
async function laSchedule(cycle) {
  if (laDays.has(cycle)) return laDays.get(cycle);
  let found = null;
  for (const day of octoberSaturdays(cycle)) {
    const text = await fetchPdfText(LA_ETHICS_SCHEDULE(day), { maxChars: 4000 });
    const s = text ? parseEthicsSchedule(text) : null;
    if (s?.primary === day) { found = { ...s, url: LA_ETHICS_SCHEDULE(day) }; break; }
  }
  laDays.set(cycle, found);
  return found;
}
const OFFICIAL_SCHEDULE = { LA: laSchedule };

// ── One cycle ──────────────────────────────────────────────────────────────
const calendar = [];
const cycleSeats = []; // { state, office, district, seat, kind, incumbent, handover, election, status, review_reason, sources_md }
const report = { all: 0, none: 0, listed: 0, unverified: [], noDate: [], skipped: [] };
const protectedChambers = new Set(); // "<date>|<state>|<office>": unread or past this run, so their rows are kept
const cycleDates = new Set();

async function watchCycle(cycle) {
  const ELECTION = electionDay(cycle);
  if (today > ELECTION) { report.skipped.push(`${cycle}: election ${ELECTION} has passed`); return; }
  const odd = cycle % 2 === 1;
  const ncsl = await ncslTable(odd ? cycle - 1 : cycle);
  if (!ncsl) { report.skipped.push(`${cycle}: NCSL ${odd ? cycle - 1 : cycle} table not published yet`); return; }
  const OBS_CYCLES = [cycle - 10, cycle - 8, cycle - 6, cycle - 4, cycle - 2];
  const states = odd ? new Set(oddYearStates(ncsl)) : null;
  cycleDates.add(ELECTION);

  for (const st of tracked) {
    const name = STATE_NAMES[st];
    const row = ncsl.get(name);
    if (!row || (odd && !states.has(name))) continue;
    const os = starts[st] ?? {};
    const derived = deriveStateTermStarts(st === "NE" ? { upper: os.legislature ?? [] } : { upper: os.upper ?? [], lower: os.lower ?? [] }, OBS_CYCLES, cycle);

    for (const [chamber, office] of CHAMBERS) {
      const n = row[chamber];
      if (!n) continue;
      const d = derived[chamber] ?? { date: null, reason: "no openstates roles" };
      const members = officials.filter((o) => o.level === "state" && o.state === st && o.role === office);
      const perDistrict = new Map();
      for (const m of members) perDistrict.set(m.district ?? "", (perDistrict.get(m.district ?? "") ?? 0) + 1);
      const multi = [...perDistrict.values()].some((c) => c > 1);
      const seatsPer = members.length && perDistrict.size ? Math.round(members.length / perDistrict.size) : 1;
      const sources = [`- Seats ${odd ? "in the chamber" : "up"}: NCSL, ${ncslRacesUrl(odd ? cycle - 1 : cycle)}`];
      sources.push(d.date ? `- Handover ${d.date} (rule ${d.rule}): openstates/people — ${d.evidence}` : `- Handover unknown: ${d.reason}`);

      let status, election = ELECTION, runoff = null, upCount = n.up;
      let chosen = []; // [{ member, kind, review }]
      if (odd) {
        const art = await wikiArticle(cycle, name, office);
        const official = OFFICIAL_SCHEDULE[st] ? await OFFICIAL_SCHEDULE[st](cycle) : null;
        const when = chamberElectionDate(cycle, art ? longDates(art.html) : [], official);
        const tables = art ? parseWikiSeatTables(art.html) : null;
        const verdict = oddCycleSeats({ total: n.total, allSeats: art ? parseAllSeats(art.html) : null, tableDistricts: tables?.regular.size || null, per: seatsPer });
        upCount = verdict.status === "all" ? n.total : 0;
        if (when.date) { election = when.date; runoff = when.runoff; }
        if (official) sources.push(`- Election day: ${official.url} (${official.primary}${official.general ? `, runoff ${official.general}` : ""})`);
        sources.push(art ? `- Seats up: ${art.url}: ${verdict.reason}` : "- Seats up: no Wikipedia election article yet");
        if (!art || verdict.status !== "all" || !when.date) {
          status = "unverified";
          report.unverified.push(`${st} ${office}: ${!art ? "no Wikipedia election article" : verdict.status !== "all" ? verdict.reason : `election day unproven: ${when.reason}`}`);
        } else {
          status = "all";
          chosen = members.map((m) => ({ member: m, kind: "regular" }));
        }
        if (election < today) { report.skipped.push(`${st} ${office}: election ${election} has passed`); protectedChambers.add(`${election}|${st}|${office}`); cycleDates.add(election); continue; }
      } else if (n.up === 0) status = "none";
      else if (n.up >= n.total) {
        status = "all";
        chosen = members.map((m) => ({ member: m, kind: "regular" }));
      } else {
        const wiki = await wikiSeats(cycle, name, office);
        const specialExtra = wiki ? [...wiki.special.keys()].filter((k) => !wiki.regular.has(k)).length : 0;
        // NCSL counts regularly scheduled seats; a page may or may not fold a
        // special into its main table. In a multi-member district either every
        // member is up (ND house: 2 per district) or ONE is (WV senate: 2 per
        // district, 1 up each cycle) — then the listed name says which.
        const fits = (per) => wiki && (wiki.regular.size * per === n.up || (wiki.regular.size + specialExtra) * per === n.up);
        const per = fits(seatsPer) ? seatsPer : fits(1) ? 1 : null;
        if (!per) {
          status = "unverified";
          const listed = wiki ? wiki.regular.size * seatsPer : 0;
          report.unverified.push(`${st} ${office}: ${wiki ? `Wikipedia lists ${listed} seats, NCSL ${n.up}` : "no Wikipedia seat table"}`);
          if (wiki) sources.push(`- Seat list REJECTED: ${wiki.url} lists ${listed}, NCSL says ${n.up}`);
        } else {
          const picks = [];
          let mismatches = 0;
          for (const [kind, list] of [["regular", wiki.regular], ["special", wiki.special]]) {
            for (const [district, r] of list) {
              if (kind === "special" && wiki.regular.has(district)) continue;
              const inDistrict = members.filter((x) => String(x.district) === district);
              if (per === 1 && seatsPer > 1) {
                // Only the named member's seat is up; nobody named → a vacancy or a stale row.
                const named = inDistrict.filter((m) => rowNamesOfficial(r, m.full_name));
                if (named.length === 1) picks.push({ member: named[0], kind });
                else mismatches++;
                continue;
              }
              for (const m of inDistrict) {
                const agree = seatsPer > 1 || !r.name || rowNamesOfficial(r, m.full_name);
                if (!agree) mismatches++;
                picks.push({ member: m, kind, review: agree ? null : `Wikipedia lists the incumbent as ${r.name}; our roster has ${m.full_name}` });
              }
            }
          }
          if (picks.length && mismatches / picks.length > MAX_NAME_MISMATCH) {
            status = "unverified";
            report.unverified.push(`${st} ${office}: ${mismatches}/${picks.length} incumbents disagree with ${wiki.url}`);
          } else {
            status = "listed";
            chosen = picks;
            sources.push(`- Seat list: ${wiki.url} (${wiki.regular.size} districts${wiki.special.size ? ` + ${wiki.special.size} special` : ""}; count matches NCSL)`);
          }
        }
      }
      if (status !== "unverified") report[status]++;
      if (upCount > 0 && !d.date && status !== "unverified") report.noDate.push(`${st} ${office}`);
      cycleDates.add(election);
      if (status === "unverified") protectedChambers.add(`${election}|${st}|${office}`);

      calendar.push({
        state: st, office, cycle_year: cycle, election_date: election, term_years: n.termYears, total_seats: n.total,
        seats_up: upCount, seat_list_status: status, term_start_rule: d.date ? d.rule : null,
        new_term_starts: d.date ?? null, rule_evidence: [d.date ? d.evidence : d.reason, runoff ? `runoff ${runoff}` : null].filter(Boolean).join("; "),
        sources_md: sources.join("\n"), synced_at: new Date().toISOString(),
      });
      for (const c of chosen) {
        cycleSeats.push({
          state: st, office, district: String(c.member.district ?? ""), seat: multi ? c.member.id : "", election,
          kind: c.kind, incumbent: c.member,
          // A special-election winner takes office on certification, not on the regular day.
          handover: c.kind === "regular" ? d.date ?? null : null,
          status: c.review ? "needs_review" : "on_ballot", review_reason: c.review ?? null, sources_md: sources.join("\n"),
        });
      }
    }
  }

  // Congress (even cycles): the published term end decides it.
  if (!odd) {
    const fedEnd = `${cycle + 1}-01-03`;
    for (const o of officials.filter((x) => x.level === "federal" && x.term_end_date && x.term_end_date <= fedEnd)) {
      cycleSeats.push({
        state: o.state, office: o.role, district: o.role === "us_house" ? String(o.district ?? "") : "", seat: o.role === "us_senate" ? o.id : "", election: ELECTION,
        kind: o.term_end_date < fedEnd ? "special" : "regular", incumbent: o, handover: o.term_end_date < fedEnd ? null : fedEnd,
        status: "on_ballot", review_reason: null, sources_md: "- Term end: unitedstates/congress-legislators (exact)",
      });
    }
    if (!ONLY) {
      for (const office of ["us_house", "us_senate"]) {
        const up = cycleSeats.filter((s) => s.office === office && s.election === ELECTION).length;
        calendar.push({
          state: "US", office, cycle_year: cycle, election_date: ELECTION, term_years: office === "us_house" ? 2 : 6,
          total_seats: office === "us_house" ? 435 : 100, seats_up: up, seat_list_status: "listed", term_start_rule: "fixed:01-03",
          new_term_starts: fedEnd, rule_evidence: "20th Amendment: terms begin at noon on January 3",
          sources_md: "- Seats up: members whose term ends by Jan 3, unitedstates/congress-legislators", synced_at: new Date().toISOString(),
        });
      }
    }
  }

  // Statewide executives with a sourced term end in the window (Kentucky,
  // Louisiana and Mississippi elect governors in odd years). Louisiana's day is
  // its own; a state with an official schedule we could not read is skipped.
  const execEnd = `${cycle + 1}-03-31`;
  for (const o of officials.filter((x) => x.level === "state" && !["state_senate", "state_house"].includes(x.role) && x.term_end_date && x.term_end_date >= ELECTION && x.term_end_date <= execEnd)) {
    const official = OFFICIAL_SCHEDULE[o.state] ? await OFFICIAL_SCHEDULE[o.state](cycle) : null;
    if (OFFICIAL_SCHEDULE[o.state] && !official) continue;
    const election = official?.primary ?? ELECTION;
    if (election < today) continue;
    cycleDates.add(election);
    cycleSeats.push({
      state: o.state, office: o.role, district: "", seat: "", election, kind: "regular", incumbent: o, handover: o.term_end_date,
      status: "on_ballot", review_reason: null,
      sources_md: ["- Term end: legislators.term_end_date (sync-state-executives)", official ? `- Election day: ${official.url}` : null].filter(Boolean).join("\n"),
    });
  }
}

async function wikiSeats(cycle, stateName, office) {
  for (const title of wikiTitles(cycle, stateName, office)) {
    const page = await wikiParse(title);
    if (!page) continue;
    const seats = parseWikiSeatTables(page.html);
    if (seats.regular.size === 0 && seats.special.size === 0) continue;
    return { ...seats, title: page.title, url: page.url };
  }
  return null;
}
async function wikiArticle(cycle, stateName, office) {
  for (const title of wikiTitles(cycle, stateName, office)) {
    const page = await wikiParse(title);
    if (page) return page;
  }
  return null;
}

for (const cycle of CYCLES) await watchCycle(cycle);

// ── Special elections and runoffs ─────────────────────────────────────────
const year = Number(today.slice(0, 4));
const races = [];
const pagesRead = [];
const urlsRead = new Set();
for (const y of [year - 1, year, year + 1]) {
  const page = await wikiParse(specialsPageTitle(y));
  if (!page) continue;
  const found = parseSpecialElections(page.html).filter((r) => !ONLY || r.state === ONLY);
  pagesRead.push(`${page.title} (${found.length})`);
  if (found.length) urlsRead.add(page.url);
  for (const r of found) races.push({ ...r, url: page.url });
}
const since = new Date(Date.parse(`${today}T00:00:00Z`) - SPECIALS_LOOKBACK_DAYS * 86_400_000).toISOString().slice(0, 10);
const current = races.filter((r) => (r.date ? r.date >= since : r.tbd));
const tbd = current.filter((r) => r.tbd);

// Departing members are matched among every row we hold for the seat, active
// or not: one who died may already be retired by the roster diff.
const raceStates = [...new Set(current.map((r) => r.state))];
const pastMembers = raceStates.length ? await readAll(() => sb.from("legislators").select("id, state, role, district, full_name, active")
  .eq("level", "state").in("role", ["state_senate", "state_house"]).in("state", raceStates)) : [];
const dkey = (d) => normalizeDistrict(d) ?? String(d ?? "").trim().toLowerCase();
const specialSeats = [];
const unkeyed = [];
for (const r of current.filter((x) => x.date)) {
  const here = pastMembers.filter((m) => m.state === r.state && m.role === r.office && dkey(m.district) === dkey(r.district));
  const sitting = here.filter((m) => m.active);
  // A chamber with any multi-member district keys each seat by its member (New Jersey's Assembly, New Hampshire's House).
  const chamber = officials.filter((o) => o.state === r.state && o.role === r.office);
  const multi = new Set(chamber.map((o) => dkey(o.district))).size < chamber.length;
  const inc = here.filter((m) => samePerson(m.full_name, r.incumbent)).sort((a, b) => Number(b.active) - Number(a.active))[0] ?? null;
  if (multi && !inc) { unkeyed.push(`${r.state} ${r.office} ${r.district}: ${r.incumbent} is not on our roster for this multi-member district`); continue; }
  const review = !inc && sitting.length && !multi
    ? `the special-elections list names ${r.incumbent || "nobody"} as the departing member; our roster has ${sitting.map((m) => m.full_name).join(", ")} in this seat`
    : null;
  for (const row of raceRows(r)) {
    specialSeats.push({
      state: r.state, office: r.office, district: String(inc?.district ?? sitting[0]?.district ?? r.district), seat: multi ? inc.id : "",
      election_date: row.election_date, kind: row.kind, closed: row.closed, incumbent_id: inc?.id ?? null, incumbent_name: inc?.full_name ?? r.incumbent ?? null,
      status: review ? "needs_review" : "on_ballot", review_reason: review, handover_date: null,
      sources_md: `${LIST_MARK} ${r.url}: ${r.results.slice(0, 300)}`,
    });
  }
}

// ── Diff against the ledger ───────────────────────────────────────────────
const keyOf = (s) => [s.state, s.office, s.district, s.seat, s.election_date, s.kind].join("|");
const inserts = [], updates = [], cancels = [];

// Cycle seats: only rows this pass owns (not the special-elections list's).
const existing = cycleDates.size ? await readAll(() => {
  let q = sb.from("seat_elections").select("id, state, office, district, seat, election_date, kind, incumbent_id, status, handover_date, review_reason, sources_md")
    .in("election_date", [...cycleDates]).in("kind", ["regular", "special"]);
  return ONLY ? q.eq("state", ONLY) : q;
}, { optional: DRY }) : []; // a dry run may precede the migration
const own = existing.filter((r) => !String(r.sources_md ?? "").includes(LIST_MARK));
const byKey = new Map(existing.map((r) => [keyOf(r), r]));
const seen = new Set();
for (const s of cycleSeats) {
  const row = { state: s.state, office: s.office, district: s.district, seat: s.seat, election_date: s.election, kind: s.kind };
  const k = keyOf(row);
  if (seen.has(k)) continue;
  seen.add(k);
  const cur = byKey.get(k);
  const fields = { incumbent_id: s.incumbent.id, incumbent_name: s.incumbent.full_name, handover_date: s.handover, status: s.status, review_reason: s.review_reason, sources_md: s.sources_md };
  if (!cur) inserts.push({ ...row, ...fields });
  else if (String(cur.sources_md ?? "").includes(LIST_MARK)) continue; // the special-elections list holds this one
  else if (cur.status === "cancelled" || (OPEN.has(cur.status) && (cur.incumbent_id !== s.incumbent.id || cur.handover_date !== s.handover || cur.status !== s.status || cur.review_reason !== s.review_reason))) {
    // A cancelled seat that is back (an appointee now holds it, or the list
    // recovered) is revived; only this script ever cancels a seat.
    updates.push({ id: cur.id, ...fields, updated_at: new Date().toISOString() });
  }
}
// A chamber whose seat list could not be verified THIS run (a timeout, an
// edit in progress on election eve), or whose election has passed, says
// nothing about its seats: keep them.
for (const r of own) {
  if (!seen.has(keyOf(r)) && OPEN.has(r.status) && !protectedChambers.has(`${r.election_date}|${r.state}|${r.office}`) && r.election_date >= today) cancels.push(r.id);
}

// Special elections: insert new races, follow moved dates, close first rounds that went to a runoff.
const listed = specialSeats.length ? await readAll(() => {
  let q = sb.from("seat_elections").select("id, state, office, district, seat, election_date, kind, incumbent_id, incumbent_name, status, review_reason, sources_md")
    .in("kind", ["special", "runoff"]).gte("election_date", since);
  return ONLY ? q.eq("state", ONLY) : q;
}, { optional: DRY }) : [];
const listedBy = new Map(listed.map((r) => [keyOf(r), r]));
const specialSeen = new Set();
const sInserts = [], sUpdates = [], moved = [], gone = [];
for (const s of specialSeats) {
  const k = keyOf(s);
  if (specialSeen.has(k) || seen.has(k)) continue; // a chamber page's special table already holds this seat this run
  specialSeen.add(k);
  const { closed, ...row } = s;
  const cur = listedBy.get(k) ?? (byKey.get(k));
  if (closed) {
    if (cur && OPEN.has(cur.status)) sUpdates.push({ id: cur.id, status: "cancelled", review_reason: null, sources_md: `${row.sources_md}\n- First round: nobody won a majority; the seat goes to a runoff.`, updated_at: new Date().toISOString() });
    continue;
  }
  if (!cur) {
    // The same race under another day: the page moved the date.
    const prior = listed.find((r) => String(r.sources_md ?? "").includes(LIST_MARK) && OPEN.has(r.status) && r.state === s.state && r.office === s.office
      && r.district === s.district && r.seat === s.seat && r.kind === s.kind && r.election_date > today && !specialSeats.some((x) => keyOf(x) === keyOf(r)));
    if (prior) { moved.push(`${s.state} ${s.office} ${s.district}: ${prior.election_date} → ${s.election_date}`); sUpdates.push({ id: prior.id, election_date: s.election_date, sources_md: row.sources_md, updated_at: new Date().toISOString() }); continue; }
    sInserts.push(row);
  } else if (String(cur.sources_md ?? "").includes(LIST_MARK) && OPEN.has(cur.status)
    && (cur.incumbent_id !== row.incumbent_id || cur.status !== row.status || cur.review_reason !== row.review_reason)) {
    sUpdates.push({ id: cur.id, incumbent_id: row.incumbent_id, incumbent_name: row.incumbent_name, status: row.status, review_reason: row.review_reason, sources_md: row.sources_md, updated_at: new Date().toISOString() });
  }
}
// A race the list no longer shows is filed for a person, never cancelled: a
// seat can be filled by appointment, or an edit can drop a row by mistake.
if (races.length) {
  for (const r of listed) {
    if (!String(r.sources_md ?? "").includes(LIST_MARK) || !OPEN.has(r.status) || r.election_date <= today || specialSeen.has(keyOf(r))) continue;
    // Only a page read this run can say a race is gone from it.
    const from = String(r.sources_md).split(LIST_MARK)[1]?.trim().split(/:\s/)[0];
    if (!urlsRead.has(from)) continue;
    if (sUpdates.some((u) => u.id === r.id)) continue;
    if (r.status === "needs_review" && /no longer on the special-elections list/.test(r.review_reason ?? "")) continue;
    gone.push(r);
    sUpdates.push({ id: r.id, status: "needs_review", review_reason: "no longer on the special-elections list: cancelled, moved, or filled by appointment?", updated_at: new Date().toISOString() });
  }
}
if (sInserts.length + sUpdates.length > MAX_SPECIAL_WRITES) await fail(`held: ${sInserts.length + sUpdates.length} special-election writes exceed ${MAX_SPECIAL_WRITES}`);

// term_end_date from the seat's handover day — only where we hold none.
const termFills = cycleSeats.filter((s) => s.kind === "regular" && s.status === "on_ballot" && s.handover
  && ["state_senate", "state_house"].includes(s.office) && !s.incumbent.term_end_date);
const termConflicts = cycleSeats.filter((s) => s.kind === "regular" && s.handover && ["state_senate", "state_house"].includes(s.office)
  && s.incumbent.term_end_date && s.incumbent.term_end_date !== s.handover);

for (const c of calendar.filter((x) => x.state !== "US" && x.seats_up > 0)) {
  console.log(`  ▸ ${c.cycle_year} ${c.state} ${c.office}: ${c.seats_up}/${c.total_seats} seats on ${c.election_date} (${c.seat_list_status}); takes office ${c.new_term_starts ?? "unproven"}`);
}
console.log(`calendar ${calendar.length} rows · chambers all-up ${report.all}, listed ${report.listed}, unverified ${report.unverified.length}`);
console.log(`seats on a ${CYCLES.join("/")} ballot ${seen.size} (new ${inserts.length}, changed ${updates.length}, cancelled ${cancels.length}) · needs_review ${cycleSeats.filter((s) => s.status === "needs_review").length}`);
console.log(`term_end_date fills ${termFills.length} · conflicts left alone ${termConflicts.length}`);
for (const u of report.unverified) console.log(`  ? ${u}`);
for (const u of report.skipped) console.log(`  – ${u}`);
if (report.noDate.length) console.log(`  no proven handover day: ${report.noDate.join(", ")}`);
for (const s of cycleSeats.filter((x) => x.status === "needs_review").slice(0, 15)) console.log(`  ! ${s.state} ${s.office} ${s.district}: ${s.review_reason}`);
for (const s of termConflicts.slice(0, 10)) console.log(`  ≠ ${s.state} ${s.incumbent.full_name}: has ${s.incumbent.term_end_date}, seat hands over ${s.handover}`);
console.log(`special elections: ${pagesRead.join(", ") || "no list page read"} · current ${current.length} (date TBD ${tbd.length}) · new ${sInserts.length}, updated ${sUpdates.length - gone.length}, moved ${moved.length}, no longer listed ${gone.length}`);
for (const s of specialSeats.filter((x) => !x.closed && x.election_date >= today).sort((a, b) => a.election_date.localeCompare(b.election_date))) {
  console.log(`  ◆ ${s.election_date} ${s.kind} ${s.state} ${s.office} ${s.district}: ${s.incumbent_name ?? "(vacant)"}${s.incumbent_id ? "" : " (not on our roster)"}${s.review_reason ? ` — REVIEW: ${s.review_reason}` : ""}`);
}
for (const r of tbd) console.log(`  ◇ TBD ${r.state} ${r.office} ${r.district}: ${r.incumbent} — ${r.results.slice(0, 120)}`);
for (const m of moved) console.log(`  ↦ ${m}`);
for (const u of unkeyed) console.log(`  ? ${u}`);

let applied = 0, failed = 0;
const errors = [];
const note = (e, what) => { failed++; if (errors.length < 5) errors.push(`${what}: ${e.message}`); };
if (!DRY) {
  if (calendar.length) {
    const { error: ce } = await sb.from("term_calendar").upsert(calendar, { onConflict: "state,office,cycle_year" });
    if (ce) note(ce, "calendar"); else applied += calendar.length;
  }
  for (const list of [inserts, sInserts]) {
    for (let i = 0; i < list.length; i += 500) {
      const { error } = await sb.from("seat_elections").insert(list.slice(i, i + 500));
      if (error) note(error, "insert"); else applied += Math.min(500, list.length - i);
    }
  }
  for (const u of [...updates, ...sUpdates]) {
    const { id, ...f } = u;
    const { error } = await sb.from("seat_elections").update(f).eq("id", id).in("status", [...OPEN, "cancelled"]);
    if (error) note(error, "update"); else applied++;
  }
  if (cancels.length) {
    const { error } = await sb.from("seat_elections").update({ status: "cancelled", updated_at: new Date().toISOString() }).in("id", cancels).in("status", [...OPEN]);
    if (error) note(error, "cancel"); else applied += cancels.length;
  }
  // One update per distinct handover day; .is(null) keeps a sourced date we already hold.
  const byDay = new Map();
  for (const s of termFills) (byDay.get(s.handover) ?? byDay.set(s.handover, []).get(s.handover)).push(s.incumbent.id);
  for (const [day, ids] of byDay) {
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await sb.from("legislators").update({ term_end_date: day }).in("id", ids.slice(i, i + 200)).is("term_end_date", null);
      if (error) note(error, "term_end"); else applied += Math.min(200, ids.length - i);
    }
  }
}
for (const e of errors) console.log(`  ✗ ${e}`);
const summary = `${DRY ? "DRY " : ""}${CYCLES.join("+") || "no cycle"}: ${seen.size} seats on ballot (+${inserts.length} ~${updates.length} -${cancels.length}), ${termFills.length} term ends filled, `
  + `${report.unverified.length} chambers unverified${report.unverified.length ? ` [${report.unverified.map((u) => u.split(":")[0]).join(", ")}]` : ""}, `
  + `${report.noDate.length} without a handover day · specials ${specialSeats.filter((s) => !s.closed).length} dated (+${sInserts.length} ~${sUpdates.length}), ${tbd.length} TBD · failed ${failed}`;
console.log(summary);
await telemetry(failed > 0 ? "error" : applied > 0 ? "success" : "empty", summary, applied);
if (failed > 0) process.exit(1);
