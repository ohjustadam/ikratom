/**
 * turnover-swap.mjs — on the handover day, the outgoing official leaves and
 * the successor takes the seat. The officials-turnover engine, part (d)
 * (private/plans/OFFICIALS_TURNOVER_ELECTIONS_GROUPS.md §1).
 *
 * For each seat_elections row marked successor_elected (two same-winner
 * readings of the result, ingest-election-results.mjs) whose handover day has
 * arrived — or a special election, whose winner takes office on certification:
 *
 *   SECOND SOURCE. The successor must appear IN OFFICE in an independent
 *   roster: openstates/people's current role for that chamber and district
 *   (state legislatures), or unitedstates/congress-legislators' current term
 *   for that state and district (Congress). For a state chamber, the
 *   chamber's OWN member list counts too: check-official-rosters.mjs tags the
 *   seat official-roster:<day> when that list, vouched for by nearly every
 *   member who stays, shows the winner and no longer shows the outgoing
 *   member (2026-11-27: openstates/people was weeks behind on 8 states). The
 *   election result alone never retires anyone.
 *   Confirmed → the incumbent goes active = false, with a dated line in
 *   verified_sources_md (the record is kept, never deleted). Campaigns target
 *   on `active`, so nobody emails them again. The successor's row (added by
 *   the daily roster diffs, matched on openstates_id / bioguide_id) is linked
 *   as winner_id and the seat becomes swapped. Confirmed by the official list
 *   only, with no record anywhere yet: the successor's row is ADDED here from
 *   the seat (name, district, the address the chamber printed), so the seat is
 *   never empty; the roster diff links it to openstates/people later.
 *   Not confirmed three days after the handover → needs_review, listed on
 *   /admin/local-rep-requests. The incumbent stays active: a wrong departure
 *   is worse than a late one, and the roster diffs still catch it.
 *
 * PEOPLE WHO CHANGE CHAMBERS (2026-12-22). A House member who wins a Senate seat
 * already has a record, so every "find the newcomer" step answered "we have
 * them" and stopped: 11 Maine seats stood empty for three weeks.
 * lib/seat-moves.mjs gives them a new record for the new seat, hands it their
 * ids, party and portrait, and retires the old one.
 *
 * CHANGES OUTSIDE AN ELECTION come as seat_elections rows of kind 'vacancy'
 * from check-official-rosters.mjs: a successor or a newcomer on the chamber's
 * own list, or a seat it prints as vacant (tag official-vacant:<day>), whose
 * member is retired with no successor.
 *
 * TERM ENDS. Everyone whose term day passed and who holds the seat (re-elected,
 * or just sworn in) gets the day their new term ends, from the state's own
 * term-start rule (termEnd). Someone past their day whom nothing confirms keeps
 * the old date, so the next check starts with them.
 *
 * A CHAMBER NOBODY HAS UPDATED. Three days past the handover, with openstates
 * and the chamber's own page both still on last term, the winner is seated when
 * the state's own count and the election's Wikipedia article both name them
 * (West Virginia, December 2026: 42 seats).
 *
 * SEATS NOBODY READ A RESULT FOR. Past its day, a seat with no stored winner is
 * settled by who is in it: its old member gone and a new one seated → swapped;
 * openstates showing this term's newcomers in the chamber and still listing the
 * old member → re-elected.
 *
 * Statewide executive seats are left to sync-state-executives.mjs; a stuck one
 * is surfaced for review a week after its handover.
 *
 * Daily, in cron-daily's roster-diff job right after the roster diffs.
 * Telemetry: scraper_runs source "turnover_swap".
 *
 *   node --env-file=.env.local scripts/turnover-swap.mjs --dry-run
 */
import { createClient } from "@supabase/supabase-js";
import yaml from "js-yaml";
import { PEOPLE_TARBALL, collectFromTarball, currentRole, toIsoDay } from "./lib/openstates-people.mjs";
import { normalizeDistrict, samePerson, addDays } from "./lib/term-calendar.mjs";
import { retire, seatPerson, termEnd } from "./lib/seat-moves.mjs";
import { winnersOf, VACANT_TAG } from "./lib/official-seats.mjs";
import { countedTwice } from "./lib/state-results.mjs";
import { eastern, ownWord } from "./lib/official-due.mjs";

