#!/usr/bin/env node
/**
 * iKratom — State bill tracker via OpenStates /bills.
 *
 * Free tier we already have. Searches each state for kratom-related bills,
 * stores them in the bills table. Replaces the LegiScan dependency for v1
 * (LegiScan would still be a nice upgrade later — better status webhooks).
 *
 * Run with:
 *   node --env-file=.env.local scripts/sync-bills.mjs              # the due states
 *   node --env-file=.env.local scripts/sync-bills.mjs OK            # one state
 *   --max-calls N   this run's share of the OpenStates key (default JOB_BUDGETS.sweep)
 */

import { createClient } from "@supabase/supabase-js";
import { deriveStatusFromAction } from "./lib/bill-status.mjs";
import { US_STATE_CODES } from "./lib/us-states.mjs";
import { existingTwin, progressPatch } from "./lib/bill-twins.mjs";
import {
  createOpenStatesClient, OpenStatesStop, JOB_BUDGETS, SWEEP_QUERY, sweepUrl, sweepSince, dueItems, loadChecks, recordCheck,
} from "./lib/openstates-budget.mjs";

const STATES = US_STATE_CODES;

const apiKey = process.env.OPENSTATES_API_KEY;
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!apiKey) { console.warn("OPENSTATES_API_KEY not set — skipping bill sync (exit 0)."); process.exit(0); }
if (!supabaseUrl || !serviceKey) { console.error("Missing Supabase env"); process.exit(1); }

const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

// ---- OpenStates call budget (2026-12-14, scripts/lib/openstates-budget.mjs) --
// The key allows 250 calls a day, shared with the hearings, vote, sponsor and
// journey jobs. This sweep used to send 4 keyword queries x 51 states (204+
// calls) and read the key's burst refusals as "daily quota gone", so it swept
// 1-3 states a day. Now: one combined query per state, only bills changed
// since that state's last visit (usually one page), states least recently
// swept first, at most JOB_BUDGETS.sweep calls, paced under the burst limit.
const argv = process.argv.slice(2);
const argVal = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : null; };
const MAX_CALLS = Number(argVal("--max-calls") ?? argVal("--max-requests") ?? process.env.OPENSTATES_MAX_REQUESTS ?? JOB_BUDGETS.sweep);
const MAX_PAGES = 5;
const os = createOpenStatesClient({ apiKey, job: "sweep", maxCalls: MAX_CALLS });

async function fetchPage(state, since, page = 1) {
  const r = await os.get(sweepUrl({ state, since, page }));
  if (!r.ok) throw new Error(`OpenStates ${r.status}: ${String(r.data ?? "").slice(0, 200)}`);
  return r.data;
}

/**
 * Score a bill 'kratom_relevance' from the title/abstract:
 *   - "pro" if it explicitly references protective/regulatory framing (KCPA, regulation, age limits)
 *   - "anti" if it bans/schedules/prohibits
 *   - "neutral" if mentioned but unclear
 */
function classify(title, abstract) {
  const text = `${title} ${abstract ?? ""}`.toLowerCase();
  const ban = /\b(ban|prohibit|schedule|criminaliz|controlled substance)\b/.test(text);
  const protect = /\b(protect|regulat|age limit|consumer protection|kcpa|labeling|standards)\b/.test(text);
  const sevenOh = /\b(7-?oh|7-hydroxy|seven hydroxy)\b/.test(text);

  if (ban && !protect) return "anti";
  if (ban && sevenOh) return "anti";  // 7-OH bans = de facto anti even if framed neutrally
  if (protect && !ban) return "pro";
  return "neutral";
}

function statusFromBill(b) {
  // OpenStates statuses are varied; collapse to our schema's stages via the
  // shared derivation (broadly catches enacted/vetoed/dead phrasings — see
  // scripts/lib/bill-status.mjs). The upsert below writes this on every sync,
  // so existing bills get corrected forward, not just freshly-inserted ones.
  return deriveStatusFromAction(b.latest_action_description);
}

