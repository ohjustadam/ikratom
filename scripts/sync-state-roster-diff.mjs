/**
 * sync-state-roster-diff.mjs — keep every state legislature roster current
 * with no human in the loop (owner: "the most important thing we need to do…
 * we don't want old officials being emailed").
 *
 * The officials-turnover engine, part 5 (private/plans/OFFICIALS_TURNOVER_ELECTIONS_GROUPS.md).
 * Compares our ACTIVE state legislators with the keyless openstates/people
 * roster on the exact `ocd-person` id (never a name guess):
 *
 *   - in openstates' retired/ and not current → we mark them NO LONGER IN
 *     OFFICE (active = false), with their recorded end date. Campaign
 *     targeting already filters on `active`, so nobody emails them again.
 *   - current in openstates and missing from ours → a new member (an
 *     election winner once sworn in, an appointee, a special-election winner)
 *     is added, sourced.
 *   - current in openstates in a DIFFERENT chamber than our record of them → a
 *     member who changed chambers. "We have this id" used to end the matter,
 *     so they were never added to the new seat. They get a record for it
 *     (lib/seat-moves.mjs) when that seat is one short here.
 *   - in neither → reported only (an id change upstream is not a departure).
 *
 * Why not compute end dates: openstates publishes end dates for 6 of 7,346
 * current state roles, and start + term length is wrong for every appointee
 * (see backfill-state-term-dates.mjs). The roster itself is the reliable
 * signal, so this runs weekly, and daily through the post-election
 * swearing-in window.
 *
 * Safety: a state whose departures exceed SUSPICIOUS_SHARE of its roster in
 * one run is reported, not applied (an upstream data accident must not wipe a
 * legislature), and the run alerts via scraper_runs.
 *
 *   node --env-file=.env.local scripts/sync-state-roster-diff.mjs --dry-run
 *   node --env-file=.env.local scripts/sync-state-roster-diff.mjs            # apply
 */
import { createClient } from "@supabase/supabase-js";
import yaml from "js-yaml";
import { PEOPLE_TARBALL, collectFromTarball, toIsoDay, currentRole } from "./lib/openstates-people.mjs";
import { normalizeDistrict, samePerson, nearlySamePerson } from "./lib/term-calendar.mjs";
import { foldInto, seatPerson } from "./lib/seat-moves.mjs";
import { confirmSeen } from "./lib/official-due.mjs";

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const t0 = Date.now();
const today = new Date().toISOString().slice(0, 10);
const SUSPICIOUS_SHARE = 0.4;

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

// data/us/ in the same repo is the US CONGRESS: exclude it (see backfill-state-term-dates.mjs).
const PATH_RE = /(?:^|\/)data\/(?!us\/)([a-z]{2})\/(legislature|retired)\/[^/]+\.ya?ml$/i;
const ROLE_TYPES = new Set(["upper", "lower", "legislature"]);
const ROLE_MAP = { upper: "state_senate", lower: "state_house", legislature: "state_senate" };

async function telemetry(status, notes, rows = 0) {
  try {
    await sb.from("scraper_runs").insert({
      source: "state_roster_diff", started_at: new Date(t0).toISOString(), finished_at: new Date().toISOString(),
      status, rows_updated: rows, notes: String(notes).slice(0, 500),
    });
  } catch { /* best-effort */ }
}

console.log("state roster diff: downloading openstates/people…");
let files;
try {
  files = await collectFromTarball(PEOPLE_TARBALL, PATH_RE);
} catch (e) {
  await telemetry("error", `tarball: ${e.message}`);
  throw e;
}

const current = new Map(); // ocd id -> { state, doc, role }
const retired = new Map(); // ocd id -> { state, doc, end }
for (const [path, text] of files) {
  const m = PATH_RE.exec(path);
  if (!m) continue;
  let doc;
  try { doc = yaml.load(text); } catch { continue; }
  if (!doc?.id) continue;
  const state = m[1].toUpperCase();
  if (m[2].toLowerCase() === "legislature") {
    const role = currentRole(doc, ROLE_TYPES, today);
    if (role) current.set(doc.id, { state, doc, role });
  } else {
    const ends = (doc.roles ?? []).filter((r) => ROLE_TYPES.has(String(r?.type ?? "").toLowerCase())).map((r) => toIsoDay(r.end_date)).filter(Boolean).sort();
    retired.set(doc.id, { state, doc, end: ends[ends.length - 1] ?? null });
  }
}
console.log(`openstates: ${current.size} current, ${retired.size} retired`);