// --probe ST:office:district:Winner Name — a synthetic seat due today, to
// exercise the second-source check against the live rosters. Always dry.
const PROBE = process.argv.includes("--probe") ? process.argv[process.argv.indexOf("--probe") + 1] : null;
const DRY = process.argv.includes("--dry-run") || !!PROBE;
const t0 = Date.now();
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const GRACE_DAYS = 3;
const EXEC_GRACE_DAYS = 7;
const MAX_SWAPS = 900; // the biggest single day (Jan 1 handovers) is a few hundred; more means a bad read
const CHAMBER = { state_senate: new Set(["upper", "legislature"]), state_house: new Set(["lower"]) };

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

async function telemetry(status, notes, rows = 0) {
  if (DRY) return;
  try {
    await sb.from("scraper_runs").insert({
      source: "turnover_swap", started_at: new Date(t0).toISOString(), finished_at: new Date().toISOString(),
      status, rows_updated: rows, notes: String(notes).slice(0, 500),
    });
  } catch { /* best-effort */ }
}

// Paged: PostgREST returns at most 1,000 rows whatever .limit() asks for, and
// a general election hands ~1,300 seats to someone new.
async function readAll(build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().order("id").range(from, from + 999);
    if (error) { await telemetry("error", `read: ${error.message}`); throw error; }
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

// Term ends. Re-elected, or sworn in with no end on record: the day the new
// term ends. Until 2026-12-22 this only cleared the old date, which left 2,700
// legislators with no end at all and nothing to bring them up for a check.
const LEGISLATURE = ["state_senate", "state_house"];
const { data: calendar, error: calErr } = await sb.from("term_calendar").select("state, office, cycle_year, term_years, total_seats, seats_up, term_start_rule, new_term_starts");
if (calErr) { await telemetry("error", `read calendar: ${calErr.message}`); throw calErr; }
const dkey = (d) => normalizeDistrict(d) ?? String(d ?? "").toLowerCase();
const ballots = new Set(), settledOn = new Map(), pending = new Set();
for (const s of PROBE ? [] : await readAll(() => sb.from("seat_elections").select("id, state, office, district, election_date, handover_date, status, incumbent_id, winner_id").eq("kind", "regular").in("office", LEGISLATURE))) {
  ballots.add(`${s.state}|${s.office}|${dkey(s.district)}|${s.election_date.slice(0, 4)}`);
  if (!s.handover_date || s.handover_date > today) continue;
  if (s.status === "incumbent_reelected") settledOn.set(s.incumbent_id, s.handover_date);
  else if (s.status !== "swapped" && s.status !== "cancelled") pending.add(s.incumbent_id);
}
const endOf = (p) => (LEGISLATURE.includes(p.office) ? termEnd(p, calendar, (y) => ballots.has(`${p.state}|${p.office}|${dkey(p.district)}|${y}`), today) : null);
let termsSet = 0, termsUnknown = 0;
{
  const open = PROBE ? [] : await readAll(() => sb.from("legislators").select("id, state, role, district, term_end_date, last_confirmed_at, confirmed_by").eq("level", "state").in("role", LEGISLATURE).eq("active", true).or(`term_end_date.is.null,term_end_date.lte.${today}`));
  const byEnd = new Map();
  for (const r of open) {
    // Past their day, and nothing says they hold the seat: the old date stays. Their chamber's own list since that day does.
    const listed = r.term_end_date && ownWord(r.confirmed_by) && eastern(r.last_confirmed_at) >= r.term_end_date;
    if (r.term_end_date && !settledOn.has(r.id) && !listed) continue;
    if (pending.has(r.id)) continue;
    const end = endOf({ state: r.state, office: r.role, district: r.district });
    if (!end) { termsUnknown++; if (!r.term_end_date) continue; }
    (byEnd.get(end) ?? byEnd.set(end, []).get(end)).push(r.id);
  }
  for (const [end, ids] of byEnd) for (let i = 0; i < ids.length; i += 200) {
    if (DRY) { termsSet += ids.slice(i, i + 200).length; continue; }
    const { count, error: e } = await sb.from("legislators").update({ term_end_date: end }, { count: "exact" }).in("id", ids.slice(i, i + 200)).eq("active", true);
    if (e) console.log(`  ! term ends ${end}: ${e.message}`); else termsSet += count ?? 0;
  }
  if (termsSet) console.log(`  term ends: ${termsSet} rolled forward (${[...byEnd].map(([d, x]) => `${d ?? "cleared"} ${x.length}`).sort().join(", ")}) · ${termsUnknown} in states with no proven rule`);
}

const due = await readAll(() => sb.from("seat_elections")
  .select("id, state, office, district, kind, election_date, handover_date, incumbent_id, incumbent_name, winner_name, winner_id, winner_email, winner_source_url, result_sources, status")
  .in("status", ["successor_elected", "needs_review"]).not("winner_name", "is", null)
  .or(`handover_date.lte.${today},and(handover_date.is.null,kind.in.(special,runoff))`));
// A special election's or runoff's winner takes office on certification: no fixed day.
const CERTIFIED = new Set(["special", "runoff"]);
// Seats the chamber's own list prints as vacant, or whose member it prints as resigned or deceased.
const emptied = PROBE ? [] : (await readAll(() => sb.from("seat_elections").select("id, state, office, district, incumbent_id, incumbent_name, winner_source_url, result_sources, review_reason, sources_md").eq("kind", "vacancy").eq("status", "vacancy_review")))
  .filter((s) => (s.result_sources ?? []).some((t) => { const d = VACANT_TAG.exec(t)?.[1]; return d && addDays(d, 3) >= today; }));
const unread = PROBE ? [] : await readAll(() => sb.from("seat_elections").select("id, state, office, district, election_date, handover_date, incumbent_id, incumbent_name, result_sources, sources_md, status")
  .eq("kind", "regular").in("office", LEGISLATURE).in("status", ["on_ballot", "needs_review"]).is("winner_name", null).lte("handover_date", today));
const ready = PROBE
  ? [(([state, office, district, winner]) => ({ id: "probe", state, office, district, kind: "regular", election_date: today, handover_date: today, incumbent_id: null, incumbent_name: "(probe)", winner_name: winner, result_sources: ["probe"], status: "successor_elected" }))(PROBE.split(":"))]
  : due.filter((s) => (s.handover_date ? s.handover_date <= today : CERTIFIED.has(s.kind))
    && (s.status === "successor_elected" || (s.result_sources ?? []).length >= 2));
if (ready.length === 0 && emptied.length === 0 && unread.length === 0) {
  console.log(`no seat changes hands today · ${termsSet} term ends rolled forward`);
  await telemetry(termsSet ? "success" : "empty", `nothing due · term ends rolled forward ${termsSet}`, termsSet);
  process.exit(0);
}

// ── Second sources, fetched only when something needs them ────────────────
const needState = unread.length > 0 || ready.some((s) => CHAMBER[s.office]);
const needFed = ready.some((s) => s.office === "us_house" || s.office === "us_senate");
const osCurrent = []; // { state, chamber, district, name, id }
if (needState) {
  const RE = /(?:^|\/)data\/(?!us\/)([a-z]{2})\/legislature\/[^/]+\.ya?ml$/i;
  const files = await collectFromTarball(PEOPLE_TARBALL, RE);
  for (const [p, txt] of files) {
    let doc; try { doc = yaml.load(txt); } catch { continue; }
    const role = currentRole(doc, new Set(["upper", "lower", "legislature"]), today);
    if (role) osCurrent.push({ state: p.match(RE)[1].toUpperCase(), type: role.type, start: toIsoDay(role.start_date), district: String(role.district ?? ""), name: doc.name, id: doc.id, email: doc.email ?? null, phone: (doc.offices ?? []).find((o) => o.classification === "capitol")?.voice ?? null, party: Array.isArray(doc.party) ? doc.party.find((p) => !p.end_date)?.name ?? doc.party[0]?.name ?? null : null });
  }
}
const fedCurrent = [];
if (needFed) {
  const r = await fetch("https://unitedstates.github.io/congress-legislators/legislators-current.json", { signal: AbortSignal.timeout(60_000) });
  if (r.ok) for (const m of await r.json()) {
    const t = m.terms?.at(-1);
    if (t && t.start <= today) fedCurrent.push({ state: t.state, type: t.type, district: t.type === "rep" ? String(t.district ?? 0) : "", names: [m.name.official_full, `${m.name.first} ${m.name.last}`].filter(Boolean), bioguide: m.id.bioguide });
  }
}
// The chamber's own member list, read on or after the handover day (a
// special's or runoff's: on or after the election, since it has no fixed day).
const officialRoster = (seat) => (seat.result_sources ?? []).some((t) => {
  const day = /^official-roster:(\d{4}-\d{2}-\d{2})$/.exec(t)?.[1];
  const from = seat.handover_date ?? (CERTIFIED.has(seat.kind) ? seat.election_date : null);
  return day && from && day >= from;
});

function confirm(seat, names = winnersOf(seat)) {
  if (CHAMBER[seat.office]) {
    const hit = osCurrent.find((p) => p.state === seat.state && CHAMBER[seat.office].has(p.type) && dkey(p.district) === dkey(seat.district) && names.some((n) => samePerson(n, p.name)));
    if (hit) return { source: "openstates", ids: { openstates_id: hit.id }, person: hit };
    return officialRoster(seat) ? { source: "official-roster" } : null;
  }
  if (seat.office === "us_house" || seat.office === "us_senate") {
    const type = seat.office === "us_house" ? "rep" : "sen";
    const hit = fedCurrent.find((m) => m.state === seat.state && m.type === type && (type === "sen" || m.district === String(seat.district)) && names.some((n) => m.names.some((x) => samePerson(n, x))));
    return hit ? { source: "congress-legislators", ids: { bioguide_id: hit.bioguide }, person: { name: hit.names[0] } } : null;
  }
  return undefined; // statewide executive: not this job's to confirm
}

let swapped = 0, retiredOnly = 0, flagged = 0, failed = 0, added = 0, moved = 0, vacated = 0;

// A district that elects two (North Dakota's House, Vermont's) names both
// winners on each of its rows, "A, B". Each outgoing member's row takes the
// first winner who is not already sitting in the district and is not the
// successor on another of its rows; one with no record yet is added. Before
// 2026-12-08 these rows retired the member and waited for a record nobody
// added (ND House 3, 7, 11, 41 and 43 stood empty).
const taken = new Set(); // "ST|office|district|name": successors picked this run
const takenKey = (seat, name) => `${seat.state}|${seat.office}|${dkey(seat.district)}|${name.toLowerCase()}`;
async function pickWinner(seat) {
  const [{ data: rows }, { data: active }] = await Promise.all([
    sb.from("seat_elections").select("district, incumbent_id, winner_id").eq("state", seat.state).eq("office", seat.office).eq("election_date", seat.election_date),
    sb.from("legislators").select("id, full_name, district").eq("state", seat.state).eq("role", seat.office).eq("active", true),
  ]);
  const mine = (rows ?? []).filter((r) => dkey(r.district) === dkey(seat.district));
  const sitting = new Set(mine.map((r) => r.incumbent_id).filter(Boolean));
  const successors = new Set(mine.map((r) => r.winner_id).filter(Boolean));
  const here = (active ?? []).filter((r) => dkey(r.district) === dkey(seat.district) && r.id !== seat.incumbent_id);
  for (const name of winnersOf(seat)) {
    if (taken.has(takenKey(seat, name))) continue;
    const row = here.find((r) => samePerson(name, r.full_name));
    if (!row) return { name, id: null };
    if (!sitting.has(row.id) && !successors.has(row.id)) return { name, id: row.id };
  }
  return null;
}
const plan = [];
for (const seat of ready) {
  let c = confirm(seat);
  const grace = c === undefined ? EXEC_GRACE_DAYS : GRACE_DAYS;
  // The term began days ago and neither roster has caught up: the state's own count and a second, unrelated source settle it.
  if (c === null && seat.handover_date && addDays(seat.handover_date, GRACE_DAYS) < today && winnersOf(seat).length === 1 && await countedTwice(seat)) c = { source: "state-count+wikipedia" };
  if (c) { plan.push({ seat, c }); continue; }
  if (seat.status === "successor_elected" && seat.handover_date && addDays(seat.handover_date, grace) < today) {
    flagged++;
    console.log(`  ? ${seat.state} ${seat.office} ${seat.district}: ${seat.winner_name} not yet in office in a second source`);
    if (!DRY) await sb.from("seat_elections").update({
      status: "needs_review", updated_at: new Date().toISOString(),
      review_reason: c === undefined
        ? `statewide office: handover ${seat.handover_date} passed; confirm ${seat.winner_name} took office (sync-state-executives)`
        : `handover ${seat.handover_date} passed; no second source shows ${seat.winner_name} in office yet`,
    }).eq("id", seat.id).eq("status", "successor_elected");
  }
}
if (plan.length > MAX_SWAPS) {
  await telemetry("error", `held: ${plan.length} swaps exceeds ${MAX_SWAPS}`);
  throw new Error("too many swaps in one run, held for review");
}

for (const seat of emptied) {
  console.log(`  ∅ ${seat.state} ${seat.office} ${seat.district}: ${seat.incumbent_name} left, seat empty (${seat.review_reason})`);
  vacated++;
  if (DRY) continue;
  try {
    const day = (seat.result_sources ?? []).map((t) => VACANT_TAG.exec(t)?.[1]).filter(Boolean).at(-1);
    if (seat.incumbent_id) await retire(sb, seat.incumbent_id, { day, why: `${seat.review_reason} at ${seat.winner_source_url}`, by: "turnover-swap", today });
    const { error: e } = await sb.from("seat_elections").update({
      status: "cancelled", review_reason: null, updated_at: new Date().toISOString(),
      sources_md: [seat.sources_md, `- Closed ${today}: ${seat.incumbent_name} retired, the seat is empty until the chamber lists someone.`].filter(Boolean).join("\n"),
    }).eq("id", seat.id).eq("status", "vacancy_review");
    if (e) throw e;
  } catch (e) { failed++; console.log(`  ! ${seat.state} ${seat.district} ${seat.incumbent_name}: ${e.message}`); }
}

for (const { seat, c: first } of plan) {
  const several = winnersOf(seat).length > 1;
  const pick = seat.winner_id ? { name: winnersOf(seat)[0], id: seat.winner_id } : several ? await pickWinner(seat) : { name: seat.winner_name, id: null };
  if (several && pick) taken.add(takenKey(seat, pick.name));
  // A district with several winners was confirmed by any one of them: this one needs their own proof.
  const c = several && pick && !pick.id ? confirm(seat, [pick.name]) : first;
  const outside = seat.kind === "vacancy";
  const how = pick ? "" : ", every winner already seated";
  console.log(`  ⇄ ${seat.state} ${seat.office} ${seat.district}: ${seat.incumbent_name ?? "(nobody)"} → ${pick?.name ?? "(nobody more)"} (${c?.source ?? "successor not confirmed yet"}${how})`);
  if (DRY) { if (pick && c) swapped++; else retiredOnly++; continue; }
  try {
    const gone = outside
      ? `the chamber's own list has ${seat.winner_name} in the seat (${seat.winner_source_url})`
      : `${seat.winner_name} won the seat on ${seat.election_date} (${[...(seat.result_sources ?? []), first.source].join(", ")})`;
    // The newcomer first: if their record fails, the seat keeps its old member and the row stays due.
    let successor = pick?.id ?? null;
    if (pick && c && !successor) {
      const { data: inc } = seat.incumbent_id ? await sb.from("legislators").select("district").eq("id", seat.incumbent_id).maybeSingle() : { data: null };
      const district = seat.office === "us_senate" ? null : inc?.district ?? seat.district, federal = seat.office.startsWith("us_");
      const start = seat.handover_date ?? today;
      const got = await seatPerson(sb, {
        state: seat.state, level: federal ? "federal" : "state", office: seat.office, district,
        name: c.person?.name ?? pick.name, names: [...new Set([pick.name, c.person?.name].filter(Boolean))], ids: c.ids,
        email: (several ? null : seat.winner_email) ?? c.person?.email ?? null, phone: c.person?.phone ?? null, party: c.person?.party ?? null,
        start, end: endOf({ state: seat.state, office: seat.office, district }),
        source: c.source === "official-roster" ? `${seat.winner_source_url ?? "the chamber's official member list"} (the chamber's own member list, ${today})` : c.ids ? `${c.source} (${Object.values(c.ids)[0]})` : `the state's election results and the chamber's ${seat.election_date.slice(0, 4)} election article, both naming them, for a term that began ${start}`,
        note: outside ? `listed in the seat by the chamber on ${seat.handover_date}` : `won ${/senate/.test(seat.office) ? "Senate" : "House"} district ${seat.district} on ${seat.election_date} (${(seat.result_sources ?? []).join(", ")})`,
        by: "turnover-swap", today, since: addDays(today, -150),
      });
      successor = got.id;
      if (got.how === "moved") moved++; else if (got.how !== "already") added++;
      if (got.how !== "already") console.log(`      ${got.how}: ${pick.name}`);
    }
    if (seat.incumbent_id && seat.incumbent_id !== successor) await retire(sb, seat.incumbent_id, { day: seat.handover_date ?? today, why: gone, by: "turnover-swap", today });
    const done = successor || !pick;
    const { error: e2 } = await sb.from("seat_elections").update({
      status: done ? "swapped" : "successor_elected", winner_id: successor, updated_at: new Date().toISOString(),
      result_sources: [...new Set([...(seat.result_sources ?? []), (c ?? first).source])],
      review_reason: done ? null : "incumbent retired; waiting for the successor's record (the roster diff adds it)",
    }).eq("id", seat.id);
    if (e2) throw e2;
    if (successor) swapped++; else retiredOnly++;
  } catch (e) { failed++; console.log(`  ! ${seat.state} ${seat.district} ${seat.winner_name}: ${e.message}`); }
}

// Seats nobody read a result for, after today's changes are in.
let settled = 0;
if (unread.length) {
  const states = [...new Set(unread.map((s) => s.state))];
  const roster = await readAll(() => sb.from("legislators").select("id, state, role, district, full_name, openstates_id, active, term_start_date, created_at").eq("level", "state").in("role", LEGISLATURE).in("state", states));
  const rows = await readAll(() => sb.from("seat_elections").select("id, state, office, district, incumbent_id, winner_id, status").in("office", LEGISLATURE).in("state", states));
  const used = new Set(rows.flatMap((r) => [r.winner_id, r.status === "incumbent_reelected" ? r.incumbent_id : null]).filter(Boolean));
  for (const s of unread) {
    const old = roster.find((r) => r.id === s.incumbent_id);
    const here = (r) => r.state === s.state && r.role === s.office && dkey(r.district) === dkey(s.district);
    let patch = null;
    if (old && !old.active) {
      const next = roster.find((r) => r.active && here(r) && !used.has(r.id) && r.id !== old.id && (r.term_start_date ?? r.created_at.slice(0, 10)) >= s.election_date);
      if (next) { used.add(next.id); patch = { status: "swapped", winner_id: next.id, winner_name: next.full_name, tag: "openstates", line: `${next.full_name} is in the seat; ${old.full_name} left it` }; }
    } else if (old?.openstates_id) {
      const chamber = osCurrent.filter((p) => p.state === s.state && CHAMBER[s.office].has(p.type));
      const fresh = chamber.filter((p) => p.start && p.start >= addDays(s.election_date, -1)).length;
      if (fresh >= 3 && chamber.some((p) => p.id === old.openstates_id && dkey(p.district) === dkey(s.district))) patch = { status: "incumbent_reelected", winner_id: old.id, winner_name: old.full_name, tag: `openstates:${today}`, line: `openstates/people shows ${fresh} members who began this term, and ${old.full_name} still in the seat` };
    }
    if (!patch) continue;
    settled++;
    console.log(`  ✓ ${s.state} ${s.office} ${s.district}: ${patch.line}`);
    if (DRY) continue;
    const { tag, line, ...set } = patch;
    const { error: e } = await sb.from("seat_elections").update({ ...set, review_reason: null, result_sources: [...new Set([...(s.result_sources ?? []), tag])], sources_md: [s.sources_md, `- Settled ${today}: ${line}.`].filter(Boolean).join("\n"), updated_at: new Date().toISOString() }).eq("id", s.id).eq("status", s.status);
    if (e) { failed++; console.log(`  ! ${s.state} ${s.district}: ${e.message}`); }
  }
}

const summary = `${DRY ? "DRY " : ""}due ${ready.length} · swapped ${swapped} (new records ${added}, changed chambers ${moved}) · incumbent retired, successor pending or none ${retiredOnly} · seats emptied ${vacated} · unread seats settled ${settled} of ${unread.length} · needs review ${flagged} · term ends rolled forward ${termsSet} · failed ${failed}`;
console.log(summary);
await telemetry(failed ? "error" : swapped + retiredOnly + flagged + termsSet + vacated + settled ? "success" : "empty", summary, swapped + retiredOnly + termsSet + vacated);
if (failed) process.exit(1);
