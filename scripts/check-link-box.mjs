#!/usr/bin/env node
/**
 * check-link-box.mjs — the Share it box's daily self-check and self-heal
 * (Share it v2, migration 0345; owner ask 2026-11-28).
 *
 * WHY. The smart link box went live on 2026-11-25 and added 0 links, and
 * nothing could say whether that meant nobody tried or every try failed. A
 * member whose link was decided was never told. This job keeps both from going
 * quiet again:
 *
 *   HEAL (link_box_heal): sends any outcome notice a co-sharer missed, prunes
 *     the debug log to 14 days / 5,000 rows and the counters to 400 days, so
 *     the box can never grow the database (free plan: 500 MB).
 *   CHECK (link_box_health + the counters): the member write path still has
 *     its permission and rule, the outcome trigger is on, no tip waits more
 *     than 72 h, errors stay under a quarter of answers, storage stays small.
 *   PAGE: any failed check puts one notice in the owner's inbox (kind
 *     link_box_health, never muted; the hourly fan-out delivers it), linking to
 *     /admin/link-box. One run a day, so at most one page a day.
 *
 * Run:
 *   node --env-file=.env.local scripts/check-link-box.mjs --dry-run
 */
import { createClient } from "@supabase/supabase-js";
import { pathToFileURL } from "node:url";

const DRY = process.argv.includes("--dry-run");
const SOURCE = "check_link_box";
const t0 = Date.now();
let sb = null;

/** Problems in plain words, from the health JSON and two days of counters. */
export function findProblems(h, counts) {
  if (!h) return ["the self-check function did not answer"];
  const out = [];
  if (h.insert_grant_ok !== true || h.insert_policy_ok !== true) out.push("members can no longer send in links (permission or rule missing)");
  if (h.trigger_ok !== true) out.push("the outcome notice trigger is off, so members are not told when their link is decided");
  if (Number(h.missed_notices) > 0) out.push(`${h.missed_notices} members still missed an outcome notice after healing`);
  if (Number(h.oldest_pending_hours) > 72) out.push(`a member's link has waited ${h.oldest_pending_hours} hours for review`);
  if (Number(h.bytes) > 20 * 1024 * 1024) out.push(`the link box uses ${Math.round(Number(h.bytes) / 1048576)} MB`);
  const total = Object.values(counts).reduce((s, n) => s + n, 0);
  const errors = Object.entries(counts).filter(([k]) => /_(error_|ai_fallback)/.test(`_${k}`)).reduce((s, [, n]) => s + n, 0);
  if (total >= 8 && errors / total >= 0.25) out.push(`${errors} of ${total} answers in two days were errors or slow AI readings`);
  return out;
}

async function main() {
  sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  let healed = null;
  if (!DRY) {
    const { data, error } = await sb.rpc("link_box_heal");
    if (error) console.log(`heal failed: ${error.message}`);
    healed = data;
  }
  const { data: health, error: hErr } = await sb.rpc("link_box_health");
  if (hErr) console.log(`health failed: ${hErr.message}`);

  const since = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
  const { data: rows } = await sb.from("link_box_daily").select("outcome, n").gte("day", since).limit(500);
  const counts = {};
  for (const r of rows ?? []) counts[r.outcome] = (counts[r.outcome] ?? 0) + r.n;

  const problems = findProblems(health, counts);
  const total = Object.values(counts).reduce((s, n) => s + n, 0);
  const notes = [
    `${total} answers in 2 days`,
    health ? `${health.pending_tips} waiting, ${health.campaign_requests_open} campaign asks, ${Math.round(Number(health.bytes) / 1024)} KB` : "no health",
    healed ? `healed: ${healed.notified} notices, pruned ${healed.log_pruned} log rows` : null,
    problems.length ? `PROBLEMS: ${problems.join("; ")}` : "all checks pass",
  ].filter(Boolean).join(" · ");
  console.log(notes);

  if (problems.length && !DRY) {
    const { data: owner } = await sb.from("profiles").select("id").eq("is_owner", true).maybeSingle();
    if (owner) {
      await sb.from("notifications").insert({
        user_id: owner.id, kind: "link_box_health", title: "Share it needs a look",
        body: problems.join(". ").slice(0, 400), link: "/admin/link-box",
      });
    }
  }
  if (!DRY) {
    await sb.from("scraper_runs").insert({
      source: SOURCE, started_at: new Date(t0).toISOString(), finished_at: new Date().toISOString(),
      status: problems.length ? "error" : "success", rows_added: healed?.notified ?? 0, rows_updated: total, notes: notes.slice(0, 500),
    });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(async (e) => {
    console.error(e);
    if (!DRY && sb) await sb.from("scraper_runs").insert({ source: SOURCE, started_at: new Date(t0).toISOString(), finished_at: new Date().toISOString(), status: "error", notes: String(e?.message ?? e).slice(0, 300) });
    process.exit(1);
  });
}
