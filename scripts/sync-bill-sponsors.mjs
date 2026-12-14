#!/usr/bin/env node
/**
 * Back-fill bill_sponsors via OpenStates.
 *
 * The sync-bills.mjs script pulls bills but throws away the
 * sponsorships array. This script catches them up by re-fetching
 * each active bill's detail with `include=sponsorships` and writing
 * primary + cosponsor rows.
 *
 * Matches each sponsor to a legislator row by openstates_id first
 * (most reliable), then by fuzzy name match within the state's
 * legislators. Sponsors that can't match get sponsor_name_raw set
 * so the data isn't lost — admin can manually link later.
 *
 * Run:
 *   node --env-file=.env.local scripts/sync-bill-sponsors.mjs --state NY
 *   node --env-file=.env.local scripts/sync-bill-sponsors.mjs --state NY --limit 10
 *   node --env-file=.env.local scripts/sync-bill-sponsors.mjs --all
 *   --max-calls N   this run's share of the OpenStates key (default JOB_BUDGETS.sponsors)
 *
 * Budget (2026-12-14, scripts/lib/openstates-budget.mjs): this sync used to
 * re-read every tracked bill every day (~170 calls of the key's 250), though
 * sponsors rarely change. Now it reads only bills that are due — never read,
 * moved since their last read, read OK 14+ days ago, or missed (not found, no
 * sponsors) 7+ days ago — at most JOB_BUDGETS.sponsors a run, paced under the
 * key's burst limit. Local ordinances and other non-legislative identifiers
 * are skipped: OpenStates does not carry them.
 */
import { createClient } from "@supabase/supabase-js";

import { STANCE_VALUES } from "./lib/kratom-stance.mjs";
import {
  createOpenStatesClient, OpenStatesStop, JOB_BUDGETS, dueItems, loadChecks, recordCheck, isLegislativeIdentifier,
} from "./lib/openstates-budget.mjs";
const args = process.argv.slice(2);
const arg = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
const STATE = arg("--state");
const ALL = args.includes("--all");
const LIMIT = parseInt(arg("--limit") ?? "200");
const DRY_RUN = args.includes("--dry-run");
const MAX_CALLS = Number(arg("--max-calls") ?? JOB_BUDGETS.sponsors);
// Wall-clock budget. The GHA job times out at 30 min; OpenStates throttling can
// make each bill burn its full retry budget, so the loop can grind past 30 min
// and get HARD-CANCELLED mid-loop — which skips the scraper_runs telemetry write
// below and makes this source invisible to check-cron-staleness (it was
// classified "never observed" and never paged). Stop cleanly a few minutes
// early so the telemetry insert ALWAYS runs. Override with --max-minutes.
const MAX_MINUTES = parseInt(arg("--max-minutes") ?? "25");
const MAX_RUN_MS = MAX_MINUTES * 60_000;

if (!STATE && !ALL) {
  console.error("Usage: --state <2-letter>  OR  --all  (optional --limit N, --dry-run)");
  process.exit(1);
}

const apiKey = process.env.OPENSTATES_API_KEY;
if (!apiKey) {
  // No key here → skip gracefully (exit 0) so the cron job stays green and
  // the needs: cascade keeps moving. check-cron-staleness catches a prolonged
  // absence (no scraper_runs telemetry gets written).
  console.warn("OPENSTATES_API_KEY not set — skipping sponsor sync (exit 0).");
  process.exit(0);
}

const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SB_URL || !SB_KEY) { console.error("Missing Supabase env"); process.exit(1); }
const sb = createClient(SB_URL, SB_KEY, { auth: { persistSession: false } });
const os = createOpenStatesClient({ apiKey, job: "sponsors", maxCalls: MAX_CALLS });

async function fetchBillDetail(state, billNumber) {
  // We don't store openstates UUIDs, so search by jurisdiction + identifier.
  // The first result is the bill in the current session (sorted by updated_desc).
  const url = new URL("https://v3.openstates.org/bills");
  url.searchParams.set("jurisdiction", state.toLowerCase());
  url.searchParams.set("identifier", billNumber.replace(/\s+/g, "").toUpperCase());
  url.searchParams.set("include", "sponsorships");
  url.searchParams.set("per_page", "5");
  url.searchParams.set("sort", "updated_desc");
  // Throws OpenStatesStop when this job's share is spent or the key refuses.
  const r = await os.get(url.toString());
  if (!r.ok) throw new Error(`OpenStates ${r.status}`);
  return r.data?.results?.[0] ?? null;
}

