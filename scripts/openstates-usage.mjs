#!/usr/bin/env node
/**
 * openstates-usage.mjs — what each daily job spent of the shared OpenStates
 * key, per UTC day, and what it covered (read-only).
 *
 * Reads scraper_runs for the five jobs that share the key (see
 * scripts/lib/openstates-budget.mjs). Runs from 2026-12-14 on carry
 * openstates_calls=N refused=M in their notes; older runs show "?" calls.
 *
 *   node --env-file=.env.local scripts/openstates-usage.mjs [--days 7]
 */
import { createClient } from "@supabase/supabase-js";
import { JOB_BUDGETS, KEY_DAILY_LIMIT } from "./lib/openstates-budget.mjs";

const i = process.argv.indexOf("--days");
const DAYS = Number(i >= 0 ? process.argv[i + 1] : 7) || 7;
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const JOBS = [
  ["sync_openstates_hearings", "hearings", (n) => n.match(/(\d+)\/(\d+) (?:due )?states read/)?.slice(1, 3).join("/") + " states"],
  ["openstates_bill_sweep", "sweep", (n) => (n.match(/(\d+)\/51 states (?:swept|checked)/)?.[1] ?? "?") + "/51 states"],
  ["openstates", "votes", (n) => `ok=${n.match(/ok=(\d+)/)?.[1] ?? "?"} no-votes=${n.match(/no-votes=(\d+)/)?.[1] ?? "?"}`],
  ["sync_bill_sponsors", "sponsors", (n) => (n.match(/^(\d+\/\d+) bills/)?.[1] ?? "?") + " bills"],
  ["enrich_bill_journey", "journey", (n) => `ok=${n.match(/ok=(\d+)/)?.[1] ?? "?"}`],
];

const since = new Date(Date.now() - DAYS * 86_400_000).toISOString();
const { data, error } = await sb.from("scraper_runs")
  .select("source, started_at, status, notes")
  .in("source", JOBS.map((j) => j[0])).gte("started_at", since).order("started_at");
if (error) { console.error(error.message); process.exit(1); }

const byDay = new Map();
for (const r of data ?? []) {
  const day = r.started_at.slice(0, 10);
  if (!byDay.has(day)) byDay.set(day, []);
  byDay.get(day).push(r);
}
console.log(`OpenStates key: ${KEY_DAILY_LIMIT}/UTC day · shares ${JSON.stringify(JOB_BUDGETS)}\n`);
for (const [day, runs] of byDay) {
  let total = 0, known = true;
  const cells = [];
  for (const [source, job, coverage] of JOBS) {
    const mine = runs.filter((r) => r.source === source);
    if (!mine.length) { cells.push(`${job}: —`); continue; }
    let calls = 0;
    for (const r of mine) {
      const c = /openstates_calls=(\d+)/.exec(r.notes ?? "");
      if (c) calls += Number(c[1]); else known = false;
    }
    total += calls;
    const last = mine[mine.length - 1];
    const refused = mine.reduce((a, r) => a + Number(/refused=(\d+)/.exec(r.notes ?? "")?.[1] ?? 0), 0);
    cells.push(`${job}: ${/openstates_calls=/.test(last.notes ?? "") ? calls : "?"} calls${refused ? ` (${refused} refused)` : ""}, ${coverage(last.notes ?? "")} [${last.status}]`);
  }
  console.log(`${day}  total ${known ? total : `≥${total}`}`);
  for (const c of cells) console.log(`   ${c}`);
}
