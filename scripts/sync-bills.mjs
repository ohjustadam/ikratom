#!/usr/bin/env node
/**
 * iKratom — State bill tracker via OpenStates /bills.
 *
 * Free tier we already have. Searches each state for kratom-related bills,
 * stores them in the bills table. Replaces the LegiScan dependency for v1
 * (LegiScan would still be a nice upgrade later — better status webhooks).
 *
 * Run with:
 *   node --env-file=.env.local scripts/sync-bills.mjs              # all
 *   node --env-file=.env.local scripts/sync-bills.mjs OK            # one state
 */

import { createClient } from "@supabase/supabase-js";
import { deriveStatusFromAction } from "./lib/bill-status.mjs";
import { US_STATE_CODES } from "./lib/us-states.mjs";
import { existingTwin, progressPatch } from "./lib/bill-twins.mjs";

const STATES = US_STATE_CODES;

const KEYWORDS = ["kratom", "mitragynine", "7-hydroxymitragynine", "7-OH"];

const apiKey = process.env.OPENSTATES_API_KEY;
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!apiKey) { console.warn("OPENSTATES_API_KEY not set — skipping bill sync (exit 0)."); process.exit(0); }
if (!supabaseUrl || !serviceKey) { console.error("Missing Supabase env"); process.exit(1); }

const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- OpenStates request budget (2026-10-03) ---------------------------------
// The key allows ~250 requests/DAY and is shared with the committee, vote and
// journey syncs. This sweep alone needs 4 keywords x 51 states = 204+ requests,
// so it reported "0/51 states synced" as an ERROR for 7 straight days while it
// was really just out of quota. Now: a per-run request cap (states rotate daily,
// so every state is covered every few days), and a persistent 429 is read as
// "today's quota is gone" — stop at once and report partial, not error.
class QuotaExhausted extends Error {}
const MAX_REQUESTS = Number(process.env.OPENSTATES_MAX_REQUESTS || (() => { const i = process.argv.indexOf("--max-requests"); return i >= 0 ? process.argv[i + 1] : 60; })());
let requestsMade = 0;

async function fetchPage(state, query, page = 1, attempt = 0) {
  if (requestsMade >= MAX_REQUESTS) throw new QuotaExhausted(`per-run budget of ${MAX_REQUESTS} requests reached`);
  requestsMade++;
  const url = new URL("https://v3.openstates.org/bills");
  url.searchParams.set("jurisdiction", state.toLowerCase());
  url.searchParams.set("q", query);
  url.searchParams.set("page", String(page));
  url.searchParams.set("per_page", "20");
  url.searchParams.set("sort", "updated_desc");
  // REPEATED params, not a comma list. OpenStates v3 validates each `include`
  // against an enum, so "abstracts,sources" is one invalid member and EVERY
  // request returned 422 — the real reason this sweep failed all 51 states
  // daily (found 2026-10-03; the telemetry blamed the rate limit).
  url.searchParams.append("include", "abstracts");
  url.searchParams.append("include", "sources");

  const res = await fetch(url.toString(), {
    headers: { "X-API-Key": apiKey },
    signal: AbortSignal.timeout(30_000),
  });

  // One short retry rides out a burst limit. A second 429 means the DAILY quota
  // is spent; waiting 30/60/90s per request (the old behaviour) only burned the
  // job's time budget to learn the same thing 200 times.
  if (res.status === 429 && attempt < 1) {
    console.log(`\n    rate limited — waiting 30s once`);
    await sleep(30_000);
    return fetchPage(state, query, page, attempt + 1);
  }
  if (res.status === 429) throw new QuotaExhausted("OpenStates daily quota exhausted (429 after retry)");
  if (!res.ok) throw new Error(`OpenStates ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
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

async function syncState(state) {
  process.stdout.write(`  ${state}: `);
  const all = new Map();

  for (const kw of KEYWORDS) {
    let page = 1;
    while (true) {
      let data;
      try {
        data = await fetchPage(state, kw, page);
      } catch (e) {
        // Quota/budget is not this state's failure: stop the whole run, and let
        // tomorrow's rotation start here. Partial results for this state are
        // dropped rather than half-written.
        if (e instanceof QuotaExhausted) { console.log(`stopped — ${e.message}`); return { state, count: 0, quota: e.message }; }
        console.log(`FAILED — ${e.message}`);
        return { state, count: 0, error: e.message };
      }
      const results = data.results ?? [];
      for (const b of results) {
        if (!all.has(b.id)) all.set(b.id, b);
      }
      const max = data.pagination?.max_page ?? 1;
      if (page >= max) break;
      page++;
      await sleep(1100);
    }
    await sleep(500);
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
const rawArgs = process.argv.slice(2);
const mmIdx = rawArgs.indexOf("--max-minutes");
const MAX_MINUTES = mmIdx >= 0 ? parseInt(rawArgs[mmIdx + 1] ?? "0") : 0;
const MAX_RUN_MS = MAX_MINUTES > 0 ? MAX_MINUTES * 60_000 : Infinity;
// The value-skip must only apply when the flag is present: with mmIdx = -1 the
// old `i !== mmIdx + 1` silently dropped argv[0], so `sync-bills.mjs OK` ran all 51.
const rqIdx = rawArgs.indexOf("--max-requests");
const positional = rawArgs.filter((a, i) => !a.startsWith("--") && (mmIdx < 0 || i !== mmIdx + 1) && (rqIdx < 0 || i !== rqIdx + 1));
const onlyState = positional[0]?.toUpperCase();
let targets = onlyState
  ? STATES.includes(onlyState) ? [onlyState] : (() => { console.error(`Unknown state ${onlyState}`); process.exit(1); })()
  : STATES;
// Rotate the start state by day-of-year: with a wall-clock budget an early
// stop would otherwise starve the SAME alphabetical tail (WV/WI/WY) forever.
// Rotation guarantees every state leads the queue within a ~51-day window.
// Unconditional now that a request budget (not just a time budget) can end the
// run early: without rotation the same alphabetical head would use the quota every day.
if (!onlyState) {
  const dayOfYear = Math.floor((Date.now() - Date.UTC(new Date().getUTCFullYear(), 0, 0)) / 86_400_000);
  const off = dayOfYear % targets.length;
  targets = [...targets.slice(off), ...targets.slice(0, off)];
}

console.log(`\nSyncing kratom-related bills for ${targets.length} state(s) via OpenStates…\n`);
console.log(`Keywords: ${KEYWORDS.join(", ")}\n`);

const t0 = Date.now();
const summary = [];
let quotaStop = null;
for (const state of targets) {
  if (Date.now() - t0 > MAX_RUN_MS) {
    console.log(`\n⏱ Reached ${MAX_MINUTES}-min wall-clock budget after ${summary.length}/${targets.length} states — stopping early (states rotate; tomorrow's run covers the rest).`);
    break;
  }
  const r = await syncState(state);
  if (r.quota) { quotaStop = r.quota; break; }
  summary.push(r);
  await sleep(1500);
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
    notes: `${summary.length}/${targets.length} states checked · ${found.length} with bills · ${requestsMade} requests`
      + `${quotaStop ? ` · stopped: ${quotaStop} (rotation resumes tomorrow)` : ""}`
      + `${failed.length ? ` · failed: ${failed.map((f) => f.state).join(",").slice(0, 120)}` : ""}`,
  });
} catch { /* best-effort */ }
process.exit(0);
