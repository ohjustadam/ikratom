/**
 * ingest-election-results.mjs — who won each seat on the ballot. The
 * officials-turnover engine, part (c) (private/plans/OFFICIALS_TURNOVER_ELECTIONS_GROUPS.md §1).
 *
 * For every open seat_elections row (on_ballot / needs_review) of ANY election
 * held in the last WINDOW_DAYS days (the even-year general, an odd-year
 * general such as Virginia's or Louisiana's, a special election or a runoff),
 * reads the winner from the Wikipedia election article for that chamber
 * (state legislatures), the U.S. House page, or the single-race articles for
 * U.S. Senate and statewide offices (scripts/lib/election-results.mjs),
 * matched on the district AND the incumbent's surname, so a row about an
 * earlier special election for the same district never stands in for this
 * one. Florida and Minnesota seats read the state's own results files first.
 * A state legislative special or runoff on any other day is read from
 * Wikipedia's "<year> United States state legislative elections" list
 * (scripts/lib/special-elections.mjs), keyed by the day that decided it, so a
 * first round never takes its runoff's winner.
 *
 * A reading changes nothing on the day it is first seen. It is stored as a
 * sighting (winner_name + "<source>:<day>") and the seat's status moves only
 * when a LATER day's reading names the same winner: a vandalised or premature
 * call has to survive a day to land. Then:
 *   - the incumbent won         → incumbent_reelected
 *   - someone else won          → successor_elected: the profile says
 *     "Leaving office on <handover day>", and the official stays active and
 *     contactable until turnover-swap.mjs confirms the successor from a
 *     second, independent roster source on or after that day.
 * A reading that changes between days is filed needs_review with both names.
 *
 * A seat already called is re-read every day too, because pages keep being
 * corrected for weeks (GA House 154 and Utah House 25 and 66 changed winner
 * after two matching readings, 2026-11). One whose source now names someone
 * else goes back to needs_review with today's reading, and confirms on the
 * next day that agrees; a corrected spelling only updates the winner's name,
 * which turnover-swap matches on. Seats reviewed by hand are left alone. More
 * than MAX_REFILE changes in one run is a parser fault, so none are filed.
 *
 * Runs daily (cron-daily roster-diff job), all year: it reads whichever
 * elections are inside their window, and does nothing when none is.
 * Telemetry: scraper_runs source "election_results".
 *
 *   node --env-file=.env.local scripts/ingest-election-results.mjs --dry-run
 *   node --env-file=.env.local scripts/ingest-election-results.mjs --state OK --cycle 2026   # one general only
 *   node --env-file=.env.local scripts/ingest-election-results.mjs --audit   # re-read DECIDED seats, list disagreements
 *
 * --audit never writes. It re-reads every seat already called (re-elected,
 * successor elected, or held for the swap) with today's parser and prints each
 * one whose stored result the sources no longer support. A parser fix only
 * helps open seats, so run it after any change to the reader.
 */
import { createClient } from "@supabase/supabase-js";
import { STATE_NAMES } from "./lib/us-states.mjs";
import { electionDay, normalizeDistrict, wikiTitles, sameSurname, nearlySamePerson } from "./lib/term-calendar.mjs";
import { parseWikiResults, parseInfoboxResult, parseFloridaResults, parseMinnesotaResults, parseIdahoResults, parseClarityResults, parseNorthDakotaResults, districtKey, decideSeat, sameWinners } from "./lib/election-results.mjs";
import { parseSpecialElections, specialReadings, specialKey, specialsPageTitle } from "./lib/special-elections.mjs";

