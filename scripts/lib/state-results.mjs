/**
 * state-results.mjs: the states whose own election results can be read, and a
 * second reading of a result from an unrelated source. Used by
 * ingest-election-results.mjs (who won) and turnover-swap.mjs (may the winner
 * be seated).
 */
import { STATE_NAMES } from "./us-states.mjs";
import { electionDay, normalizeDistrict, samePerson, wikiTitles } from "./term-calendar.mjs";
import { districtKey, parseClarityResults, parseFloridaResults, parseIdahoResults, parseMinnesotaResults, parseNorthDakotaResults, parseWikiResults } from "./election-results.mjs";

const UA = "iKratomBot/1.0 (https://www.ikratom.org; contact@ikratom.org)";
const get = async (u) => {
  const r = await fetch(u, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(45_000) });
  if (!r.ok) throw new Error(`${r.status} ${u}`);
  return r.text();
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
export const OFFICIAL = {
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

const cache = new Map();
const once = (k, fn) => cache.get(k) ?? cache.set(k, fn().catch(() => null)).get(k);

/**
 * Does the state's own count and the chamber's Wikipedia article both name
 * this seat's stored winner? Two unrelated sources, for a chamber whose roster
 * nobody has updated since the term began (West Virginia, three weeks on).
 * November generals only, and one winner per row.
 * @param {{state:string, office:string, district:string, election_date:string, kind:string, winner_name:string}} seat
 */
export async function countedTwice(seat) {
  const file = OFFICIAL[seat.state], year = Number(String(seat.election_date).slice(0, 4));
  if (!file?.offices.includes(seat.office) || seat.kind !== "regular" || seat.election_date !== electionDay(year)) return false;
  const [count, wiki] = await Promise.all([
    once(`${seat.state}|${seat.election_date}`, async () => file.parse(file.load ? await file.load(get, seat.election_date) : await Promise.all(file.urls(seat.election_date).map(get)))),
    once(`${seat.state}|${seat.office}|${year}`, async () => {
      for (const t of wikiTitles(year, STATE_NAMES[seat.state], seat.office)) {
        const j = JSON.parse(await get(`https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(t)}&prop=text&format=json&formatversion=2&redirects=1`));
        const m = j.parse?.text ? parseWikiResults(j.parse.text, "district") : null;
        if (m?.size) return m;
      }
      return null;
    }),
  ]);
  const names = (map, key) => (map?.get(key) ?? []).flatMap((r) => r.winners);
  const only = (list) => list.length > 0 && list.every((n) => samePerson(n, seat.winner_name));
  // A race the file has no clear winner for (West Virginia's 8 and 9) may have been read from the state's count by hand: the seat says so.
  const counted = names(count, `${seat.office}-${String(seat.district ?? "").toLowerCase()}`);
  const byHand = !counted.length && ["reviewed", file.source].every((t) => (seat.result_sources ?? []).some((x) => x.startsWith(`${t}:`)));
  return (byHand || only(counted)) && only(names(wiki, normalizeDistrict(seat.district) ?? districtKey(seat.district)));
}
