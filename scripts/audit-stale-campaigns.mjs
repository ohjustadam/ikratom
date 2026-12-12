#!/usr/bin/env node
/**
 * READ-ONLY audit for V2_KICKOFF §3.A0 — stale campaigns/alerts +
 * per-state status accuracy. No DB writes.
 *
 * v2: also slice the orphaned-auto-campaign bucket by review_state +
 * age, because the first audit pass showed orphans dominate (104 of
 * 105 stale active campaigns) and we need to know whether they're
 * already in pending_review (cleanup-pending-campaigns handles those)
 * or sitting in the active feed.
 *
 *   node --env-file=.env.local scripts/audit-stale-campaigns.mjs
 *   node --env-file=.env.local scripts/audit-stale-campaigns.mjs --months 12
 *   node --env-file=.env.local scripts/audit-stale-campaigns.mjs --json
 *
 * G (PJ round 5, 2026-12-06): every active campaign the list shows as
 * Critical, with whether it should go and why — the same rule the list and
 * expire-rotating-campaigns.mjs use (scripts/lib/dated-expiry.mjs).
 */
import { createClient } from "@supabase/supabase-js";
import { campaignEventOver, campaignHiddenReason } from "./lib/dated-expiry.mjs";

const args = process.argv.slice(2);
const arg = (flag, dflt) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : dflt; };
const MONTHS = parseInt(arg("--months", "12"), 10);
const JSON_OUT = args.includes("--json");
const SAMPLE = 8;

const sb = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } },
);

const now = new Date();
const staleCutoff = new Date(now.getTime() - MONTHS * 30 * 86_400_000).toISOString().slice(0, 10);
const yearAgo = new Date(now.getTime() - 365 * 86_400_000).toISOString().slice(0, 10);

const report = { generatedAt: now.toISOString(), staleCutoffDate: staleCutoff, monthsThreshold: MONTHS, buckets: {} };
function log(...x) { if (!JSON_OUT) console.log(...x); }

const { data: activeCampaigns } = await sb
  .from("campaigns")
  .select("id, slug, title, state, bill_id, auto_generated, is_standing, review_state, created_at, starts_at, ends_at, bills:bill_id(id, bill_number, state, status, active, kratom_relevance, last_action_at, last_synced_at, scope, title)")
  .eq("active", true);
log(`Total active campaigns: ${activeCampaigns.length}`);
report.totalActiveCampaigns = activeCampaigns.length;

const bucketA = activeCampaigns.filter((c) => c.bill_id === null);
const bucketB = activeCampaigns.filter((c) => c.bills && c.bills.active === false);
const TERMINAL = new Set(["dead", "enacted", "vetoed", "failed", "withdrawn"]);
const bucketC = activeCampaigns.filter((c) => c.bills && TERMINAL.has((c.bills.status ?? "").toLowerCase()));
const bucketD = activeCampaigns.filter((c) => c.bills && c.bills.last_action_at && c.bills.last_action_at < staleCutoff && !TERMINAL.has((c.bills.status ?? "").toLowerCase()) && c.bills.active !== false);

report.buckets.A_orphanedNoBillLink = { count: bucketA.length };
report.buckets.B_billInactive = { count: bucketB.length };
report.buckets.C_billTerminalStatus = { count: bucketC.length, sample: bucketC.slice(0, SAMPLE).map((c) => ({ id: c.id, slug: c.slug, state: c.state, bill_number: c.bills?.bill_number, bill_status: c.bills?.status, last_action_at: c.bills?.last_action_at, review_state: c.review_state })) };
report.buckets.D_billActionStale = { count: bucketD.length };

// New: slice bucket A by review_state + age, since orphans dominate.
const ageBuckets = { "0-30d": 0, "30-90d": 0, "90-180d": 0, "180d+": 0 };
const reviewStateCount = {};
for (const c of bucketA) {
  const ageDays = Math.floor((now - new Date(c.created_at)) / 86_400_000);
  const k = ageDays < 30 ? "0-30d" : ageDays < 90 ? "30-90d" : ageDays < 180 ? "90-180d" : "180d+";
  ageBuckets[k]++;
  reviewStateCount[c.review_state ?? "(null)"] = (reviewStateCount[c.review_state ?? "(null)"] ?? 0) + 1;
}
report.buckets.A_byAge = ageBuckets;
report.buckets.A_byReviewState = reviewStateCount;
report.buckets.A_orphanSamples = bucketA.slice(0, SAMPLE).map((c) => ({ id: c.id, state: c.state, auto_generated: c.auto_generated, review_state: c.review_state, ageDays: Math.floor((now - new Date(c.created_at)) / 86_400_000), title: c.title.slice(0, 80) }));

log(`\nA. Orphaned (bill_id null):                 ${bucketA.length}`);
log(`   by age:`, ageBuckets);
log(`   by review_state:`, reviewStateCount);
log(`B. Linked bill active=false:                 ${bucketB.length}`);
log(`C. Linked bill status terminal:              ${bucketC.length}`);
log(`D. Linked bill last action > ${MONTHS}mo old:        ${bucketD.length}`);

