#!/usr/bin/env node
/**
 * sync-openstates-hearings.mjs — "hearing set" heads-ups for tracked kratom
 * bills in every state, from OpenStates' free events API (PJ round 6
 * follow-up, 2026-12-13).
 *
 * Why: members should hear about a committee hearing on a kratom bill BEFORE
 * the vote. New Jersey's own agendas cover NJ (sync-nj-bill-history.mjs), and
 * LegiScan's getBill calendar covers every state, but it is only read when a
 * bill's change_hash moves, which can be after the hearing. OpenStates lists
 * each state's upcoming committee meetings with the bills on their agendas.
 *
 * What it does, once a day:
 *   1. Picks the states worth a call: the legislature is in session
 *      (legislative_sessions, not sine die) AND it has a tracked bill that can
 *      still be heard (active, anti or pro, not finished, session open).
 *      New Jersey goes last, since its own agendas already cover it.
 *   2. Reads GET /events?jurisdiction=<st>&after=<today ET>&before=<+21 days>
 *      &require_bills=true&include=agenda for each, page by page.
 *   3. Matches agenda bills to tracked bills by number (billMatchKeys) and
 *      records each as a bill_hearing with source 'openstates' through
 *      recordHearings, which raises one approved "hearing set" alert per new
 *      upcoming hearing. push-critical-alerts delivers it through the fan-out.
 *      A hearing NJ or LegiScan already reported is the same dedupe_key, so it
 *      is skipped, never alerted twice.
 *
 * Budget: the OpenStates key allows 250 requests a day, shared with the bill
 * sweep and the vote, sponsor and journey jobs. Every request counts, retries
 * and refusals included. Calls go through scripts/lib/openstates-budget.mjs:
 * paced under the key's burst limit, at most --max-calls (JOB_BUDGETS.hearings),
 * stopped at the first daily-limit answer; states least recently read first.
 * scraper_runs notes carry openstates_calls=.
 *
 * Safety: inserts only; never sends anything itself (the fan-out delivers,
 * honouring opt-outs and mutes); retries a failed request three times, then
 * skips that state; writes scraper_runs either way.
 *
 * Run:
 *   node --env-file=.env.local scripts/sync-openstates-hearings.mjs --dry-run
 *   node --env-file=.env.local scripts/sync-openstates-hearings.mjs [--state NJ] [--days-ahead 21] [--max-calls 50] [--max-minutes 8]
 *   --from 2026-12-09 --until 2026-12-11   read an earlier window (a check; past hearings never alert)
 */
import { createClient } from "@supabase/supabase-js";
import { TRACKED_RELEVANCE } from "./lib/kratom-stance.mjs";
import {
  openStatesEventsUrl, hearingsFromOpenStatesEvents, hearableBill, recordHearings, easternToday, addDays,
} from "./lib/bill-hearings.mjs";
import { createOpenStatesClient, OpenStatesStop, JOB_BUDGETS, dueItems, loadChecks, recordCheck } from "./lib/openstates-budget.mjs";

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const arg = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s ?? "");
const ONLY = /^[A-Za-z]{2}$/.test(arg("--state") ?? "") ? arg("--state").toUpperCase() : null;
const DAYS_AHEAD = Number(arg("--days-ahead") ?? 21);
const MAX_CALLS = Number(arg("--max-calls") ?? JOB_BUDGETS.hearings);
const MAX_PAGES = Number(arg("--max-pages") ?? 3);
const MAX_MS = Number(arg("--max-minutes") ?? 0) > 0 ? Number(arg("--max-minutes")) * 60_000 : Infinity;
const SOURCE = "sync_openstates_hearings";

const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const OS_KEY = process.env.OPENSTATES_API_KEY;
if (!SB_URL || !SB_KEY) { console.error("Missing Supabase env"); process.exit(1); }
const sb = createClient(SB_URL, SB_KEY, { auth: { persistSession: false } });