// Ours: every state legislator with an openstates id. Page with .order(), or
// pages overlap (memory: supabase-postgrest-1000-row-cap).
const ours = [];
for (let from = 0; ; from += 1000) {
  const { data, error } = await sb.from("legislators")
    .select("id, openstates_id, full_name, state, role, district, active, term_start_date")
    .eq("level", "state").in("role", ["state_senate", "state_house"]).or("active.eq.true,openstates_id.not.is.null")
    .order("id").range(from, from + 999);
  if (error) { await telemetry("error", `read: ${error.message}`); throw error; }
  ours.push(...(data ?? []));
  if (!data || data.length < 1000) break;
}
const oursByOcd = new Map(ours.filter((r) => r.openstates_id).map((r) => [r.openstates_id, r]));
const activeByState = new Map();
for (const r of ours) if (r.active && r.openstates_id) activeByState.set(r.state, (activeByState.get(r.state) ?? 0) + 1);

// openstates also covers territories (PR) that we don't track; only add
// members of jurisdictions in our states table.
const { data: stateRows } = await sb.from("states").select("abbr");
const tracked = new Set((stateRows ?? []).map((s) => s.abbr));

// Someone who came back after openstates' end date (their chamber lists them again) has not departed.
const cameBack = (r) => { const end = retired.get(r.openstates_id)?.end; return Boolean(end && r.term_start_date && r.term_start_date >= end); };
const departed = ours.filter((r) => r.active && r.openstates_id && !current.has(r.openstates_id) && retired.has(r.openstates_id) && !cameBack(r));
const orphans = ours.filter((r) => r.active && r.openstates_id && !current.has(r.openstates_id) && !retired.has(r.openstates_id));
const newcomers = [...current.entries()].filter(([ocd, c]) => !oursByOcd.has(ocd) && tracked.has(c.state));

// Changed chambers. Only when the new seat is one short here: turnover-swap
// fills a seat that is changing hands, and openstates can lag the chamber.
const dkey = (d) => normalizeDistrict(d) ?? String(d ?? "").toLowerCase();
const seatKey = (state, role, district) => `${state}|${role}|${dkey(district)}`;
const roleOf = (c) => ROLE_MAP[String(c.role.type).toLowerCase()] ?? "state_house";
const size = new Map(), filled = new Map();
for (const c of current.values()) { const k = seatKey(c.state, roleOf(c), c.role.district); size.set(k, (size.get(k) ?? 0) + 1); }
for (const r of ours) if (r.active) { const k = seatKey(r.state, r.role, r.district); filled.set(k, (filled.get(k) ?? 0) + 1); }
const switched = [...current.entries()].filter(([ocd, c]) => {
  const mine = oursByOcd.get(ocd), k = seatKey(c.state, roleOf(c), c.role.district);
  return mine && tracked.has(c.state) && mine.role !== roleOf(c) && (filled.get(k) ?? 0) < size.get(k);
});