async function syncState(state, since) {
  process.stdout.write(`  ${state} (since ${since}): `);
  const all = new Map();

  let page = 1;
  while (true) {
    let data;
    try {
      data = await fetchPage(state, since, page);
    } catch (e) {
      // The budget or the key is not this state's failure: stop the whole run,
      // and this state stays first in line tomorrow (no check is recorded).
      // Partial results for this state are dropped rather than half-written.
      if (e instanceof OpenStatesStop) { console.log(`stopped — ${e.message}`); return { state, count: 0, quota: e.message }; }
      console.log(`FAILED — ${e.message}`);
      return { state, count: 0, error: e.message };
    }
    for (const b of data?.results ?? []) {
      if (!all.has(b.id)) all.set(b.id, b);
    }
    const max = data?.pagination?.max_page ?? 1;
    if (page >= max || page >= MAX_PAGES) break;
    page++;
  }

  if (all.size === 0) {
    console.log("0");
    return { state, count: 0 };
  }

  const cap = (s, n) => (s ? String(s).slice(0, n).trim() || null : null);
  // Two-form committee-name parser. Mirrors src/lib/bill-committee.ts
  // → parseCommitteeFromAction. Inline (not imported) to keep this
  // .mjs self-contained — same pattern as sync-bills-via-legiscan.mjs
  // and scripts/backfill-bill-committees.mjs. See
  // tests/bill-committee.test.ts for fixtures.
  const COMMITTEE_RE_A = /((?:Senate|House|Assembly|Joint)(?:(?!Senate|House|Assembly|Joint)[^.;]){2,80}?Committee)/i;
  const COMMITTEE_RE_B = /(Senate|House|Assembly|Joint)\s+Committee\s+on\s+((?:(?!Senate|House|Assembly|Joint)[^.;,]){2,60}?)(?=\s*[.;,]|$)/i;
  const parseCommittee = (desc) => {
    if (!desc) return null;
    const a = String(desc).match(COMMITTEE_RE_A);
    if (a) {
      const raw = a[1].trim();
      if (raw.length >= 8 && raw.length <= 80) {
        const chamber = /^senate/i.test(raw) ? "senate"
          : /^(house|assembly)/i.test(raw) ? "house"
          : /^joint/i.test(raw) ? "joint" : null;
        return { name: raw, chamber };
      }
    }
    const b = String(desc).match(COMMITTEE_RE_B);
    if (b) {
      const chamberRaw = b[1].trim();
      const body = b[2].trim().replace(/\s+/g, " ");
      if (body.length >= 3 && body.length <= 60) {
        const chamberCanonical = /^senate/i.test(chamberRaw) ? "Senate"
          : /^(house|assembly)/i.test(chamberRaw) ? chamberRaw[0].toUpperCase() + chamberRaw.slice(1).toLowerCase()
          : "Joint";
        const name = `${chamberCanonical} ${body} Committee`;
        if (name.length >= 8 && name.length <= 80) {
          const chamber = /^senate/i.test(chamberRaw) ? "senate"
            : /^(house|assembly)/i.test(chamberRaw) ? "house" : "joint";
          return { name, chamber };
        }
      }
    }
    return null;
  };

  const rows = [];
  for (const b of all.values()) {
    const abstract = b.abstracts?.[0]?.abstract ?? null;
    // The state legislature URL — preferred over OpenStates for "see the
    // official source". Pick the first non-OpenStates source.
    const officialUrl =
      b.sources?.find((s) => s.url && !/openstates\.org/i.test(s.url))?.url ??
      b.sources?.[0]?.url ??
      null;

    // Try to extract current committee from the latest action
    // description. Null when the action doesn't mention a committee
    // (post-committee actions, simple referrals, "Died in Committee"
    // etc.) — UPSERT below preserves whatever value already exists
    // on the bill row in that case (no overwrite to null).
    const parsed = parseCommittee(b.latest_action_description);

    const row = {
      state,
      bill_number: cap(b.identifier, 60) ?? "—",
      title: cap(b.title, 500),
      summary: cap(abstract, 5000),
      status: statusFromBill(b),
      kratom_relevance: classify(b.title, abstract),
      last_action: cap(b.latest_action_description, 500),
      last_action_at: b.latest_action_date ?? null,
      source_url: b.openstates_url ?? null,
      official_url: cap(officialUrl, 1000),
      session_id: cap(b.session ?? null, 40),
      scope: "state",
      active: true,
      last_synced_at: new Date().toISOString(),
    };
    if (parsed) {
      row.current_committee_name = parsed.name;
      row.current_committee_chamber = parsed.chamber;
      row.current_committee_updated_at = b.latest_action_date ?? null;
    }
    rows.push(row);
  }

  // Dedupe by (state, bill_number, session_id) — same bill can match multiple
  // keywords, and Postgres ON CONFLICT can't handle dupes within a single
  // upsert batch. session_id is part of the key so different sessions' reuse of
  // the same number (every biennium has an "SB 433") stays as distinct rows
  // instead of collapsing/overwriting — the Frankenstein-record fix (mig 0243).
  const dedupedMap = new Map();
  for (const r of rows) {
    const key = `${r.state}::${r.bill_number}::${r.session_id ?? ""}`;
    const existing = dedupedMap.get(key);
    if (!existing || (r.summary?.length ?? 0) > (existing.summary?.length ?? 0)) {
      dedupedMap.set(key, r);
    }
  }
  const candidates = Array.from(dedupedMap.values());

  // A bill LegiScan already filed under its own session id ("2250") must not
  // get a second row under OpenStates' label ("222", "2025-2026"): that is how
  // 279 twin pairs formed, and NJ S 2271's twin sat "in committee" after the
  // bill moved (PJ round 6, 2026-12-11). Such a bill only lends its newer
  // progress to the existing row (scripts/lib/bill-twins.mjs).
  const [{ data: existing, error: exErr }, { data: sessions }] = await Promise.all([
    supabase.from("bills").select("id, state, bill_number, session_id, status, last_action_at").eq("state", state).in("scope", ["state", "federal"]),
    supabase.from("legislative_sessions").select("state, legiscan_session_id, session_name, year_start, year_end, special").eq("state", state),
  ]);
  if (exErr) {
    console.log(`DB ERROR — ${exErr.message}`);
    return { state, count: 0, error: exErr.message };
  }
  const deduped = [];
  let routed = 0;
  for (const r of candidates) {
    const twin = existingTwin(r, existing ?? [], sessions ?? []);
    if (!twin) { deduped.push(r); continue; }
    routed++;
    const patch = progressPatch(twin, r);
    if (!patch) continue;
    const { error: upErr } = await supabase.from("bills").update(patch).eq("id", twin.id);
    if (upErr) console.log(`\n    ✗ ${r.bill_number}: ${upErr.message}`);
  }

  // Upsert by (state, bill_number, session_id) — matches the mig-0243 unique
  // index. Bills update over time as they progress, but a new session's bill of
  // the same number lands as its own row.
  const { error } = deduped.length
    ? await supabase.from("bills").upsert(deduped, { onConflict: "state,bill_number,session_id" })
    : { error: null };

  if (error) {
    console.log(`DB ERROR — ${error.message}`);
    return { state, count: 0, error: error.message };
  }
  console.log(`${candidates.length} bill(s)${routed ? ` (${routed} already filed under another session label)` : ""}`);
  return { state, count: candidates.length };
}