// Normalize names for fuzzy match: lowercase, strip titles, collapse spaces
function normName(s) {
  if (!s) return "";
  return s.toLowerCase()
    .replace(/\b(senator|representative|rep|sen|mr|mrs|ms|dr|hon)\.?\b/gi, "")
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function loadStateLegislators(state) {
  let all = [];
  for (let from = 0; from < 10000; from += 1000) {
    const { data } = await sb.from("legislators")
      .select("id, full_name, openstates_id, party")
      .eq("state", state)
      .eq("active", true).in("level", ["state", "federal"])
      .range(from, from + 999);
    if (!data || data.length === 0) break;
    all = all.concat(data);
    if (data.length < 1000) break;
  }
  const byOpenstates = new Map();
  const byNorm = new Map();
  for (const r of all) {
    if (r.openstates_id) byOpenstates.set(r.openstates_id, r);
    const n = normName(r.full_name);
    if (n) byNorm.set(n, r);
  }
  return { all, byOpenstates, byNorm };
}

async function processBill(bill, legIndex) {
  const tag = `${bill.state} ${bill.bill_number}`;
  let detail;
  try {
    detail = await fetchBillDetail(bill.state, bill.bill_number);
  } catch (e) {
    if (e instanceof OpenStatesStop) throw e;
    return { bill: tag, status: "fetch-error", error: e.message };
  }
  if (!detail) return { bill: tag, status: "not-found" };
  const sponsorships = detail?.sponsorships ?? [];
  if (sponsorships.length === 0) {
    return { bill: tag, status: "no-sponsors", count: 0 };
  }

  // Wipe existing rows for this bill (idempotent reseed)
  if (!DRY_RUN) {
    await sb.from("bill_sponsors").delete().eq("bill_id", bill.id);
  }

  // Schema (from migration 0032):
  //   name (text NOT NULL), classification (text), party, district
  // Uses the existing columns rather than the ones the failed 0112
  // CREATE TABLE IF NOT EXISTS tried to add.
  let matched = 0, unmatched = 0;
  const rows = [];
  const seen = new Set();
  for (const sp of sponsorships) {
    const osid = sp.person?.id ?? null;
    const rawName = sp.name ?? sp.person?.name ?? null;
    if (!rawName) continue;
    const classification = (sp.primary === true || /primary/i.test(sp.classification ?? ""))
      ? "primary" : "cosponsor";
    // Dedup at script level (unique constraint is on (bill_id, name, classification))
    const dedupeKey = `${rawName}|${classification}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    let legId = null;
    if (osid && legIndex.byOpenstates.has(osid)) {
      legId = legIndex.byOpenstates.get(osid).id;
      matched++;
    } else if (rawName) {
      const cand = legIndex.byNorm.get(normName(rawName));
      if (cand) {
        legId = cand.id;
        matched++;
      } else {
        unmatched++;
      }
    }
    rows.push({
      bill_id: bill.id,
      legislator_id: legId,
      name: rawName,
      classification,
      party: sp.person?.party ?? null,
      district: sp.person?.current_role?.district ?? null,
    });
  }
  if (!DRY_RUN && rows.length > 0) {
    const { error } = await sb.from("bill_sponsors").insert(rows);
    if (error) return { bill: tag, status: "db-error", error: error.message };
  }
  return { bill: tag, status: "ok", total: rows.length, matched, unmatched };
}

// ---------- main ----------
const targets = STATE ? [STATE.toUpperCase()] : null;
let query = sb.from("bills")
  .select("id, state, bill_number, source_url, last_action_at")
  .eq("active", true)
  .in("kratom_relevance", [...STANCE_VALUES])
  .in("scope", ["state", "federal"])
  .order("last_action_at", { ascending: false, nullsFirst: false })
  .limit(LIMIT);
if (targets) query = query.in("state", targets);
const { data: candidates, error: billsErr } = await query;
if (billsErr) { console.error(billsErr.message); process.exit(1); }
const t0 = Date.now();
const checks = await loadChecks(sb, "sponsors");
const legislative = (candidates ?? []).filter((b) => isLegislativeIdentifier(b.bill_number));
// Due first (openstates_checks, job 'sponsors'); the budget decides how many.
const bills = dueItems(legislative, checks, {
  key: (b) => b.id, changedAt: (b) => b.last_action_at, okDays: 14, missDays: 7,
});
console.log(`${candidates?.length ?? 0} tracked bills · ${legislative.length} with a legislative number · ${bills.length} due · ≤${MAX_CALLS} calls`);
async function writeRun(status, notes) {
  if (DRY_RUN) return;
  try {
    await sb.from("scraper_runs").insert({
      source: "sync_bill_sponsors",
      started_at: new Date(t0).toISOString(),
      finished_at: new Date().toISOString(),
      status,
      rows_added: 0,
      notes,
    });
  } catch { /* best-effort */ }
}
if (bills.length === 0) {
  console.log("No bills due.");
  // Still a row: the staleness pager must see the job ran.
  await writeRun("empty", `0 due of ${legislative.length} bills · ${os.summary()}`);
  process.exit(0);
}

// Cache legislator lookups per state
const legCache = new Map();
async function legFor(state) {
  if (!legCache.has(state)) legCache.set(state, await loadStateLegislators(state));
  return legCache.get(state);
}

console.log(`Processing up to ${bills.length} due bills${DRY_RUN ? " [DRY RUN]" : ""}…\n`);
const results = [];
let stoppedEarly = null;
// Each visit's outcome, so the bill is due again at the right time.
const OUTCOME = { ok: "ok", "no-sponsors": "none", "not-found": "not_found" };
for (const b of bills) {
  // Wall-clock guard: bail before the CI hard-timeout so telemetry is written.
  if (Date.now() - t0 > MAX_RUN_MS) {
    stoppedEarly = `${MAX_MINUTES}-min wall clock`;
    console.log(`\n⏱ Reached ${MAX_MINUTES}-min wall-clock budget — stopping early (partial run) so telemetry is recorded before the CI timeout. The rest stay due.`);
    break;
  }
  const legIndex = await legFor(b.state);
  process.stdout.write(`  ${b.state} ${b.bill_number} `);
  let r;
  try {
    r = await processBill(b, legIndex);
  } catch (e) {
    if (!(e instanceof OpenStatesStop)) throw e;
    // The share is spent or the key refused: this bill was not read, so it
    // stays due (no check recorded) and is first in line next run.
    stoppedEarly = e.message;
    console.log(`stopped — ${e.message}`);
    break;
  }
  results.push(r);
  if (!DRY_RUN) await recordCheck(sb, { job: "sponsors", key: b.id, outcome: OUTCOME[r.status] ?? "error", found: r.total ?? 0 });
  if (r.status === "ok") {
    console.log(`✓ ${r.total} sponsors (${r.matched} matched, ${r.unmatched} unmatched)`);
  } else {
    console.log(`${r.status}` + (r.error ? `: ${r.error.slice(0, 60)}` : ""));
  }
}

const elapsed = ((Date.now() - t0) / 1000 / 60).toFixed(1);
const ok = results.filter(r => r.status === "ok").length;
const totalSponsors = results.reduce((s, r) => s + (r.total ?? 0), 0);
const totalMatched = results.reduce((s, r) => s + (r.matched ?? 0), 0);
console.log(`\nDone in ${elapsed} min — ${ok}/${results.length} bills processed, ${totalSponsors} sponsors total (${totalMatched} matched to legislators) · ${os.summary()}`);

if (!DRY_RUN) try {
  await sb.from("scraper_runs").insert({
    source: "sync_bill_sponsors",
    started_at: new Date(t0).toISOString(),
    finished_at: new Date().toISOString(),
    // Reaching the budget with bills still due is a partial run; a refusal
    // from the key itself is too (the reason is in the notes).
    status: stoppedEarly ? "partial" : (ok > 0 ? "success" : "empty"),
    rows_added: totalSponsors,
    notes: `${ok}/${results.length} bills read · ${bills.length} due of ${legislative.length} · ${totalMatched}/${totalSponsors} sponsors matched · ${os.summary()}`
      + (stoppedEarly ? ` · stopped: ${stoppedEarly}` : ""),
  });
} catch { /* best-effort */ }
process.exit(0);