const t0 = Date.now();
const now = new Date();
const today = easternToday(now);
const from = isDate(arg("--from")) ? arg("--from") : today;
const until = isDate(arg("--until")) ? arg("--until") : addDays(today, DAYS_AHEAD);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stats = { states: 0, read: 0, failed: 0, events: 0, matches: 0, other_session: 0, hearings: 0, alerts: 0 };
let quota = false;

async function record(status, notes) {
  if (DRY) return;
  try {
    await sb.from("scraper_runs").insert({
      source: SOURCE, started_at: new Date(t0).toISOString(), finished_at: new Date().toISOString(),
      status, rows_added: stats.hearings, notes: String(notes).slice(0, 500),
    });
  } catch { /* best-effort */ }
}

if (!OS_KEY) {
  console.log("OPENSTATES_API_KEY not set — skipping");
  await record("error", "OPENSTATES_API_KEY not set · openstates_calls=0");
  process.exit(0);
}

// The shared key's client (scripts/lib/openstates-budget.mjs): paced under the
// burst limit, at most MAX_CALLS, stops at the first daily-limit answer.
const os = createOpenStatesClient({ apiKey: OS_KEY, job: "hearings", maxCalls: MAX_CALLS });

/**
 * One events page. Returns the JSON, or null after three failed tries (the
 * state is skipped). Sets `quota` when the share is spent or the key refuses:
 * every further call would be refused and still counted.
 */
async function getPage(url) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await os.get(url);
      if (r.ok) return r.data;
      if (r.status < 500) { console.log(`  ✗ HTTP ${r.status}: ${String(r.data ?? "").slice(0, 200)}`); return null; }
      console.log(`  · HTTP ${r.status}, try ${attempt}/3`);
      await sleep(2000 * attempt);
    } catch (e) {
      if (e instanceof OpenStatesStop) { quota = true; console.log(`  ✗ stopped: ${e.message}`); return null; }
      console.log(`  · ${String(e?.message ?? e).slice(0, 80)}, try ${attempt}/3`);
      await sleep(2000 * attempt);
    }
  }
  return null;
}

// ── 1. tracked bills that can still be heard, and the states in session ──
const { data: rows, error } = await sb.from("bills")
  .select("id, state, bill_number, title, active, kratom_relevance, status, session_id, session_sine_die, legiscan_bill_id, official_url, source_url")
  .eq("scope", "state").eq("active", true).in("kratom_relevance", [...TRACKED_RELEVANCE]);
if (error) { console.error("bills query failed:", error.message); await record("error", `${error.message} · openstates_calls=0`); process.exit(1); }
const { data: sessions, error: sErr } = await sb.from("legislative_sessions")
  .select("state, legiscan_session_id, session_name, year_start, year_end, sine_die, special");
if (sErr) { console.error("sessions query failed:", sErr.message); await record("error", `${sErr.message} · openstates_calls=0`); process.exit(1); }

const year = Number(today.slice(0, 4));
const inSession = new Set((sessions ?? []).filter((s) => !s.sine_die && Number(s.year_end) >= year).map((s) => s.state));
const byState = new Map();
for (const b of (rows ?? []).filter(hearableBill)) {
  if (!/^[A-Z]{2}$/.test(b.state ?? "")) continue;
  if (!byState.has(b.state)) byState.set(b.state, []);
  byState.get(b.state).push(b);
}
const anti = (st) => byState.get(st).filter((b) => b.kratom_relevance === "anti").length;
// Most anti bills first, so a short budget reads the states where a hearing
// matters most; then the least recently read first (openstates_checks, job
// 'hearings'), so a capped run rotates instead of dropping the same tail, and
// a state read in the last 20 hours waits (a same-day rerun spends nothing).
// NJ last: its own agendas cover it.
const priority = [...byState.keys()]
  .filter((st) => (ONLY ? st === ONLY : inSession.has(st)))
  .sort((a, b) => anti(b) - anti(a) || a.localeCompare(b));