// Already two records of one person in one seat: turnover-swap added "Phil
// Seagraves" from the results, and openstates' "Phil Segraves" came after.
// Same seat, one of them without an openstates id, one more of us than the
// seat holds, and a spelling or an initial openstates itself records for them.
// (Arkansas' Brian and Kara Armas share a seat number and a surname: two people.)
const leavingIds = new Set(departed.map((r) => r.id));
const bySeat = new Map();
for (const r of ours) if (r.active && !leavingIds.has(r.id)) { const k = seatKey(r.state, r.role, r.district); (bySeat.get(k) ?? bySeat.set(k, []).get(k)).push(r); }
const words = (n) => String(n ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, "").split(/[^a-z'-]+/).filter(Boolean);
const alike = (name, doc) => {
  if (samePerson(name, doc.name) || nearlySamePerson(name, doc.name)) return true;
  const [mine, theirs] = [words(name), words(doc.name)];
  return mine.at(-1) === theirs.at(-1) && (doc.other_names ?? []).some((o) => { const w = words(o?.name); return w.length > 1 && w.at(-1) === mine.at(-1) && w[0][0] === mine[0][0] && w[0][0] !== theirs[0][0]; });
};
const doubles = [];
for (const [k, list] of bySeat) {
  if (!size.has(k) || list.length <= size.get(k)) continue;
  for (const a of list.filter((r) => !r.openstates_id)) {
    const b = list.filter((r) => r.openstates_id && current.has(r.openstates_id) && alike(a.full_name, current.get(r.openstates_id).doc));
    if (b.length === 1 && doubles.length < 20) doubles.push({ drop: b[0], keep: a, k });
  }
}
// A seat already full here takes nobody new from openstates: one of the two is
// wrong, and the chamber's own list decides (check-official-rosters).
const full = (c) => { const k = seatKey(c.state, roleOf(c), c.role.district); return (bySeat.get(k)?.length ?? 0) >= size.get(k); };

// Per-state sanity cap on departures.
const departByState = new Map();
for (const r of departed) departByState.set(r.state, [...(departByState.get(r.state) ?? []), r]);
const held = new Set();
for (const [st, list] of departByState) {
  if (list.length / Math.max(1, activeByState.get(st) ?? 0) > SUSPICIOUS_SHARE) held.add(st);
}

console.log(`departed: ${departed.length} (held for review in: ${[...held].join(", ") || "none"}) · new: ${newcomers.length} · changed chambers: ${switched.length} · orphans: ${orphans.length}`);
for (const r of departed.slice(0, 25)) console.log(`  - leaving: ${r.state} ${r.full_name} (end ${retired.get(r.openstates_id).end ?? "?"})${held.has(r.state) ? " [HELD]" : ""}`);
for (const [, c] of newcomers.slice(0, 25)) console.log(`  + new: ${c.state} ${c.doc.name} (${c.role.type} ${c.role.district}, from ${toIsoDay(c.role.start_date) ?? "?"})`);

for (const d of doubles) console.log(`  ⊕ one person twice: ${d.k} ${d.drop.full_name} is our ${d.keep.full_name}`);
for (const [, c] of newcomers.filter(([, c]) => full(c))) console.log(`  = ${c.state} ${roleOf(c)} ${c.role.district}: openstates has ${c.doc.name}, our seat is full (${bySeat.get(seatKey(c.state, roleOf(c), c.role.district)).map((r) => r.full_name).join(", ")})`);
for (const [ocd, c] of switched) console.log(`  ⇄ changed chambers: ${c.state} ${c.doc.name} ${oursByOcd.get(ocd).role} ${oursByOcd.get(ocd).district} → ${roleOf(c)} ${c.role.district}`);

let deactivated = 0, added = 0, linked = 0, moved = 0, folded = 0, failed = 0;
const errors = [];
if (!DRY) {
  for (const r of departed) {
    if (held.has(r.state)) continue;
    const end = retired.get(r.openstates_id).end;
    const { error } = await sb.from("legislators").update({
      active: false,
      ...(end ? { term_end_date: end } : {}),
      last_synced_at: new Date().toISOString(),
    }).eq("id", r.id).eq("active", true);
    if (error) failed++; else deactivated++;
  }
  for (const d of doubles) {
    try { await foldInto(sb, { drop: d.drop.id, keep: d.keep.id, why: `openstates/people lists one person in that seat (${d.drop.openstates_id})`, by: "sync-state-roster-diff", today }); folded++; } catch (e) { failed++; if (errors.length < 5) errors.push(`${d.drop.full_name}: ${e.message}`); }
  }
  // A newcomer may already be on our roster WITHOUT an openstates id (added by
  // hand or another sync). Same state + same name means skip, never duplicate.
  const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z]/g, "");
  const { data: noId } = await sb.from("legislators").select("id, state, role, district, full_name, email, phone, party, verified_sources_md")
    .eq("level", "state").eq("active", true).is("openstates_id", null).limit(5000);
  const existingNames = new Set((noId ?? []).map((r) => `${r.state}|${norm(r.full_name)}`));
  for (const [ocd, c] of switched) {
    const d = c.doc;
    try {
      const got = await seatPerson(sb, {
        state: c.state, office: roleOf(c), district: String(c.role.district), name: d.name, ids: { openstates_id: ocd },
        email: d.email ?? null, phone: (d.offices ?? []).find((o) => o.classification === "capitol")?.voice ?? null, party: null,
        start: toIsoDay(c.role.start_date), end: null, source: `openstates/people (${ocd})`, note: "changed chambers",
        by: "sync-state-roster-diff", today, since: today,
      });
      if (got.how === "moved") moved++;
    } catch (e) { failed++; if (errors.length < 5) errors.push(`${c.state} ${d.name}: ${e.message}`); }
  }
  for (const [ocd, c] of newcomers) {
    const d = c.doc;
    const party = Array.isArray(d.party) ? d.party.find((p) => !p.end_date)?.name ?? d.party[0]?.name : null;
    const office = Array.isArray(d.offices) ? d.offices.find((o) => o.classification === "capitol") ?? d.offices[0] : null;
    // turnover-swap adds a newcomer from the chamber's own member list when
    // openstates/people is behind. Same seat, same person: link that row.
    const role = ROLE_MAP[String(c.role.type).toLowerCase()] ?? "state_house";
    const mine = (noId ?? []).find((r) => r.state === c.state && r.role === role && dkey(r.district) === dkey(c.role.district) && alike(r.full_name, d));
    if (mine) {
      const { error } = await sb.from("legislators").update({
        openstates_id: ocd, email: mine.email ?? d.email ?? null, phone: mine.phone ?? office?.voice ?? null, party: mine.party ?? party,
        last_synced_at: new Date().toISOString(),
        verified_sources_md: [mine.verified_sources_md, `- Linked to openstates/people (${ocd}) by sync-state-roster-diff ${today}.`].filter(Boolean).join("\n"),
      }).eq("id", mine.id).is("openstates_id", null);
      if (error) failed++; else linked++;
      continue;
    }
    if (existingNames.has(`${c.state}|${norm(d.name)}`)) continue;
    if (full(c)) continue;
    const { error } = await sb.from("legislators").insert({
      state: c.state, level: "state", role: ROLE_MAP[String(c.role.type).toLowerCase()] ?? "state_house",
      district: c.role.district != null ? String(c.role.district) : null,
      full_name: d.name, party, email: d.email ?? null, phone: office?.voice ?? null,
      openstates_id: ocd, active: true, term_start_date: toIsoDay(c.role.start_date),
      last_synced_at: new Date().toISOString(),
      verified_sources_md: `- Source: openstates/people (${ocd})\n- Added by sync-state-roster-diff ${today}: a current member not yet on our roster.`,
    });
    if (error) { failed++; if (errors.length < 5) errors.push(`${c.state} ${d.name}: ${error.message}`); } else added++;
  }
}
// Still listed there: good for a check date before the term's end, never past it (official-due.mjs).
if (!DRY) console.log(`  confirmed ${await confirmSeen(sb, ours.filter((r) => r.active && current.has(r.openstates_id)).map((r) => r.id), "openstates/people")} who were due`);
for (const e of errors) console.log(`  ! ${e}`);

const summary = `${DRY ? "DRY " : ""}departed ${departed.length} (applied ${deactivated}, held states: ${[...held].join(",") || "none"}) · new ${newcomers.length} (added ${added}, linked ${linked}) · changed chambers ${switched.length} (moved ${moved}) · second records ${doubles.length} (folded ${folded}) · orphans ${orphans.length} · failed ${failed} · ${Math.round((Date.now() - t0) / 1000)}s`;
console.log(summary);
await telemetry(failed > 0 || held.size > 0 ? "error" : deactivated + added + moved > 0 ? "success" : "empty", summary, deactivated + added + moved);
