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
import { PEOPLE_TARBALL, collectFromTarball, currentRole } from "./lib/openstates-people.mjs";
import { normalizeDistrict, samePerson, addDays } from "./lib/term-calendar.mjs";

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

// Re-elected: the term that ended on the handover day is cleared, so a sitting
// legislator never shows a term end in the past. The next cycle's seat watch
// sets the new one from the seat, never from handover + term length.
const kept = PROBE ? [] : await readAll(() => sb.from("seat_elections").select("id, incumbent_id, handover_date")
  .eq("status", "incumbent_reelected").in("office", ["state_senate", "state_house"]).lte("handover_date", today));
let termsCleared = 0;
const keptByDay = new Map();
for (const s of kept) if (s.incumbent_id) (keptByDay.get(s.handover_date) ?? keptByDay.set(s.handover_date, []).get(s.handover_date)).push(s.incumbent_id);
for (const [day, ids] of keptByDay) {
  for (let i = 0; i < ids.length; i += 200) {
    let q = sb.from("legislators").update({ term_end_date: null }, { count: "exact" }).in("id", ids.slice(i, i + 200)).eq("term_end_date", day);
    if (DRY) q = sb.from("legislators").select("id", { count: "exact", head: true }).in("id", ids.slice(i, i + 200)).eq("term_end_date", day);
    const { count, error: e } = await q;
    if (!e) termsCleared += count ?? 0;
  }
}
if (termsCleared) console.log(`  re-elected: ${termsCleared} ended term(s) cleared`);

const due = await readAll(() => sb.from("seat_elections")
  .select("id, state, office, district, kind, election_date, handover_date, incumbent_id, incumbent_name, winner_name, winner_id, winner_email, winner_source_url, result_sources, status")
  .in("status", ["successor_elected", "needs_review"]).not("winner_name", "is", null)
  .or(`handover_date.lte.${today},and(handover_date.is.null,kind.in.(special,runoff))`));
// A special election's or runoff's winner takes office on certification: no fixed day.
const CERTIFIED = new Set(["special", "runoff"]);
const ready = PROBE
  ? [(([state, office, district, winner]) => ({ id: "probe", state, office, district, kind: "regular", election_date: today, handover_date: today, incumbent_id: null, incumbent_name: "(probe)", winner_name: winner, result_sources: ["probe"], status: "successor_elected" }))(PROBE.split(":"))]
  : due.filter((s) => (s.handover_date ? s.handover_date <= today : CERTIFIED.has(s.kind))
    && (s.status === "successor_elected" || (s.result_sources ?? []).length >= 2));
if (ready.length === 0) {
  console.log(`no seat changes hands today${termsCleared ? ` · ${termsCleared} re-elected term ends cleared` : ""}`);
  await telemetry(termsCleared ? "success" : "empty", `nothing due · re-elected term ends cleared ${termsCleared}`, termsCleared);
  process.exit(0);
}

