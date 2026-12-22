/**
 * sync-congress-roster-diff.mjs — keep the federal roster current with no human
 * in the loop. The Congress twin of sync-state-roster-diff.mjs (the officials-
 * turnover engine, private/plans/OFFICIALS_TURNOVER_ELECTIONS_GROUPS.md).
 *
 * Source: unitedstates/congress-legislators (keyless, maintained on the day of
 * every swearing-in, resignation and appointment). Joined on bioguide_id.
 *
 *   - active in ours, absent from the current list → NO LONGER IN OFFICE
 *     (active = false). Found on the first run 2026-10-21: Sen. Lindsey Graham
 *     was still active and contactable here after his seat passed to Sen.
 *     Darline Graham Nordone (sworn 2026-07-14).
 *   - current member absent from ours → added, with the term end the dataset
 *     publishes (exact for Congress: House 2027-01-03, Senate by class).
 *   - present in both → term_end_date kept in step with the dataset, and so
 *     are the seat and the name (lib/congress-seats.mjs): a House member sworn
 *     into the Senate gets a record for the new seat (the old one keeps its
 *     votes and letters), a renumbered House district is changed in place, and
 *     a record under the wrong person's name is corrected.
 *   - leaving before the term's end takes a second word: the House Clerk's
 *     vacancies page or the Senate's own list, else the date the dataset gives
 *     has to be three days old (lib/congress-seats.mjs leftOffice).
 *   - over MAX_EARLY people leaving BEFORE their term ends → nothing is
 *     retired. Terms that have ended do not count: 127 seats change hands on
 *     2027-01-03.
 * Territorial delegates (PR, GU, VI, AS, MP) are skipped: not tracked states.
 *
 *   node --env-file=.env.local scripts/sync-congress-roster-diff.mjs --dry-run
 *   node --env-file=.env.local scripts/sync-congress-roster-diff.mjs            # apply
 */
import { createClient } from "@supabase/supabase-js";
import { MAX_EARLY, clerkVacancies, congressPlan, leftOffice, nameOf, seatOf, senateList } from "./lib/congress-seats.mjs";
import { retire, seatPerson } from "./lib/seat-moves.mjs";
import { confirmSeen } from "./lib/official-due.mjs";

const DRY = process.argv.includes("--dry-run");
const t0 = Date.now();
const SRC = "https://unitedstates.github.io/congress-legislators/legislators-current.json";
const UA = "iKratom-RosterCensus/1.0 (+https://www.ikratom.org; support@ikratom.org)";
// --confirmed A000001,B000002: a person checked these early departures themselves.
const CONFIRMED = new Set((process.argv.includes("--confirmed") ? process.argv[process.argv.indexOf("--confirmed") + 1] ?? "" : "").match(/[A-Z]\d{6}/g) ?? []);
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

async function telemetry(status, notes, rows = 0) {
  try {
    await sb.from("scraper_runs").insert({
      source: "congress_roster_diff", started_at: new Date(t0).toISOString(), finished_at: new Date().toISOString(),
      status, rows_updated: rows, notes: String(notes).slice(0, 500),
    });
  } catch { /* best-effort */ }
}

const res = await fetch(SRC, { signal: AbortSignal.timeout(60_000) });
if (!res.ok) { await telemetry("error", `source ${res.status}`); throw new Error(`source ${res.status}`); }
const members = await res.json();
if (!Array.isArray(members) || members.length < 500) {
  await telemetry("error", `implausible source size ${members?.length}`);
  throw new Error("implausible source");
}

const { data: stateRows } = await sb.from("states").select("abbr");
const tracked = new Set((stateRows ?? []).map((s) => s.abbr));
const current = new Map();
for (const m of members) {
  const t = m.terms?.[m.terms.length - 1];
  if (!t || !tracked.has(t.state)) continue;
  current.set(m.id.bioguide, { m, t });
}

const { data: ours, error } = await sb.from("legislators")
  .select("id, bioguide_id, full_name, state, role, district, active, term_start_date, term_end_date, verified_sources_md")
  .eq("level", "federal").not("bioguide_id", "is", null).limit(2000);
if (error) { await telemetry("error", `read: ${error.message}`); throw error; }

