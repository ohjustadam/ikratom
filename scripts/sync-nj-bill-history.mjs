#!/usr/bin/env node
/**
 * sync-nj-bill-history.mjs — New Jersey, straight from the legislature, daily
 * (PJ round 6, owner yes 2026-12-11).
 *
 * Why: on 2026-12-10 S2271 ("CJ's Law") passed the Senate Law and Public
 * Safety Committee and members heard nothing. NJ's own free, keyless API had
 * it that day.
 *
 * What it does:
 *   1. AFTER a move. For every active tracked NJ bill, reads
 *      /api/billDetail/billHistory/<BILL>/<SESSION YEAR> and writes any action
 *      we don't have into bill_actions (source 'nj_leg'). The 0076/0196
 *      trigger raises the alert (0351 taught it NJ's wording);
 *      push-critical-alerts tells in-state members through the hourly fan-out.
 *      last_action and status follow; status only ever moves forward
 *      (promoteStatus), so LegiScan and this job can't flip it back and forth.
 *   2. BEFORE a vote. Reads the committee agendas NJ publishes for the next
 *      --days-ahead days (calendarEvents + liveProceedings/billsOnAgenda) and
 *      records each tracked bill on one as a bill_hearing, which raises one
 *      "hearing set" alert (scripts/lib/bill-hearings.mjs).
 *
 * Twins: a bill can have two rows (LegiScan's and OpenStates'). Actions and
 * hearings go on one row per bill, the LegiScan row first, so the trigger
 * fires once; last_action and status are kept on every row.
 *
 * Safety: inserts and forward-only updates; never sends anything itself (the
 * fan-out delivers, honouring opt-outs and mutes); retries each request three
 * times and skips a bill that still fails; writes scraper_runs either way.
 *
 * Run:
 *   node --env-file=.env.local scripts/sync-nj-bill-history.mjs --dry-run
 *   node --env-file=.env.local scripts/sync-nj-bill-history.mjs [--days-ahead 21] [--bill S2271] [--max-minutes 8]
 *   --agenda-from 2026-12-10   read agendas from an earlier day (a check; past hearings never alert)
 */
import { createClient } from "@supabase/supabase-js";
import { billNumberKey } from "./lib/bill-number.mjs";
import { isTrackedRelevance } from "./lib/kratom-stance.mjs";
import {
  NJ_API, njSessionYear, parseNjHistory, latestAction, statusFromHistory, triggerVerdict,
  njMeetings, njAgendaPath, njAgendaBillKeys, njHearing, recordHearings, easternToday, addDays,
  ACTION_RECENCY_DAYS,
} from "./lib/bill-hearings.mjs";

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const arg = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };
const DAYS_AHEAD = Number(arg("--days-ahead") ?? 21);
const ONLY = arg("--bill") ? billNumberKey(arg("--bill")) : null;
const AGENDA_FROM = /^\d{4}-\d{2}-\d{2}$/.test(arg("--agenda-from") ?? "") ? arg("--agenda-from") : null;
const MAX_MS = Number(arg("--max-minutes") ?? 0) > 0 ? Number(arg("--max-minutes")) * 60_000 : Infinity;
const SOURCE = "sync_nj_bill_history";

const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SB_URL || !SB_KEY) { console.error("Missing Supabase env"); process.exit(1); }
const sb = createClient(SB_URL, SB_KEY, { auth: { persistSession: false } });

const t0 = Date.now();
const now = new Date();
const today = easternToday(now);
const session = njSessionYear(now);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stats = { bills: 0, fetched: 0, failed: 0, not_found: 0, new_actions: 0, alerts: 0, updated: 0, meetings: 0, hearings: 0, hearing_alerts: 0, agenda_failed: 0 };

async function record(status, notes) {
  if (DRY) return;
  try {
    await sb.from("scraper_runs").insert({
      source: SOURCE, started_at: new Date(t0).toISOString(), finished_at: new Date().toISOString(),
      status, rows_added: stats.new_actions + stats.hearings, notes: String(notes).slice(0, 500),
    });
  } catch { /* best-effort */ }
}