// ── Second sources, fetched only when something needs them ────────────────
const needState = ready.some((s) => CHAMBER[s.office]);
const needFed = ready.some((s) => s.office === "us_house" || s.office === "us_senate");
const osCurrent = []; // { state, chamber, district, name, id }
if (needState) {
  const RE = /(?:^|\/)data\/(?!us\/)([a-z]{2})\/legislature\/[^/]+\.ya?ml$/i;
  const files = await collectFromTarball(PEOPLE_TARBALL, RE);
  for (const [p, txt] of files) {
    let doc; try { doc = yaml.load(txt); } catch { continue; }
    const role = currentRole(doc, new Set(["upper", "lower", "legislature"]), today);
    if (role) osCurrent.push({ state: p.match(RE)[1].toUpperCase(), type: role.type, district: String(role.district ?? ""), name: doc.name, id: doc.id });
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
const dkey = (d) => normalizeDistrict(d) ?? String(d ?? "").toLowerCase();
// The chamber's own member list, read on or after the handover day (a
// special's or runoff's: on or after the election, since it has no fixed day).
const officialRoster = (seat) => (seat.result_sources ?? []).some((t) => {
  const day = /^official-roster:(\d{4}-\d{2}-\d{2})$/.exec(t)?.[1];
  const from = seat.handover_date ?? (CERTIFIED.has(seat.kind) ? seat.election_date : null);
  return day && from && day >= from;
});

function confirm(seat) {
  const names = String(seat.winner_name).split(/,\s*/);
  if (CHAMBER[seat.office]) {
    const hit = osCurrent.find((p) => p.state === seat.state && CHAMBER[seat.office].has(p.type) && dkey(p.district) === dkey(seat.district) && names.some((n) => samePerson(n, p.name)));
    if (hit) return { source: "openstates", openstates_id: hit.id };
    return officialRoster(seat) ? { source: "official-roster" } : null;
  }
  if (seat.office === "us_house" || seat.office === "us_senate") {
    const type = seat.office === "us_house" ? "rep" : "sen";
    const hit = fedCurrent.find((m) => m.state === seat.state && m.type === type && (type === "sen" || m.district === String(seat.district)) && names.some((n) => m.names.some((x) => samePerson(n, x))));
    return hit ? { source: "congress-legislators", bioguide_id: hit.bioguide } : null;
  }
  return undefined; // statewide executive: not this job's to confirm
}

let swapped = 0, retiredOnly = 0, flagged = 0, failed = 0, added = 0;

// An active row already holding the seat in the winner's name (added by hand,
// or by an earlier run): never a second one.
async function sameSeatRow(seat) {
  const { data } = await sb.from("legislators").select("id, full_name, district")
    .eq("state", seat.state).eq("role", seat.office).eq("active", true).neq("id", seat.incumbent_id ?? "00000000-0000-0000-0000-000000000000");
  return (data ?? []).find((r) => dkey(r.district) === dkey(seat.district) && samePerson(seat.winner_name, r.full_name))?.id ?? null;
}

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
  for (const name of String(seat.winner_name).split(/,\s*/).filter(Boolean)) {
    if (taken.has(takenKey(seat, name))) continue;
    const row = here.find((r) => samePerson(name, r.full_name));
    if (!row) return { name, id: null };
    if (!sitting.has(row.id) && !successors.has(row.id)) return { name, id: row.id };
  }
  return null;
}
const plan = [];
for (const seat of ready) {
  const c = confirm(seat);
  if (c) { plan.push({ seat, c }); continue; }
  const grace = c === undefined ? EXEC_GRACE_DAYS : GRACE_DAYS;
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

for (const { seat, c } of plan) {
  let successor = null, pick = null;
  const several = String(seat.winner_name).includes(",");
  if (c.source === "official-roster" && several) {
    pick = seat.winner_id ? null : await pickWinner(seat);
    successor = seat.winner_id ?? pick?.id ?? null;
    if (pick) taken.add(takenKey(seat, pick.name));
  } else if (c.source === "official-roster") successor = seat.winner_id ?? await sameSeatRow(seat);
  else {
    const col = c.openstates_id ? "openstates_id" : "bioguide_id";
    const { data: s } = await sb.from("legislators").select("id").eq(col, c.openstates_id ?? c.bioguide_id).eq("active", true).maybeSingle();
    successor = s?.id ?? null;
  }
  const newName = several ? pick?.name : seat.winner_name;
  const add = c.source === "official-roster" && !successor && Boolean(newName);
  console.log(`  ⇄ ${seat.state} ${seat.office} ${seat.district}: ${seat.incumbent_name} → ${pick?.name ?? seat.winner_name} (${c.source}${successor ? "" : add ? ", adding their record" : ", successor row pending"})`);
  if (DRY) { successor || add ? swapped++ : retiredOnly++; if (add) added++; continue; }

  if (seat.incumbent_id) {
    const { data: inc } = await sb.from("legislators").select("verified_sources_md, active").eq("id", seat.incumbent_id).maybeSingle();
    if (inc?.active) {
      const line = `- Left office ${seat.handover_date ?? today}: ${seat.winner_name} won the seat on ${seat.election_date} (${[...(seat.result_sources ?? []), c.source].join(", ")}). Retired by turnover-swap ${today}; record kept.`;
      const { error: e } = await sb.from("legislators").update({
        active: false, last_synced_at: new Date().toISOString(),
        verified_sources_md: [inc.verified_sources_md, line].filter(Boolean).join("\n"),
      }).eq("id", seat.incumbent_id).eq("active", true);
      if (e) { failed++; continue; }
    }
  }
  if (add) {
    const { data: inc } = seat.incumbent_id ? await sb.from("legislators").select("district").eq("id", seat.incumbent_id).maybeSingle() : { data: null };
    const { data: row, error: e3 } = await sb.from("legislators").insert({
      state: seat.state, level: "state", role: seat.office, district: inc?.district ?? seat.district,
      full_name: newName, email: several ? null : seat.winner_email ?? null, active: true,
      term_start_date: seat.handover_date, last_synced_at: new Date().toISOString(),
      verified_sources_md: [
        `- Source: ${seat.winner_source_url ?? "the chamber's official member list"} (the chamber's own member list, ${today})`,
        `- Added by turnover-swap ${today}: won ${seat.office === "state_senate" ? "Senate" : "House"} district ${seat.district} on ${seat.election_date} (${(seat.result_sources ?? []).join(", ")}).`,
        ...(seat.winner_email ? [`- Email printed on that list: ${seat.winner_email}`] : []),
      ].join("\n"),
    }).select("id").single();
    if (e3) { failed++; console.log(`  ! ${seat.state} ${seat.district} ${seat.winner_name}: ${e3.message}`); }
    else { successor = row.id; added++; }
  }
  const { error: e2 } = await sb.from("seat_elections").update({
    status: successor ? "swapped" : "successor_elected", winner_id: successor, updated_at: new Date().toISOString(),
    result_sources: [...new Set([...(seat.result_sources ?? []), c.source])],
    review_reason: successor ? null : "incumbent retired; waiting for the successor's record (the roster diff adds it)",
  }).eq("id", seat.id);
  if (e2) failed++; else if (successor) swapped++; else retiredOnly++;
}

const summary = `${DRY ? "DRY " : ""}due ${ready.length} · swapped ${swapped} (new records ${added}) · incumbent retired, successor pending ${retiredOnly} · needs review ${flagged} · re-elected term ends cleared ${termsCleared} · failed ${failed}`;
console.log(summary);
await telemetry(failed ? "error" : swapped + retiredOnly + flagged + termsCleared ? "success" : "empty", summary, swapped + retiredOnly + termsCleared);
if (failed) process.exit(1);
