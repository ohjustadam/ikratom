#!/usr/bin/env node
/**
 * Hide published intel alerts that repeat a story another alert already carries.
 *
 * WHY: the database refuses a second approved alert only when the headline AND
 * the state match, and the classifier took the state from the outlet. One DEA
 * order reached us through TV stations in seven states and was published 15
 * times (2026-12-07..12). classify-news-policy.mjs now links a new copy to the
 * alert it repeats; this script cleans up what was published before that.
 *
 * Grouping and the choice of the copy to keep live in scripts/lib/repeat-alerts.mjs.
 * Every other copy is set to moderation_status='rejected' with a note naming
 * the kept one. That is reversible: set it back to 'approved'. Each hidden copy
 * gets an admin_audit_log row, and its news_items are pointed at the kept alert.
 *
 * States are not changed. A dry run showed guessing them does harm: "LA County"
 * is Los Angeles, and "Washington" is often a city. Groups whose copies disagree
 * on the state are printed, so a person can check the kept copy.
 *
 *   node --env-file=.env.local scripts/collapse-repeat-alerts.mjs                       # dry run
 *   node --env-file=.env.local scripts/collapse-repeat-alerts.mjs --since 2026-11-01    # dry run, a window
 *   node --env-file=.env.local scripts/collapse-repeat-alerts.mjs --apply --backup <file.json>
 *
 * --apply needs --backup: every row it changes is written there first.
 */
import { createClient } from "@supabase/supabase-js";
import { writeFileSync } from "node:fs";
import { planCollapse } from "./lib/repeat-alerts.mjs";

const args = process.argv.slice(2);
const arg = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
const APPLY = args.includes("--apply");
const BACKUP = arg("--backup");
const SINCE = arg("--since");
const VERBOSE = args.includes("--verbose");
const NEWS_ALERT_KINDS = ["news_break", "bill_event", "fda_action", "dea_action"];
const PAGE = 1000;

if (APPLY && !BACKUP) { console.error("--apply needs --backup <file.json>"); process.exit(1); }
if (SINCE && !/^\d{4}-\d{2}-\d{2}$/.test(SINCE)) { console.error("--since takes YYYY-MM-DD"); process.exit(1); }

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

async function loadApproved() {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    let q = sb.from("policy_alerts")
      .select("id, created_at, kind, title, locality, source_url")
      .eq("moderation_status", "approved")
      .in("kind", NEWS_ALERT_KINDS)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (SINCE) q = q.gte("created_at", SINCE);
    const { data, error } = await q;
    if (error) { console.error("query failed:", error.message); process.exit(1); }
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const alerts = await loadApproved();
const plan = planCollapse(alerts);
const hideCount = plan.reduce((n, p) => n + p.hide.length, 0);
console.log(`\n${APPLY ? "APPLY" : "DRY RUN"}: hide repeated intel alerts${SINCE ? ` since ${SINCE}` : ""}`);
console.log(`${alerts.length} published alert(s) read; ${plural(plan.length, "story", "stories")} published more than once; ${plural(hideCount, "extra copy", "extra copies")} to hide.\n`);

for (const p of [...plan].sort((a, b) => b.hide.length - a.hide.length)) {
  if (!VERBOSE && p.hide.length < 2 && !p.stateInDoubt) continue;
  console.log(`KEEP ${p.keep.id.slice(0, 8)} ${p.keep.locality ?? "-"} ${p.keep.created_at.slice(0, 10)} ${p.keep.title.slice(0, 90)}`);
  for (const h of p.hide) console.log(`  hide ${h.id.slice(0, 8)} ${h.locality ?? "-"} ${h.created_at.slice(0, 10)} ${h.title.slice(0, 90)}`);
}

const doubt = plan.filter((p) => p.stateInDoubt);
if (doubt.length) {
  console.log(`\n${plural(doubt.length, "story's", "stories'")} copies disagree on the state (check the kept one):`);
  for (const p of doubt) console.log(`  ${p.keep.id.slice(0, 8)} kept ${p.keep.locality}; copies say ${p.states.join(", ")}: ${p.keep.title.slice(0, 80)}`);
}

if (!plan.length) process.exit(0);
if (!APPLY) { console.log("\nDry run. Re-run with --apply --backup <file.json> to hide them."); process.exit(0); }

const hideIds = plan.flatMap((p) => p.hide.map((h) => h.id));
const backup = { taken_at: new Date().toISOString(), alerts: [], news_items: [] };
for (let i = 0; i < hideIds.length; i += 200) {
  const ids = hideIds.slice(i, i + 200);
  const { data: a, error: ae } = await sb.from("policy_alerts").select("*").in("id", ids);
  const { data: n, error: ne } = await sb.from("news_items").select("id, policy_alert_id").in("policy_alert_id", ids);
  if (ae || ne) { console.error("backup read failed:", (ae ?? ne).message); process.exit(1); }
  backup.alerts.push(...(a ?? []));
  backup.news_items.push(...(n ?? []));
}
if (backup.alerts.length !== hideIds.length) {
  console.error(`backup holds ${backup.alerts.length} of ${hideIds.length} alerts; stopping before any write`);
  process.exit(1);
}
writeFileSync(BACKUP, JSON.stringify(backup, null, 2));
console.log(`\nBackup: ${backup.alerts.length} alert(s), ${backup.news_items.length} news link(s) → ${BACKUP}`);

const { data: owner } = await sb.from("profiles").select("id").eq("is_owner", true).maybeSingle();
const now = new Date().toISOString();
let hidden = 0, relinked = 0, failed = 0, auditFailed = 0;
for (const p of plan) {
  const note = `Duplicate: already published as "${p.keep.title.slice(0, 160)}"`;
  for (const h of p.hide) {
    const { data, error } = await sb.from("policy_alerts")
      .update({ moderation_status: "rejected", moderation_note: note, moderated_at: now, moderated_by: owner?.id ?? null })
      .eq("id", h.id).eq("moderation_status", "approved").select("id");
    if (error || !data?.length) { failed++; console.log(`  ✗ ${h.id.slice(0, 8)} ${error?.message ?? "no longer approved"}`); continue; }
    hidden++;
    const { data: moved } = await sb.from("news_items").update({ policy_alert_id: p.keep.id }).eq("policy_alert_id", h.id).select("id");
    relinked += moved?.length ?? 0;
    const { error: aErr } = await sb.from("admin_audit_log").insert({
      actor_id: owner?.id ?? null,
      action: "intel_tip_rejected",
      target_type: "policy_alert",
      target_id: h.id,
      details: { note, duplicate_of: p.keep.id, previous_status: "approved", via: "collapse-repeat-alerts" },
    });
    if (aErr) auditFailed++;
  }
}
console.log(`\nHidden ${hidden}, news links moved ${relinked}, failed ${failed}${auditFailed ? `, audit rows failed ${auditFailed}` : ""}.`);