/** GET JSON with three tries; null after that. */
async function getJson(path) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await fetch(`${NJ_API}/${path}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
      if (r.ok) return await r.json();
      if (r.status < 500 && r.status !== 429) return null;
    } catch { /* retry */ }
    await sleep(1500 * attempt);
  }
  return null;
}

// ── 1. tracked bills, one group per bill number ──────────────────────────
const { data: rows, error } = await sb.from("bills")
  .select("id, state, bill_number, title, active, kratom_relevance, status, last_action, last_action_at, legiscan_bill_id, official_url, source_url")
  .eq("state", "NJ").eq("scope", "state").eq("active", true);
if (error) { console.error("bills query failed:", error.message); await record("error", error.message); process.exit(1); }

const groups = new Map();
for (const b of rows ?? []) {
  const key = billNumberKey(b.bill_number);
  if (ONLY && key !== ONLY) continue;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(b);
}
const rank = (b) => (b.legiscan_bill_id ? 2 : 0) + (isTrackedRelevance(b.kratom_relevance) ? 1 : 0);
for (const g of groups.values()) g.sort((a, b) => rank(b) - rank(a));

const { data: keywords } = await sb.from("bill_action_keywords").select("pattern, severity, active").eq("active", true);
console.log(`NJ bill history${DRY ? " [DRY RUN]" : ""} — session ${session}, ${groups.size} tracked bill(s), agendas through ${addDays(today, DAYS_AHEAD)}`);

// ── 2. history → bill_actions, last_action, status ───────────────────────
for (const [key, group] of groups) {
  if (Date.now() - t0 > MAX_MS) { console.log("time budget reached"); break; }
  stats.bills++;
  const lead = group[0];
  const history = parseNjHistory(await getJson(`billDetail/billHistory/${key}/${session}`));
  await sleep(400);
  if (history === null) { stats.failed++; console.log(`  ✗ ${key}: no answer after 3 tries`); continue; }
  if (history.length === 0) { stats.not_found++; console.log(`  · ${key}: not in the ${session} session`); continue; }
  stats.fetched++;

  const { data: have } = await sb.from("bill_actions").select("action_date, description").eq("bill_id", lead.id);
  const seen = new Set((have ?? []).map((a) => `${a.action_date}|${a.description}`));
  const fresh = history.filter((h) => !seen.has(`${h.date}|${h.description}`));
  const last = latestAction(history);
  console.log(`  ${key} (${lead.kratom_relevance ?? "?"}${group.length > 1 ? `, ${group.length} rows` : ""}): latest ${last.date} "${last.description.slice(0, 70)}"`);
  for (const h of history.filter((x) => x.date >= addDays(today, -21))) {
    const v = triggerVerdict({ bill: lead, action: h, keywords, today });
    console.log(`     ${h.date} ${seen.has(`${h.date}|${h.description}`) ? "stored " : "NEW    "} ${h.description.slice(0, 70)}${v ? `  → trigger: ${v.severity} ("${v.pattern}")` : ""}`);
  }

  if (fresh.length > 0) {
    stats.new_actions += fresh.length;
    stats.alerts += fresh.filter((h) => { const v = triggerVerdict({ bill: lead, action: h, keywords, today }); return v && v.severity !== "watch"; }).length;
    if (!DRY) {
      const { error: insErr } = await sb.from("bill_actions").upsert(
        fresh.map((h) => ({ bill_id: lead.id, action_date: h.date, description: h.description, chamber: /senate/i.test(h.description) ? "Senate" : /assembly/i.test(h.description) ? "Assembly" : null, source: "nj_leg", raw_json: h })),
        { onConflict: "bill_id,action_date,description", ignoreDuplicates: true },
      );
      if (insErr) console.log(`     ✗ bill_actions: ${insErr.message.slice(0, 120)}`);
    }
  }

  // Status follows a move: only a bill that acted in the last three weeks gets
  // a new status here. Re-ranking a bill on a months-old referral would ping
  // its subscribers about news that isn't news.
  const moved = fresh.length > 0 || last.date >= addDays(today, -ACTION_RECENCY_DAYS);
  for (const b of group) {
    const patch = {};
    const sameDay = history.filter((h) => h.date === last.date).map((h) => h.description);
    if (!b.last_action_at || last.date > b.last_action_at || (last.date === b.last_action_at && !sameDay.includes(b.last_action))) {
      patch.last_action = last.description.slice(0, 500);
      patch.last_action_at = last.date;
    }
    const status = moved ? statusFromHistory(history, b.status) : b.status;
    if (status && status !== b.status) patch.status = status;
    if (Object.keys(patch).length === 0) continue;
    stats.updated++;
    console.log(`     ${b.id.slice(0, 8)}: ${Object.entries(patch).map(([k, v]) => `${k} → ${String(v).slice(0, 50)}`).join(", ")}`);
    if (!DRY) {
      const { error: upErr } = await sb.from("bills").update({ ...patch, last_synced_at: new Date().toISOString() }).eq("id", b.id);
      if (upErr) console.log(`     ✗ bill update: ${upErr.message.slice(0, 120)}`);
    }
  }
}

// ── 3. upcoming committee agendas → bill_hearings + alerts ───────────────
const from = AGENDA_FROM && AGENDA_FROM < today ? AGENDA_FROM : today;
const until = addDays(today, DAYS_AHEAD);
const months = new Set([from.slice(0, 7), today.slice(0, 7), until.slice(0, 7)]);
const dates = new Set();
for (const ym of months) {
  const [y, m] = ym.split("-").map(Number);
  const res = await getJson(`calendarEvents/eventTypesbyMonth/${m}/${y}/${session}`);
  if (!Array.isArray(res)) { stats.agenda_failed++; continue; }
  for (const d of (res[0] ?? [])) {
    const p = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(d?.Agenda_Date_for_Query ?? ""));
    const iso = p ? `${p[3]}-${p[1]}-${p[2]}` : null;
    if (iso && iso >= from && iso <= until) dates.add(iso);
  }
}
for (const date of [...dates].sort()) {
  if (Date.now() - t0 > MAX_MS) break;
  const meetings = njMeetings(await getJson(`calendarEvents/selectedDay/${date}`));
  for (const m of meetings) {
    stats.meetings++;
    const agenda = await getJson(`liveProceedings/billsOnAgenda/${njAgendaPath(m)}`);
    await sleep(300);
    if (!Array.isArray(agenda)) { stats.agenda_failed++; continue; }
    const hits = new Set(agenda.flatMap(njAgendaBillKeys).filter((k) => groups.has(k)));
    for (const k of hits) {
      const bill = groups.get(k)[0];
      const r = await recordHearings(sb, { bill, hearings: [njHearing(m)], source: "nj_leg", dry: DRY, now });
      stats.hearings += r.added;
      stats.hearing_alerts += r.alerted;
      for (const l of r.lines) console.log(`  ${l}`);
      if (r.seen && !r.added) console.log(`  hearing ${k} ${date} ${m.Code_Description}: already recorded`);
    }
  }
}

// ── 4. telemetry ─────────────────────────────────────────────────────────
const notes = `${stats.bills} bills · ${stats.fetched} read · ${stats.failed} failed · ${stats.not_found} not in session · ` +
  `${stats.new_actions} new actions (${stats.alerts} alerting) · ${stats.updated} rows updated · ` +
  `${stats.meetings} meetings read · ${stats.hearings} hearings (${stats.hearing_alerts} alerted) · ${stats.agenda_failed} agenda reads failed`;
console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s — ${notes}`);
const status = stats.fetched === 0 && stats.bills > 0 ? "error"
  : stats.failed > 0 || stats.agenda_failed > 0 ? "partial"
  : stats.new_actions + stats.hearings + stats.updated > 0 ? "success" : "empty";
await record(status, notes);
process.exit(0);
