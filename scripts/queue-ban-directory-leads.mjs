#!/usr/bin/env node
/**
 * queue-ban-directory-leads.mjs — weekly: every place an opponent's local-ban
 * directory lists that we don't know yet becomes a lead for our own sweep.
 *
 * Owner, 2026-11-03: "we can learn a lot from our enemies". Global Kratom
 * Policy Review keeps the longest public list of local bans (327 places on
 * 2026-11-22; we had 64). Nothing here is published: a lead is a
 * locality_intel row with sweep_status 'queued', and sweep-locality-intel.mjs
 * (twice daily, 20 a run, two-source gate) decides what is real. The page's
 * own headline count is kept in telemetry, so the gap is visible over time.
 *
 *   node --env-file=.env.local scripts/queue-ban-directory-leads.mjs [--apply]
 */
import { createClient } from "@supabase/supabase-js";
import { parseDirectory, directoryTotals, leadRow } from "./lib/ban-directory.mjs";

const APPLY = process.argv.includes("--apply");
const URL_ = "https://www.globalkratom.org/bans/";
const UA = "iKratom-RosterCensus/1.0 (+https://www.ikratom.org; support@ikratom.org)";
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const t0 = new Date().toISOString();
const day = t0.slice(0, 10);

async function telemetry(status, notes, added = 0) {
  if (!APPLY) return;
  try {
    await sb.from("scraper_runs").insert({ source: "ban_directory_leads", started_at: t0, finished_at: new Date().toISOString(), status, rows_added: added, notes: notes.slice(0, 500) });
  } catch { /* best-effort */ }
}

let html;
try {
  const r = await fetch(URL_, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  html = await r.text();
} catch (e) {
  console.log(`ban-directory: ${URL_} unreadable (${e.message})`);
  await telemetry("fail", `fetch: ${e.message}`);
  process.exit(0); // a dead lead source must not page the whole weekly chassis
}

const entries = parseDirectory(html);
const totals = directoryTotals(html);
// A page that lists hundreds of places but parses to none is a format change.
if (!entries.length) {
  console.log(`ban-directory: page read but no records parsed (headline ${totals.places ?? "?"}) — format changed?`);
  await telemetry("fail", `parsed 0 records; headline ${totals.places ?? "?"} places`);
  process.exit(0);
}

const known = new Set();
const { data: bills } = await sb.from("bills").select("state, locality").in("scope", ["municipal", "county"]);
for (const b of bills ?? []) known.add(`${b.state}|${String(b.locality).replace(/,\s*[A-Z]{2}$/, "").toLowerCase()}`);
for (let from = 0; ; from += 1000) {
  const { data } = await sb.from("locality_intel").select("state, locality").range(from, from + 999);
  if (!data?.length) break;
  for (const r of data) known.add(`${r.state}|${r.locality.toLowerCase()}`);
  if (data.length < 1000) break;
}
const fresh = entries.filter((e) => !known.has(`${e.state}|${e.locality.toLowerCase()}`));
const rows = [...new Map(fresh.map((e) => [`${e.state}|${e.locality.toLowerCase()}`, leadRow(e, day)])).values()];
console.log(`ban-directory: headline ${totals.places} places / ${totals.states} states · parsed ${entries.length} · new to us ${rows.length}${APPLY ? "" : " [dry-run]"}`);
for (const r of rows.slice(0, 40)) console.log(`  + ${r.state} ${r.locality}`);

let queued = 0;
if (APPLY) {
  for (let i = 0; i < rows.length; i += 100) {
    const { error } = await sb.from("locality_intel").upsert(rows.slice(i, i + 100), { onConflict: "state,locality", ignoreDuplicates: true });
    if (error) console.log(`  ✗ ${error.message}`); else queued += rows.slice(i, i + 100).length;
  }
}
await telemetry(rows.length && !queued ? "fail" : "success",
  `headline ${totals.places} places/${totals.states} states · parsed ${entries.length} · new leads queued ${queued}`, queued);