// Action-required alerts
const { data: actionAlerts } = await sb
  .from("policy_alerts")
  .select("id, kind, severity, title, locality, bill_id, action_required, campaign_id, expires_at, created_at, moderation_status, bills:bill_id(id, bill_number, status, active, last_action_at)")
  .eq("action_required", true)
  .eq("moderation_status", "approved");
const staleAlerts = (actionAlerts ?? []).filter((a) => {
  if (!a.bills) return a.bill_id !== null;
  if (a.bills.active === false) return true;
  if (TERMINAL.has((a.bills.status ?? "").toLowerCase())) return true;
  if (a.bills.last_action_at && a.bills.last_action_at < staleCutoff) return true;
  return false;
});
report.buckets.E_staleActionRequiredAlerts = { count: staleAlerts.length, ofTotal: actionAlerts?.length ?? 0 };
log(`\nE. Action-required policy_alerts on stale bills: ${staleAlerts.length} of ${actionAlerts?.length ?? 0}`);

// Per-state competing-bill conflation
const { data: stateAntiBills } = await sb
  .from("bills")
  .select("id, state, bill_number, status, active, last_action_at, scope")
  .eq("active", true)
  .eq("kratom_relevance", "anti")
  .neq("status", "dead")
  .gte("last_action_at", yearAgo);
const byState = new Map();
for (const b of stateAntiBills ?? []) { if (!byState.has(b.state)) byState.set(b.state, []); byState.get(b.state).push(b); }
const conflated = [...byState.entries()].filter(([, bills]) => bills.length > 1).map(([state, bills]) => ({ state, bill_count: bills.length }));
conflated.sort((a, b) => b.bill_count - a.bill_count);
report.buckets.F_statesWithCompetingActiveAntiBills = { count: conflated.length, breakdown: conflated };
log(`\nF. States with multiple active anti bills: ${conflated.length}`);
if (!JSON_OUT) for (const s of conflated.slice(0, SAMPLE)) log(`   ${s.state}: ${s.bill_count} active anti bills`);

// G. Critical campaigns: should they go?
const SEV = { critical: 4, alert: 3, watch: 2, routine: 1 };
const sevBy = new Map();
const eventsBy = new Map();
const activeIds = activeCampaigns.map((c) => c.id);
for (let i = 0; i < activeIds.length; i += 200) {
  const { data: al } = await sb.from("policy_alerts").select("campaign_id, severity, occurs_at")
    .in("campaign_id", activeIds.slice(i, i + 200)).eq("moderation_status", "approved");
  for (const a of al ?? []) {
    if ((SEV[a.severity] ?? 0) > (SEV[sevBy.get(a.campaign_id)] ?? 0)) sevBy.set(a.campaign_id, a.severity);
    if (a.occurs_at) eventsBy.set(a.campaign_id, [...(eventsBy.get(a.campaign_id) ?? []), a.occurs_at]);
  }
}
const critical = [];
for (const c of activeCampaigns.filter((x) => sevBy.get(x.id) === "critical")) {
  const args = { campaign: c, bill: c.bills, eventDates: eventsBy.get(c.id) ?? [], now: now.getTime() };
  const retire = campaignEventOver(args);
  const hidden = campaignHiddenReason(args);
  const { count: sends } = await sb.from("campaign_actions").select("id", { count: "exact", head: true }).eq("campaign_id", c.id);
  const { data: last } = await sb.from("campaign_actions").select("sent_at").eq("campaign_id", c.id).order("sent_at", { ascending: false }).limit(1);
  critical.push({
    slug: c.slug, state: c.state, title: c.title.slice(0, 80), sends: sends ?? null, last_send: last?.[0]?.sent_at?.slice(0, 10) ?? null,
    verdict: retire ? "retire" : hidden ? "hide" : "keep",
    reason: retire ? `${retire.kind} ${retire.at.slice(0, 10)}` : hidden ? `${hidden.kind} ${hidden.at.slice(0, 10)}` : "live",
  });
}
report.buckets.G_criticalCampaigns = { count: critical.length, rows: critical };
log(`
G. Critical campaigns: ${critical.length} (retire = janitor Pass 5; hide = off the list, kept for links until quiet)`);
for (const r of critical) log(`   ${r.verdict.padEnd(6)} [${r.state ?? "--"}] ${r.title} — ${r.reason}; ${r.sends ?? "?"} sends, last ${r.last_send ?? "never"}`);

if (JSON_OUT) console.log(JSON.stringify(report, null, 2));
else {
  log("\n━━━ Summary ━━━");
  log(`Stale active campaigns: ${bucketA.length + bucketB.length + bucketC.length + bucketD.length} of ${activeCampaigns.length} (${Math.round(100 * (bucketA.length + bucketB.length + bucketC.length + bucketD.length) / activeCampaigns.length)}%)`);
  log(`Stale action-required alerts: ${staleAlerts.length} of ${actionAlerts?.length ?? 0}`);
  log(`Companion-conflation candidates: ${conflated.length} states`);
  log(`\nREAD-ONLY. No rows modified.`);
}