const states = (ONLY ? priority : dueItems(priority, await loadChecks(sb, "hearings"), { key: (s) => s, okDays: 20 / 24, missDays: 20 / 24 }))
  .sort((a, b) => (a === "NJ") - (b === "NJ"));
const notInSession = [...byState.keys()].filter((st) => !inSession.has(st)).sort();

console.log(`OpenStates hearings${DRY ? " [DRY RUN]" : ""} — events ${from} → ${until}, ${states.length} state(s): ${states.join(", ") || "none"}`);
if (notInSession.length && !ONLY) console.log(`  not in session (skipped): ${notInSession.join(", ")}`);

// ── 2. events → hearings for tracked bills ───────────────────────────────
for (const state of states) {
  if (quota || os.stopped || Date.now() - t0 > MAX_MS) break;
  stats.states++;
  const callsBefore = os.stats.calls;
  const events = [];
  let ok = true;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const json = await getPage(openStatesEventsUrl({ state, after: from, before: addDays(until, 1), page }));
    if (!Array.isArray(json?.results)) { ok = page > 1 && !quota; break; }
    events.push(...json.results);
    if (page >= Number(json.pagination?.max_page ?? 1)) break;
  }
  if (!ok && events.length === 0) {
    // A stop is not this state's failure: it stays first in line next run.
    if (quota) { stats.states--; break; }
    stats.failed++;
    console.log(`  ✗ ${state}: skipped`);
    if (!DRY && !ONLY) await recordCheck(sb, { job: "hearings", key: state, outcome: "error", calls: os.stats.calls - callsBefore });
    continue;
  }
  stats.read++;
  if (!DRY && !ONLY) await recordCheck(sb, { job: "hearings", key: state, outcome: "ok", calls: os.stats.calls - callsBefore, found: events.length });
  stats.events += events.length;
  const { matches, skipped } = hearingsFromOpenStatesEvents(events, { state, bills: byState.get(state), sessions });
  console.log(`  ${state}: ${events.length} event(s) with bills, ${matches.length} tracked-bill hearing(s)`);
  for (const s of skipped) {
    stats.other_session++;
    console.log(`     · ${s.identifier} ${s.hearing.date}: session ${s.session ?? "?"} isn't ${state} ${s.bill.bill_number}'s (${s.bill.session_id}), skipped`);
  }
  for (const { bill, hearing, identifier } of matches) {
    stats.matches++;
    console.log(`     ${identifier} → ${bill.bill_number} (${bill.kratom_relevance}) ${hearing.date}${hearing.time_known ? ` ${hearing.starts_at}` : ""} ${hearing.committee}`);
    const r = await recordHearings(sb, { bill, hearings: [hearing], source: "openstates", dry: DRY, now });
    stats.hearings += r.added;
    stats.alerts += r.alerted;
    for (const l of r.lines) console.log(`       ${l}`);
    if (r.seen && !r.added) console.log("       already recorded (another source or an earlier run)");
  }
}

// ── 3. telemetry ─────────────────────────────────────────────────────────
const left = states.length - stats.states;
const stopped = quota ? ` · stopped: ${os.stopped ?? "OpenStates limit"} (${left} state(s) unread)` : left > 0 ? ` · stopped: time cap (${left} state(s) unread)` : "";
const notes = `${stats.read}/${states.length} due states read (${priority.length} in session with a tracked bill) · ${stats.failed} failed · ${stats.events} events · ` +
  `${stats.matches} tracked-bill hearings · ${stats.hearings} new (${stats.alerts} alerted) · ${stats.other_session} other-session skipped` +
  `${stopped} · ${os.summary()}`;
console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s — ${notes}`);
const status = states.length === 0 ? "empty"
  : stats.read === 0 ? "error"
  : stats.failed > 0 || quota || left > 0 ? "partial"
  : stats.hearings > 0 ? "success" : "empty";
await record(status, notes);
process.exit(0);