const plan = congressPlan(ours, current, today);
const { departed, newcomers, back, moved, redistricted, renamed, endFixes } = plan;
// Only when someone leaves early (a few times a year): the former members' file and each chamber's own page.
const page = async (url, as = "text") => { try { const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(60_000) }); return r.ok ? await r[as]() : null; } catch { return null; } };
const [former, clerk, senate] = plan.early.length && !plan.held ? await Promise.all([
  page("https://unitedstates.github.io/congress-legislators/legislators-historical.json", "json"),
  page("https://clerk.house.gov/Members/ViewVacancies"),
  page("https://www.senate.gov/general/contact_information/senators_cfm.xml"),
]) : [null, null, null];
const endedOn = new Map((former ?? []).map((m) => [m.id.bioguide, m.terms?.at(-1)?.end ?? null]));
const proof = { clerk: clerkVacancies(clerk), senate: senateList(senate), today };
const leaving = departed.map((r) => ({ r, left: CONFIRMED.has(r.bioguide_id) ? { day: endedOn.get(r.bioguide_id) ?? today, why: "confirmed by hand from news reports" } : leftOffice(r, { ...proof, ended: endedOn.get(r.bioguide_id) ?? null }) }));
const where = (t) => { const x = seatOf(t); return `${x.state} ${x.role}${x.district != null ? ` ${x.district}` : ""}`; };
console.log(`congress: ${current.size} current (tracked states)`);
for (const { r, left } of leaving) console.log(left ? `  - left: ${r.state} ${r.full_name} (${r.role}) on ${left.day}: ${left.why}` : `  ? ${r.state} ${r.full_name} (${r.role}): missing from the current file, no second word yet, kept`);
for (const { m, t } of newcomers) console.log(`  + new: ${nameOf(m)} (${where(t)}, from ${t.start})`);
for (const { m, t } of back) console.log(`  + back: ${nameOf(m)} (${where(t)}, from ${t.start})`);
for (const { r, t } of moved) console.log(`  ⇢ ${r.full_name}: ${r.role} ${r.district ?? ""} → ${where(t)}, from ${t.start}`);
for (const { r, t } of redistricted) console.log(`  ↦ ${r.full_name}: district ${r.district} → ${t.district}`);
for (const { r, bio, m } of renamed) console.log(`  ✎ ${bio} (${r.state} ${r.role} ${r.district ?? ""}): ${r.full_name} → ${nameOf(m)}`);
if (plan.held) console.log(`  held: ${plan.early.length} people would leave before their term ends (over ${MAX_EARLY})`);

let changed = 0, failed = 0;
const errors = [];
const attempt = async (who, fn) => { try { await fn(); changed++; } catch (e) { failed++; if (errors.length < 5) errors.push(`${who}: ${e.message}`); } };
const write = async (id, patch) => { const { error: e } = await sb.from("legislators").update({ ...patch, last_synced_at: new Date().toISOString() }).eq("id", id); if (e) throw e; };
const note = (r, line) => [r.verified_sources_md, `- ${line} (unitedstates/congress-legislators, sync-congress-roster-diff ${today}).`].filter(Boolean).join("\n");
if (!DRY) {
  if (plan.held) {
    await telemetry("error", `held: ${plan.early.length} departures before the term's end exceeds ${MAX_EARLY}`);
    throw new Error("too many departures, held for review");
  }
  // Names first: a record under the wrong name would be taken for that person below.
  for (const { r, bio, m } of renamed) await attempt(bio, () => write(r.id, { full_name: nameOf(m), verified_sources_md: note(r, `Name corrected from "${r.full_name}": ${bio} is ${nameOf(m)}`) }));
  for (const { r, left } of leaving) if (left) await attempt(r.bioguide_id, () => retire(sb, r.id, { ...left, by: "sync-congress-roster-diff", today }));
  for (const { r, bio, t } of redistricted) await attempt(bio, () => write(r.id, { district: String(t.district), verified_sources_md: note(r, `District ${r.district} → ${t.district} from ${t.start}`) }));
  for (const { bio, m, t } of [...moved, ...back, ...newcomers]) {
    const seat = seatOf(t);
    await attempt(bio, () => seatPerson(sb, {
      state: seat.state, level: "federal", office: seat.role, district: seat.district, name: nameOf(m), names: [nameOf(m), `${m.name.first} ${m.name.last}`],
      ids: { bioguide_id: bio }, party: t.party, phone: t.phone, website: t.url, email: t.contact_form, office_address: t.address,
      start: t.start, end: t.end, source: `unitedstates/congress-legislators (${bio})`, note: `in this seat from ${t.start}`, by: "sync-congress-roster-diff", today,
      since: new Date(Date.now() - 120 * 86_400_000).toISOString(),
    }));
  }
  for (const { r, bio, t } of endFixes) await attempt(bio, () => write(r.id, { term_end_date: t.end }));
  await confirmSeen(sb, ours.filter((r) => r.active && current.has(r.bioguide_id)).map((r) => r.id), "unitedstates/congress-legislators", today);
}
for (const e of errors) console.log(`  ! ${e}`);
const summary = `${DRY ? "DRY " : ""}departed ${leaving.filter((x) => x.left).length} (waiting for a second word ${leaving.filter((x) => !x.left).length}) · new ${newcomers.length} · back ${back.length} · changed seat ${moved.length} · new district ${redistricted.length} · names corrected ${renamed.length} · term-end fixes ${endFixes.length} · applied ${changed} · failed ${failed}`;
console.log(summary);
await telemetry(failed > 0 ? "error" : changed > 0 ? "success" : "empty", summary, changed);