const args = process.argv.slice(2);
const AUDIT = args.includes("--audit");
const DRY = args.includes("--dry-run") || AUDIT;
const ONLY = args.includes("--state") ? args[args.indexOf("--state") + 1]?.toUpperCase() : null;
const t0 = Date.now();
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
// --cycle N: only that year's November general (the old behaviour).
const ONLY_GENERAL = args.includes("--cycle") ? electionDay(Number(args[args.indexOf("--cycle") + 1])) : null;
// Long enough to outlast the last handover: Illinois and Maryland seat their
// legislatures on Jan 13 and Maryland's lieutenant governor on Jan 20, and the
// big chambers' pages fill in slowly (2026: Pennsylvania's 203 House seats were
// still unread at day 24). Day 60 (Jan 2) would have stopped short of them.
const WINDOW_DAYS = 100;
const UA = "iKratomBot/1.0 (https://www.ikratom.org; contact@ikratom.org)";
const OPEN = ["on_ballot", "needs_review"];
const DECIDED = ["incumbent_reelected", "successor_elected"];
const MAX_REFILE = 40; // called seats sent back to review in one run; more means the parser broke
const STATEWIDE_PAGE = {
  us_senate: "United States Senate elections",
  governor: "United States gubernatorial elections",
  lt_governor: "United States lieutenant gubernatorial elections",
  attorney_general: "United States attorney general elections",
  secretary_of_state: "United States secretary of state elections",
};
// The single-race article per state, whose infobox names the winner. The
// national pages above give statewide offices only "Stitt 55.4% R" (0 of 36
// governors read on the 2022 page), so these come first.
const STATE_RACE_PAGE = {
  us_senate: (y, s) => `${y} United States Senate election in ${s}`,
  governor: (y, s) => `${y} ${s} gubernatorial election`,
  lt_governor: (y, s) => `${y} ${s} lieutenant gubernatorial election`,
  attorney_general: (y, s) => `${y} ${s} Attorney General election`,
  secretary_of_state: (y, s) => `${y} ${s} Secretary of State election`,
};
// States that publish a results file anyone can read. Others sit behind apps or
// bot walls, so they wait for Wikipedia. U.S. House seats stay on Wikipedia: it
// lists the incumbent, and our roster shortens some names.
// Each is read only for a November general, named by its day (ISO, "2026-11-03").
// `load` fetches the files when their addresses depend on a first answer;
// `specials` means the file tells unexpired-term races apart ("-special" keys).
const compact = (day) => day.replaceAll("-", "");
const LEGISLATURE = ["state_house", "state_senate"];
// West Virginia's Clarity id for each general election, from the results link on
// sos.wv.gov/elections (Clarity's own elections.json lists none). Add the next one there.
const WV_CLARITY = { 2026: 127496 };
const ND_API = "https://api.resultsnd.sos.nd.gov";
const OFFICIAL = {
  FL: {
    source: "fl-doe", parse: (files) => parseFloridaResults(files.join("\n")), offices: [...LEGISLATURE, "us_senate"],
    urls: (day) => [`https://flelectionfiles.floridados.gov/enightfilespublic/${compact(day)}_ElecResultsFL.txt`],
  },
  MN: {
    source: "mn-sos", parse: (files) => parseMinnesotaResults(files.join("\n")), offices: LEGISLATURE,
    urls: (day) => [`https://electionresultsfiles.sos.mn.gov/${compact(day)}/stsenate.txt`, `https://electionresultsfiles.sos.mn.gov/${compact(day)}/LegislativeByDistrict.txt`],
  },
  ID: {
    source: "id-sos", parse: parseIdahoResults, offices: LEGISLATURE,
    load: async (get, day) => {
      const base = `https://results.voteidaho.gov/results/public/api/elections/id/nov${day.slice(0, 4)}`;
      const election = await get(base);
      if (JSON.parse(election)?.electionDate !== day) throw new Error("not this general election");
      return [election, await get(`${base}/ballot-items`)];
    },
  },
  WV: {
    source: "wv-sos", parse: ([sum]) => parseClarityResults(sum), offices: LEGISLATURE, specials: true,
    load: async (get, day) => {
      const cycle = Number(day.slice(0, 4));
      if (!WV_CLARITY[cycle]) throw new Error(`no Clarity id for ${cycle}`);
      const base = `https://results.enr.clarityelections.com/WV/${WV_CLARITY[cycle]}`;
      const version = (await get(`${base}/current_ver.txt`)).trim();
      if (!/^\d+$/.test(version)) throw new Error("no version");
      return [await get(`${base}/${version}/json/sum.json`)];
    },
  },
  ND: {
    source: "nd-sos", parse: parseNorthDakotaResults, offices: LEGISLATURE, specials: true,
    load: async (get, day) => {
      const list = JSON.parse(await get(`${ND_API}/Election/GetElectionList?cid=north-dakota`));
      const id = list.find((e) => String(e.electionDate).startsWith(day) && /general/i.test(e.electionName))?.electionID;
      if (!/^\d+$/.test(String(id))) throw new Error("not listed");
      return Promise.all([`Contest/GetContestSearchList?cid=north-dakota&electionID=${id}`, `Contest/GetContestResults?cId=north-dakota&electionID=${id}&contestType=LEG`]
        .map((p) => get(`${ND_API}/${p}`)));
    },
  },
};
const READING = new RegExp(`^(?:wikipedia|${Object.values(OFFICIAL).map((o) => o.source).join("|")}):`);
const readings = (sources) => (sources ?? []).filter((s) => READING.test(s));
const wikiDays = (sources) => new Set(readings(sources).map((s) => s.split(":")[1]));

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

