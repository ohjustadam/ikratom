/**
 * congress-seats.mjs: what unitedstates/congress-legislators says our federal
 * roster should change. Pure; sync-congress-roster-diff.mjs writes it.
 *
 * Why (2026-12-22): the sync looked only for people missing on one side. Kevin
 * Hern left the House for the Senate on 2026-11-30, kept his bioguide id, and
 * stayed listed in the House, with no second senator for Oklahoma. His
 * successor's record had been stored under Hern's name, and no later run
 * compared names. The same run stopped at 40 departures: on 2027-01-03, 127
 * seats change hands at once.
 */
import { normalizeDistrict, samePerson } from "./term-calendar.mjs";

export const MAX_EARLY = 40; // people leaving before their term ends: a normal week is 0-3, more means the source broke
const dkey = (d) => (d == null || d === "" ? "" : normalizeDistrict(d) ?? String(d).toLowerCase());

/** The seat a dataset term is for, in our columns. */
export const seatOf = (t) => ({ state: t.state, role: t.type === "sen" ? "us_senate" : "us_house", district: t.type === "rep" && t.district != null ? String(t.district) : null });
export const nameOf = (m) => m.name.official_full ?? `${m.name.first} ${m.name.last}`;

/**
 * @param {Record<string, any>[]} ours     federal legislators rows with a bioguide id
 * @param {Map<string,{m:any,t:any}>} current  bioguide id → member and present term
 * @param {string} today
 */
export function congressPlan(ours, current, today) {
  const byBio = new Map(ours.map((r) => [r.bioguide_id, r]));
  const departed = ours.filter((r) => r.active && !current.has(r.bioguide_id));
  const early = departed.filter((r) => !r.term_end_date || r.term_end_date > today);
  const newcomers = [], back = [], moved = [], redistricted = [], renamed = [], endFixes = [];
  for (const [bio, { m, t }] of current) {
    const r = byBio.get(bio), seat = seatOf(t);
    if (!r) { newcomers.push({ bio, m, t }); continue; }
    if (!r.active) { back.push({ r, bio, m, t }); continue; }
    if (r.role !== seat.role || r.state !== seat.state) { moved.push({ r, bio, m, t }); continue; }
    if (seat.role === "us_house" && dkey(r.district) !== dkey(seat.district)) redistricted.push({ r, bio, m, t });
    const names = [m.name.official_full, `${m.name.first} ${m.name.last}`, m.name.nickname && `${m.name.nickname} ${m.name.last}`].filter(Boolean);
    if (!names.some((n) => samePerson(n, r.full_name))) renamed.push({ r, bio, m, t });
    if (t.end !== r.term_end_date) endFixes.push({ r, bio, m, t });
  }
  return { departed, early, held: early.length > MAX_EARLY, newcomers, back, moved, redistricted, renamed, endFixes };
}

const LEFT = /\b(?:Resigned|Passed Away|Died|Expelled|Removed|Vacated)\s+([A-Z][a-z]+ \d{1,2}, \d{4})\s+Rep\.\s+([^<>]{4,60})/g;
const iso = (text) => { const d = new Date(`${text} UTC`); return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10); };

/** The House Clerk's vacancies page (clerk.house.gov/Members/ViewVacancies): who left, and the day. */
export function clerkVacancies(html) {
  const text = String(html ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");
  return [...text.matchAll(LEFT)].map((m) => ({ day: iso(m[1]), text: m[2] })).filter((x) => x.day);
}

/** The Senate's own list (senators_cfm.xml): who is on it, and the day it was updated. */
export function senateList(xml) {
  const s = String(xml ?? "");
  return { day: /<last_updated>\s*(\d{4}-\d{2}-\d{2})/.exec(s)?.[1] ?? null, ids: new Set([...s.matchAll(/<bioguide_id>\s*([A-Z]\d{6})/g)].map((m) => m[1])) };
}

export const GRACE = 3; // days a stated end date stands alone before it is acted on

/**
 * Did this member, missing from the current file, really leave? Their term's
 * own end is enough. Before that it takes the chamber's own page, or a date in
 * the dataset's file of former members that is GRACE days old. Missing alone
 * is never enough.
 * @param {Record<string, any>} r  our row
 * @param {{ended?:string|null, clerk?:{day:string|null, text:string}[], senate?:{day:string|null, ids:Set<string>}|null, today:string}} proof
 * @returns {{day:string, why:string}|null}
 */
export function leftOffice(r, { ended = null, clerk = [], senate = null, today }) {
  if (r.term_end_date && r.term_end_date <= today) return { day: ended && ended <= today ? ended : r.term_end_date, why: "their term ended" };
  const since = r.term_start_date ?? "2025-01-03";
  const words = r.full_name.toLowerCase().split(/\s+/);
  const own = r.role === "us_house"
    ? clerk.find((c) => c.day >= since && c.day <= today && c.text.toLowerCase().startsWith(words[0]) && c.text.toLowerCase().split(/[^\p{L}'-]+/u).includes(words.at(-1)))?.day
    : ended && senate?.day >= ended && senate.ids.size >= 90 && !senate.ids.has(r.bioguide_id) ? ended : null;
  if (own) return { day: own, why: r.role === "us_house" ? "the House Clerk's vacancies page lists the seat as vacated" : "the Senate's own list no longer shows them" };
  if (ended && ended <= today && (Date.parse(today) - Date.parse(ended)) / 86_400_000 >= GRACE) return { day: ended, why: "unitedstates/congress-legislators moved them to its former members" };
  return null;
}