// ---------- main ----------
// Positional arg = single state; --max-minutes = wall-clock budget so the CI
// step timeout never kills us mid-loop (uninterrupted-flow hardening 2026-07-05).
const MAX_MINUTES = parseInt(argVal("--max-minutes") ?? "0");
const MAX_RUN_MS = MAX_MINUTES > 0 ? MAX_MINUTES * 60_000 : Infinity;
// Flags that take a value: their value is not a positional state code.
const VALUED = new Set(["--max-minutes", "--max-requests", "--max-calls"]);
const positional = argv.filter((a, i) => !a.startsWith("--") && !VALUED.has(argv[i - 1]));
const onlyState = positional[0]?.toUpperCase();
if (onlyState && !STATES.includes(onlyState)) { console.error(`Unknown state ${onlyState}`); process.exit(1); }

// States least recently swept first (openstates_checks, job 'sweep'). One swept
// in the last 20 hours is skipped, so a same-day rerun spends nothing; a state
// the budget did not reach today is first tomorrow. A named state always runs.
const checks = await loadChecks(supabase, "sweep");
const targets = onlyState
  ? [onlyState]
  : dueItems(STATES, checks, { key: (s) => s, okDays: 20 / 24, missDays: 0 });

console.log(`\nSyncing kratom-related bills for ${targets.length} state(s) via OpenStates (≤${MAX_CALLS} calls)…\n`);
console.log(`Query: ${SWEEP_QUERY}\n`);

const t0 = Date.now();
const summary = [];
let quotaStop = null;
for (const state of targets) {
  if (Date.now() - t0 > MAX_RUN_MS) {
    console.log(`\n⏱ Reached ${MAX_MINUTES}-min wall-clock budget after ${summary.length}/${targets.length} states — stopping early (the rest are first tomorrow).`);
    break;
  }
  const callsBefore = os.stats.calls;
  const r = await syncState(state, sweepSince(checks.get(state)));
  if (r.quota) { quotaStop = r.quota; break; }
  summary.push(r);
  // Only a good visit moves the state's clock: its time is the next updated_since.
  if (!r.error) await recordCheck(supabase, { job: "sweep", key: state, outcome: "ok", calls: os.stats.calls - callsBefore, found: r.count });
}

const total = summary.reduce((a, b) => a + (b.count || 0), 0);
const failed = summary.filter((s) => s.error);
const found = summary.filter((s) => s.count > 0);
const elapsed = ((Date.now() - t0) / 1000 / 60).toFixed(1);
console.log(`\n----------------------------------------`);
console.log(`Done in ${elapsed} min — ${total} bills across ${found.length}/${targets.length} states`);
if (failed.length) console.log(`Failed: ${failed.map((f) => f.state).join(", ")}`);

// Telemetry under a DISTINCT source: this sweep is the ONLY refresher of
// last_action_at for non-LegiScan bills (all NY bills), but the shared
// "openstates" source is kept fresh by sibling scripts — so this sweep could
// die silently forever. Its own name makes the staleness monitor see IT.
try {
  await supabase.from("scraper_runs").insert({
    source: "openstates_bill_sweep",
    started_at: new Date(t0).toISOString(),
    finished_at: new Date().toISOString(),
    // A quota stop is "partial", never "error": the sweep did what the day's
    // quota allowed and the rotation resumes tomorrow. Only real failures are errors.
    status: failed.length && failed.length === summary.length ? "error" : quotaStop ? "partial" : total > 0 ? "success" : "empty",
    rows_updated: total,
    notes: `${summary.length}/${STATES.length} states swept · ${targets.length} due · ${found.length} with changed bills · ${os.summary()}`
      + `${quotaStop ? ` · stopped: ${quotaStop} (the rest are first tomorrow)` : ""}`
      + `${failed.length ? ` · failed: ${failed.map((f) => f.state).join(",").slice(0, 120)}` : ""}`,
  });
} catch { /* best-effort */ }
process.exit(0);