async function telemetry(status, notes, rows = 0) {
  if (DRY) return;
  try {
    await sb.from("scraper_runs").insert({
      source: "election_results", started_at: new Date(t0).toISOString(), finished_at: new Date().toISOString(),
      status, rows_updated: rows, notes: String(notes).slice(0, 500),
    });
  } catch { /* best-effort */ }
}

// Every election day whose window is open: held, and at most WINDOW_DAYS ago.
const opens = new Date(Date.parse(`${today}T00:00:00Z`) - WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
const yearOf = (seat) => Number(String(seat.election_date).slice(0, 4));
const isGeneral = (seat) => seat.election_date === electionDay(yearOf(seat));

const byHand = (s) => (s.result_sources ?? []).some((x) => x.startsWith("reviewed:"));

/** The result a seat stands on: its status, or for a seat held for the swap, the call it was held with. */
function calledAs(s) {
  if (DECIDED.includes(s.status)) return s.status;
  return s.status === "needs_review" && s.winner_name && wikiDays(s.result_sources).size >= 2 ? "successor_elected" : null;
}

const seats = [], everyone = [];
for (let from = 0; ; from += 1000) {
  let q = sb.from("seat_elections").select("id, state, office, district, seat, kind, election_date, incumbent_name, winner_name, result_sources, status, review_reason")
    .in("kind", ["regular", "special", "runoff"]).in("status", [...OPEN, ...DECIDED]).order("id").range(from, from + 999);
  q = ONLY_GENERAL ? q.eq("election_date", ONLY_GENERAL) : q.gte("election_date", opens).lt("election_date", today);
  if (ONLY) q = q.eq("state", ONLY);
  const { data, error } = await q;
  if (error) { await telemetry("error", `read: ${error.message}`); throw error; }
  // A needs_review row whose winner was already read on two days is not this
  // stage's any more: turnover-swap filed it (handover passed, no second
  // source yet). Re-reading it would flip it back to successor_elected each
  // morning and empty the admin queue the swap just filled.
  // Open seats, plus called ones to re-check. A needs_review row held for the
  // swap counts as called, so the open path never flips it back each morning.
  seats.push(...data.filter((s) => AUDIT ? calledAs(s) : calledAs(s) ? !byHand(s) : OPEN.includes(s.status)));
  everyone.push(...data);
  if (data.length < 1000) break;
}
// A state's file names winners, not incumbents. In a two-member district both
// of our incumbents are listed, so the one who stayed is told from the one who left.
const districtIncumbents = (seat) => everyone.filter((s) => s.state === seat.state && s.office === seat.office
  && s.district === seat.district && s.kind === seat.kind && s.election_date === seat.election_date).map((s) => s.incumbent_name).filter(Boolean);
if (seats.length === 0) {
  const why = `no election in its results window (${opens} to ${today})`;
  console.log(why); await telemetry("empty", why); process.exit(0);
}
const elections = [...new Set(seats.map((s) => s.election_date))].sort();
console.log(`election results: ${seats.length} seats from ${elections.length} election day(s): ${elections.join(", ")}`);

const pages = new Map(); // title list key -> Map | null
async function results(titles, mode, key) {
  const k = `${mode}:${titles.join("|")}`;
  if (pages.has(k)) return pages.get(k);
  let found = null;
  if (mode === "official") {
    const { urls, load, parse, source } = OFFICIAL[titles[0]];
    // A refusal (403, a challenge page) is reported, never worked around.
    const get = async (u) => {
      const r = await fetch(u, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(45_000) });
      if (!r.ok) throw new Error(`${r.status} ${u}`);
      return r.text();
    };
    try {
      const day = titles[1];
      found = parse(load ? await load(get, day) : await Promise.all(urls(day).map(get)));
    } catch (e) { console.log(`  ✗ ${source} ${titles[1]}: ${String(e?.message ?? e).slice(0, 160)}; Wikipedia reads its seats`); }
    pages.set(k, found);
    return found;
  }
  for (const title of titles) {
    try {
      const r = await fetch(`https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(title)}&prop=text&format=json&formatversion=2&redirects=1`,
        { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(45_000) });
      const j = await r.json();
      if (mode === "special") {
        found = j.parse?.text ? specialReadings(parseSpecialElections(j.parse.text)) : null;
        if (found?.size) break;
      } else if (mode === "infobox") {
        const box = j.parse?.text ? parseInfoboxResult(j.parse.text) : null;
        found = box ? new Map([[key, [box]]]) : null;
        if (found) break;
      } else if (j.parse?.text) { found = parseWikiResults(j.parse.text, mode); if (found.size) break; }
    } catch { /* next title */ }
    await new Promise((res) => setTimeout(res, 300));
  }
  pages.set(k, found);
  return found;
}

