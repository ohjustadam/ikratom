#!/usr/bin/env node
/**
 * iKratom — OpenStates committee sync (all 50 + DC).
 *
 * Generalizes scrape-ny-committees.mjs (which hand-scraped
 * nyassembly.gov + nysenate.gov HTML) to every state via OpenStates
 * v3 API. Until this ran, only NY had legislator_committees data
 * populated — leaving the draft-legislator-stance pipeline blind for
 * 49 states.
 *
 * Per state:
 *   1. GET /committees?jurisdiction={state}
 *   2. For each committee → identify kratom-relevance from name
 *   3. For each committee.member → upsert into legislator_committees
 *      with role (chair/vice/member) + is_kratom_relevant flag
 *
 * Kratom-relevant committee patterns (case-insensitive):
 *   Health, Public Health, Medical, Health & Welfare, Health Policy
 *   Judiciary, Criminal Justice, Courts, Public Safety
 *   Codes (NY-specific term for criminal code)
 *   Consumer (Affairs|Protection|Goods)
 *   Drug Policy, Substance Abuse, Narcotics, Controlled Substances
 *   Government Affairs (where pharmacy boards report)
 *   Agriculture (where hemp / cannabis bills live in some states)
 *
 * SOURCE (2026-10-23): the keyless openstates/people repository by default —
 * data/<st>/committees/*.yml, the same records the API serves, with no key and
 * no quota. The API path (250 requests/day per key, spent daily, starving the
 * bill sweeps) stays behind --api as a fallback. Members join on the exact
 * ocd-person id, falling back to an exact full-name match, as before.
 *
 * A MIRROR, NOT A PILE (2026-12-22). This only ever added, so members kept
 * every committee they had left, and 1,929 rows named people out of office.
 * Each state's run now drops its own rows (session "openstates-current") that
 * the source no longer lists, unless that is more than half of what its sitting
 * members have: then the source is mid-change and theirs stay. People out of
 * office always come off.
 *
 * Run:
 *   node --env-file=.env.local scripts/sync-committees-openstates.mjs
 *   node --env-file=.env.local scripts/sync-committees-openstates.mjs --state TX
 *   node --env-file=.env.local scripts/sync-committees-openstates.mjs --priority-only
 *   node --env-file=.env.local scripts/sync-committees-openstates.mjs --dry-run
 *   node --env-file=.env.local scripts/sync-committees-openstates.mjs --api     # the quota'd v3 API
 */
import { createClient } from "@supabase/supabase-js";
import yaml from "js-yaml";
import { PEOPLE_TARBALL, collectFromTarball } from "./lib/openstates-people.mjs";
import { US_STATE_CODES } from "./lib/us-states.mjs";

const args = process.argv.slice(2);
const arg = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
const ONE_STATE = arg("--state");
const PRIORITY_ONLY = args.includes("--priority-only");
// Wall-clock budget: this 51-state loop had NO guard and wrote telemetry only
// after the loop, so a slow OpenStates day → 60/90-min CI cancel → zero
// scraper_runs row → check-cron-staleness stayed blind for ~4.5 days AND the
// dependent stance job cascade-skipped. Stop cleanly before the cap so telemetry
// always lands (uninterrupted-flow hardening 2026-07-06). 0 = unlimited (local).
const MAX_MINUTES = parseInt(arg("--max-minutes") ?? "0");
const MAX_RUN_MS = MAX_MINUTES > 0 ? MAX_MINUTES * 60_000 : Infinity;
const DRY_RUN = args.includes("--dry-run");
const USE_API = args.includes("--api");

const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const OPENSTATES_KEY = process.env.OPENSTATES_API_KEY;
if (!SB_URL || !SB_KEY) { console.error("Missing Supabase env"); process.exit(1); }
if (USE_API && !OPENSTATES_KEY) { console.warn("OPENSTATES_API_KEY not set — skipping committee sync (exit 0)."); process.exit(0); }