/** Where a seat's result is read, best source first. */
function lookups(seat) {
  const year = yearOf(seat);
  const general = isGeneral(seat);
  const chamber = seat.office === "state_senate" || seat.office === "state_house";
  // A special or runoff: the special-elections list, keyed by the day that decided it.
  const list = chamber && seat.kind !== "regular"
    ? [{ titles: [specialsPageTitle(year)], mode: "special", key: specialKey(seat.state, seat.office, seat.district, seat.election_date) }] : [];
  if (chamber && !general) return list;
  const file = OFFICIAL[seat.state];
  const special = file?.specials && seat.kind === "special" ? "-special" : "";
  const official = general && year % 2 === 0 && file?.offices.includes(seat.office)
    ? [{ titles: [seat.state, seat.election_date], mode: "official", key: `${seat.office}-${(seat.district ?? "").toLowerCase()}${special}`, source: file.source }] : [];
  if (chamber) {
    return [...official, { titles: wikiTitles(year, STATE_NAMES[seat.state], seat.office), mode: "district", key: normalizeDistrict(seat.district) ?? districtKey(seat.district) }, ...list];
  }
  if (seat.office === "us_house") return [...official, { titles: [`${year} United States House of Representatives elections`], mode: "state-district", key: `${seat.state}-${seat.district}` }];
  const out = [...official];
  if (seat.office === "us_senate" && seat.kind === "special") out.push({ titles: [`${year} United States Senate special election in ${STATE_NAMES[seat.state]}`], mode: "infobox", key: seat.state });
  if (STATE_RACE_PAGE[seat.office]) out.push({ titles: [STATE_RACE_PAGE[seat.office](year, STATE_NAMES[seat.state])], mode: "infobox", key: seat.state });
  if (STATEWIDE_PAGE[seat.office]) out.push({ titles: [`${year} ${STATEWIDE_PAGE[seat.office]}`], mode: "state", key: seat.state });
  return out;
}

/** Who won the chamber's other districts in this state: an incumbent found here moved, not left. */
function otherWinners(map, w, seat) {
  if (w.mode === "infobox" || w.mode === "state" || w.mode === "special") return [];
  const same = w.mode === "state-district" ? `${seat.state}-` : w.mode === "official" ? `${seat.office}-` : "";
  return [...map].filter(([k]) => k !== w.key && k.startsWith(same)).flatMap(([, rows]) => rows.flatMap((r) => r.winners));
}

let sightings = 0, finalized = 0, changed = 0, noResult = 0, noPage = 0, failed = 0, disagree = 0, agree = 0, rechecked = 0;
const refile = [], respell = [];
const errors = [];
for (const seat of seats) {
  const where = lookups(seat);
  if (!where.length) continue;
  let rows = [], anyPage = false, source = "wikipedia", elsewhere = [];
  for (const w of where) {
    const map = await results(w.titles, w.mode, w.key);
    if (!map) continue;
    anyPage = true;
    elsewhere = otherWinners(map, w, seat);
    rows = (map.get(w.key) ?? []).filter((r) => r.incumbent || r.box);
    if (w.mode === "official" && seat.seat) rows = rows.map((r) => ({ ...r, incumbents: districtIncumbents(seat) }));
    // A national page lists the governor on the lieutenant governor's row, and
    // a running mate's page redirects to the governor's race, so a row in
    // either counts only when it names our incumbent.
    if (w.mode === "state" || seat.office === "lt_governor") rows = rows.filter((r) => sameSurname(r.incumbent, seat.incumbent_name));
    source = w.source ?? "wikipedia";
    if (rows.some((r) => r.winners.length)) break;
  }
  if (!anyPage) { noPage++; continue; }
  const { decision, winner, reason } = decideSeat(seat, rows, elsewhere);
  if (!decision) {
    if (!AUDIT && calledAs(seat)) continue; // a called seat no source reads today keeps its call
    noResult++;
    if (AUDIT) console.log(`  ~ ${seat.id.slice(0, 8)} ${seat.state} ${seat.office} ${seat.district}: stored ${calledAs(seat)} ${seat.winner_name}; no source reads it now`);
    continue;
  }
  if (AUDIT) {
    const was = calledAs(seat);
    if (decision === was && sameWinners(seat.winner_name, winner)) { agree++; continue; }
    disagree++;
    const reviewed = (seat.result_sources ?? []).some((s) => s.startsWith("reviewed:")) ? " [hand-reviewed]" : "";
    console.log(`  ! ${seat.id.slice(0, 8)} ${seat.state} ${seat.office} ${seat.district}: stored ${was} ${seat.winner_name}; reads ${decision} ${winner ?? ""} (${source})${reviewed}${reason ? ` — ${reason}` : ""}`);
    continue;
  }
  const was = calledAs(seat);
  if (was) {
    rechecked++;
    if (decision === was && sameWinners(seat.winner_name, winner)) continue;
    if (decision === was && nearlySamePerson(seat.winner_name ?? "", winner)) respell.push({ seat, winner });
    else refile.push({ seat, was, decision, winner, source, reason });
    continue;
  }
  if (decision === "ambiguous") {
    // A relative, a successor who shares the name, a nickname, or a roster that
    // has fallen behind. Never announce a departure on that.
    if (DRY) console.log(`  ? ${seat.state} ${seat.office} ${seat.district}: ${seat.incumbent_name} -> ${winner}`);
    if (!DRY && seat.status !== "needs_review") await sb.from("seat_elections").update({ status: "needs_review", winner_name: winner, updated_at: new Date().toISOString(),
      review_reason: reason }).eq("id", seat.id).in("status", OPEN);
    changed++;
    continue;
  }

  const prior = readings(seat.result_sources);
  const priorDays = prior.map((s) => s.split(":")[1]);
  const tag = `${source}:${today}`;
  let patch;
  if (seat.winner_name && sameWinners(seat.winner_name, winner) && priorDays.some((d) => d < today)) {
    patch = { status: decision, winner_name: winner, result_sources: [...new Set([...prior, tag])], review_reason: null };
    finalized++;
    console.log(`  ✓ ${seat.state} ${seat.office} ${seat.district}: ${decision === "incumbent_reelected" ? `${seat.incumbent_name} re-elected` : `${winner} succeeds ${seat.incumbent_name}`}`);
  } else if (seat.winner_name && !sameWinners(seat.winner_name, winner) && source !== "wikipedia" && !prior.some((s) => s.startsWith(`${source}:`))) {
    // The state's own file outranks a Wikipedia table, typos included: start over from it.
    patch = { winner_name: winner, result_sources: [tag] };
    sightings++;
  } else if (seat.winner_name && !sameWinners(seat.winner_name, winner)) {
    patch = { status: "needs_review", winner_name: winner, result_sources: [tag], review_reason: `result changed between readings: ${seat.winner_name}, then ${winner}` };
    changed++;
  } else if (!priorDays.includes(today)) {
    patch = { winner_name: winner, result_sources: [...new Set([...prior, tag])] };
    sightings++;
  } else continue;

  if (DRY) console.log(`  · ${seat.state} ${seat.office} ${seat.district}: ${seat.incumbent_name} -> ${winner} [${patch.status ?? "sighting"}/${decision}/${source}]`);
  if (!DRY) {
    const { error } = await sb.from("seat_elections").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", seat.id).in("status", OPEN);
    if (error) { failed++; if (errors.length < 5) errors.push(`${seat.id}: ${error.message}`); }
  }
}
let refiled = 0, respelled = 0, held = 0;
if (refile.length > MAX_REFILE) {
  held = refile.length;
  console.log(`  ✗ ${held} called seats read differently today; more than ${MAX_REFILE} means a parser fault, so none were re-filed`);
} else for (const r of refile) {
  const now = r.decision === "ambiguous" ? `an unclear result (${r.reason})` : `${r.decision} ${r.winner}`;
  console.log(`  ↺ ${r.seat.state} ${r.seat.office} ${r.seat.district}: called ${r.was} ${r.seat.winner_name}; ${r.source} now reads ${now}`);
  if (DRY) { refiled++; continue; }
  // A definite new reading is today's sighting; tomorrow's agreeing read confirms it.
  const { error } = await sb.from("seat_elections").update({
    status: "needs_review", updated_at: new Date().toISOString(),
    winner_name: r.decision === "ambiguous" ? r.seat.winner_name : r.winner,
    result_sources: r.decision === "ambiguous" ? [] : [`${r.source}:${today}`],
    review_reason: `called ${r.was === "incumbent_reelected" ? "re-elected" : "successor elected"} (${r.seat.winner_name}), but ${r.source} now reads ${now}`.slice(0, 500),
  }).eq("id", r.seat.id).eq("status", r.seat.status);
  if (error) { failed++; if (errors.length < 5) errors.push(`${r.seat.id}: ${error.message}`); } else refiled++;
}
for (const r of respell) {
  console.log(`  ✎ ${r.seat.state} ${r.seat.office} ${r.seat.district}: ${r.seat.winner_name} is spelled ${r.winner}`);
  if (DRY) { respelled++; continue; }
  const { error } = await sb.from("seat_elections").update({ winner_name: r.winner, updated_at: new Date().toISOString() }).eq("id", r.seat.id).eq("status", r.seat.status);
  if (error) failed++; else respelled++;
}
for (const e of errors) console.log(`  ✗ ${e}`);
if (AUDIT) { console.log(`AUDIT ${elections.join("+")}: ${seats.length} called seats · still supported ${agree} · disagree ${disagree} · no reading now ${noResult} · no page ${noPage}`); process.exit(0); }
const summary = `${DRY ? "DRY " : ""}${elections.join("+")}: ${seats.length - rechecked} open seats · first sightings ${sightings} · confirmed ${finalized} · changed between readings ${changed} · no result yet ${noResult} · no page ${noPage} · called seats re-read ${rechecked}, re-filed ${refiled}, respelled ${respelled}${held ? `, ${held} HELD` : ""} · failed ${failed}`;
console.log(summary);
await telemetry(failed || held ? "error" : sightings + finalized + changed + refiled + respelled ? "success" : "empty", summary, sightings + finalized + changed + refiled + respelled);
if (failed) process.exit(1);