const sb = createClient(SB_URL, SB_KEY, { auth: { persistSession: false } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PRIORITY_STATES = ["NY", "FL", "TX", "CA", "OH", "MI", "TN", "MO", "PA", "GA"];
const ALL_STATES = US_STATE_CODES;

// Committee name patterns that imply kratom-relevance.
// Order matters — first match wins (more-specific patterns first).
const KRATOM_RELEVANT_RX = [
  /\b(drug\s+polic|narcot|controlled\s+substance|substance\s+abuse)\b/i,
  /\b(public\s+health|health\s+(and|&)\s+human|health\s+(and|&)\s+welfare|health\s+polic|health\b)/i,
  /\bjudiciar/i,
  /\b(criminal\s+justice|public\s+safety|courts?)\b/i,
  /\bcodes?\b/i,                                                  // NY-style criminal codes committee
  /\bconsumer\s+(affairs|protection|goods|services)\b/i,
  /\b(government\s+(affairs|operations|oversight))\b/i,            // where BoP boards report
  /\b(commerce|business|economic\s+matters)\b/i,                   // where some retail-restriction bills live
];

function isKratomRelevant(name) {
  return KRATOM_RELEVANT_RX.some((rx) => rx.test(name));
}

// OpenStates chamber → our chamber convention
function normalizeChamber(c) {
  if (!c) return null;
  const lower = c.toLowerCase();
  if (lower === "upper" || lower === "senate") return "senate";
  if (lower === "lower" || lower === "house" || lower === "assembly") return "house";
  return null;  // 'legislature' (joint) or unknown — store as null
}

function normalizeRole(r) {
  if (!r) return "member";
  const lower = r.toLowerCase();
  if (lower.includes("chair") && !lower.includes("vice")) return "chair";
  if (lower.includes("vice") || lower.includes("ranking")) return "vice_chair";
  return "member";
}

/** Every state's committees from the keyless repo, in the API's response shape. */
let bulk = null;
async function loadBulk() {
  const RE = /(?:^|\/)data\/(?!us\/)([a-z]{2})\/committees\/[^/]+\.ya?ml$/i;
  const files = await collectFromTarball(PEOPLE_TARBALL, RE);
  const byState = new Map();
  for (const [path, text] of files) {
    let doc;
    try { doc = yaml.load(text); } catch { continue; }
    if (!doc?.name) continue;
    const st = path.match(RE)[1].toUpperCase();
    if (!byState.has(st)) byState.set(st, []);
    byState.get(st).push({
      name: doc.name,
      classification: doc.chamber,
      memberships: (doc.members ?? []).map((m) => ({ person: { id: m.person_id ?? null, name: m.name }, role: m.role })),
    });
  }
  console.log(`openstates/people: ${files.size} committees across ${byState.size} jurisdictions\n`);
  return byState;
}

async function fetchCommittees(stateCode) {
  if (!USE_API) {
    bulk ??= await loadBulk();
    return bulk.get(stateCode) ?? [];
  }
  const out = [];
  const jurisdiction = `ocd-jurisdiction/country:us/state:${stateCode.toLowerCase()}/government`;
  // OpenStates v3 max per_page is 20. include=memberships flag returns
  // the member roster inline so we don't need a per-committee lookup.
  let page = 1;
  while (true) {
    const url = `https://v3.openstates.org/committees?jurisdiction=${encodeURIComponent(jurisdiction)}&include=memberships&page=${page}&per_page=20`;
    const res = await fetch(url, {
      headers: { "X-API-Key": OPENSTATES_KEY },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      throw new Error(`OpenStates ${res.status}: ${(await res.text()).slice(0, 200)}`);
    }
    const data = await res.json();
    const results = data?.results ?? [];
    out.push(...results);
    const totalPages = data?.pagination?.max_page ?? 1;
    if (page >= totalPages) break;
    page++;
    await sleep(1000);   // polite
  }
  return out;
}

/** Remove the memberships this source used to list and no longer does. Rows from other sources are not touched. */
async function dropStale(stateCode, people, rows) {
  const ids = [...people.keys()], left = [];
  let stale = [], had = 0;
  for (let i = 0; i < ids.length; i += 25) {
    const { data, error } = await sb.from("legislator_committees").select("id, legislator_id, committee_name")
      .in("legislator_id", ids.slice(i, i + 25)).eq("session_id", "openstates-current").limit(1000);
    if (error) { console.log(`    ✗ read old memberships: ${error.message?.slice(0, 120)}`); return 0; }
    for (const r of data) {
      if (!people.get(r.legislator_id)) { left.push(r.id); continue; }
      had++;
      if (!rows.has(`${r.legislator_id}|${r.committee_name}`)) stale.push(r.id);
    }
  }
  if (stale.length > had * 0.5) { console.log(`    = ${stateCode}: ${stale.length} of ${had} sitting members' seats would go; kept`); stale = []; }
  stale.push(...left);
  if (DRY_RUN) return stale.length;
  let gone = 0;
  for (let i = 0; i < stale.length; i += 200) {
    const { error } = await sb.from("legislator_committees").delete().in("id", stale.slice(i, i + 200));
    if (error) console.log(`    ✗ drop: ${error.message?.slice(0, 120)}`); else gone += stale.slice(i, i + 200).length;
  }
  return gone;
}

async function syncState(stateCode) {
  process.stdout.write(`[${stateCode}] `);
  let committees;
  try {
    committees = await fetchCommittees(stateCode);
  } catch (e) {
    console.log(`✗ ${e.message?.slice(0, 80)}`);
    return { state: stateCode, status: "error", reason: e.message };
  }
  if (committees.length === 0) {
    console.log("· no committees");
    return { state: stateCode, status: "empty" };
  }

  // Pull legislators in this state so we can match member names → ids
  const { data: legs } = await sb.from("legislators")
    .select("id, full_name, openstates_id, active")
    .eq("state", stateCode).in("level", ["state", "federal"]).order("id").limit(1000);
  const everyone = new Map((legs ?? []).map((l) => [l.id, l.active]));
  // index by openstates id (preferred) AND lowercase full name
  const legByOsId = new Map();
  const legByName = new Map();
  for (const l of (legs ?? []).filter((x) => x.active)) {
    if (l.openstates_id) legByOsId.set(l.openstates_id, l.id);
    if (l.full_name) legByName.set(l.full_name.toLowerCase().trim(), l.id);
  }

  let upserts = 0, kratomCommittees = 0, unmatched = 0;
  // BATCHED (2026-10-05). This used to upsert ONE membership per request: the
  // 2026-10-04 full run made 28,765 requests on its own, three-quarters of the
  // day's API traffic. Rows are collected per state, de-duplicated on the
  // table's unique key (a batch may not touch the same row twice), and written
  // in chunks of 500 — ~60 requests for the whole country. Same rows, same
  // onConflict, same session_id.
  const rows = new Map();
  for (const cm of committees) {
    const name = cm.name;
    const isRelevant = isKratomRelevant(name);
    if (isRelevant) kratomCommittees++;
    const chamber = normalizeChamber(cm.classification);

    for (const m of cm.memberships ?? []) {
      const osPersonId = m?.person?.id;
      const memberName = m?.person?.name;
      // Try openstates id first, fall back to name match
      let legId = osPersonId ? legByOsId.get(osPersonId) : null;
      if (!legId && memberName) {
        legId = legByName.get(memberName.toLowerCase().trim());
      }
      if (!legId) {
        unmatched++;
        continue;
      }
      const committee_name = name.slice(0, 200);
      // Unique constraint on (legislator_id, committee_name, session_id) — a
      // stable session_id so re-runs upsert cleanly.
      rows.set(`${legId}|${committee_name}`, {
        legislator_id: legId,
        committee_name,
        chamber,
        role: normalizeRole(m.role),
        is_kratom_relevant: isRelevant,
        session_id: "openstates-current",
      });
    }
  }
  const batch = [...rows.values()];
  if (DRY_RUN) {
    upserts = batch.length;
  } else {
    for (let i = 0; i < batch.length; i += 500) {
      const chunk = batch.slice(i, i + 500);
      const { error } = await sb.from("legislator_committees").upsert(chunk, {
        onConflict: "legislator_id,committee_name,session_id",
      });
      // Errors are logged so silent failure (the first run's '0 memberships')
      // can't happen again.
      if (error) console.log(`    ✗ upsert chunk ${i / 500 + 1}: ${error.message?.slice(0, 120)}`);
      else upserts += chunk.length;
    }
  }
  const dropped = await dropStale(stateCode, everyone, rows);
  console.log(`✓ ${committees.length} committees (${kratomCommittees} kratom-relevant), ${upserts} memberships, ${unmatched} unmatched, ${dropped} no longer current`);
  return { state: stateCode, status: "ok", dropped, committees: committees.length, kratomCommittees, upserts, unmatched };
}

// ---------- main ----------
const targets = ONE_STATE
  ? [ONE_STATE.toUpperCase()]
  : PRIORITY_ONLY
  ? PRIORITY_STATES
  : ALL_STATES;

console.log(`Syncing committees across ${targets.length} state(s)${DRY_RUN ? " [DRY RUN]" : ""}…\n`);
const t0 = Date.now();
let totalUpserts = 0;
let totalKratomCommittees = 0;
let totalDropped = 0;
let stoppedEarly = false;
const results = [];
for (const s of targets) {
  if (Date.now() - t0 > MAX_RUN_MS) {
    stoppedEarly = true;
    console.log(`\n⏱ Reached ${MAX_MINUTES}-min budget after ${results.length}/${targets.length} states — stopping so telemetry lands before the CI cap.`);
    break;
  }
  const r = await syncState(s);
  results.push(r);
  if (r.status === "ok") {
    totalUpserts += r.upserts ?? 0;
    totalDropped += r.dropped ?? 0;
    totalKratomCommittees += r.kratomCommittees ?? 0;
  }
  if (USE_API) await sleep(1500);  // polite between states
}

const elapsed = ((Date.now() - t0) / 1000 / 60).toFixed(1);
console.log(`\nDone in ${elapsed} min — ${results.length}/${targets.length} states · ${totalUpserts} committee memberships upserted · ${totalKratomCommittees} kratom-relevant committees · ${totalDropped} memberships no longer current.`);

if (!DRY_RUN) try {
  await sb.from("scraper_runs").insert({
    source: "sync_committees_openstates",
    started_at: new Date(t0).toISOString(),
    finished_at: new Date().toISOString(),
    status: stoppedEarly && totalUpserts > 0 ? "partial" : (totalUpserts > 0 ? "success" : "empty"),
    rows_added: totalUpserts,
    notes: `${results.length}/${targets.length} states · ${totalUpserts} memberships · ${totalKratomCommittees} kratom committees · ${totalDropped} no longer current${stoppedEarly ? " · stopped at time budget" : ""}`,
  });
} catch { /* */ }
process.exit(0);
