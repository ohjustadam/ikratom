#!/usr/bin/env node
/**
 * Rotating-campaign expiry janitor (owner timeout model, 2026-06-22).
 *
 * STANDING campaigns (is_standing=true — the per-state evergreens) NEVER expire.
 * ROTATING auto-generated campaigns ride a timer (rule: rotatingEndDecision in
 * scripts/lib/dated-expiry.mjs, owner 2026-12-12): they close at their end
 * date, 90 days after they start; letters in the last 30 days move it out 30
 * days at a time, to at most 180 days. Until 2026-12-12 any letter in 60 days
 * kept one open with no limit, so a PA campaign about an August story was
 * still running in December on a trickle of sends.
 *
 * Scope: rotating campaigns NOT tied to a legislature's bill — pure news/
 * solidarity orphans, plus those linked to a local-ordinance row or a news stub
 * (isRealBill in scripts/lib/dated-expiry.mjs), whose status never updates.
 * Campaigns on a real state/federal bill are governed by that bill's status via
 * cleanup-stale-active-campaigns.mjs; we don't double-judge them here.
 *
 * Two passes (dry-run default; --apply to commit):
 *   1. STAMP — set ends_at = created + 90d on auto_generated, non-standing,
 *      active campaigns missing an ends_at (gives every rotating campaign a
 *      visible timeout date). Not on a real bill's campaign: it lives as long
 *      as its bill. 1b UNSTAMP clears that stamp where an older run put it
 *      (NJ A 1203 and MI HB 4969 read "ended" in August with the bills alive).
 *   2. END DATE — for rotating campaigns (not on a real bill) whose janitor-set
 *      end date is here: extend it one step if letters went out in the last
 *      30 days and it is under 180 days old, otherwise retire it. An end date
 *      a person set is left alone (Pass 5 closes it when it passes). Never
 *      touches is_standing or manual campaigns.
 *   3. RECONCILE — deactivate orphans whose source alerts (policy_alerts.
 *      campaign_id) were ALL rejected by moderation (justification gone),
 *      regardless of age. Engagement guard: keep any that ever had an action.
 *   4. ENDED — deactivate MANUAL (auto_generated=false), non-standing campaigns
 *      whose ends_at has passed. A person set that date, so it is the end. An
 *      auto campaign's ends_at is only the shelf stamp from Pass 1, and a
 *      bill-linked one lives as long as its bill, so neither is touched here.
 *      (2026-10-31: a member found the Massachusetts emergency-ban campaign
 *      still listed as critical two months after the ban took effect.)
 *   5. EVENT OVER — deactivate rotating campaigns (not on a real bill) whose
 *      dated event has passed: the latest occurs_at among their approved
 *      alerts, or an ends_at that came from the event rather than the shelf
 *      stamp. Recent sends do NOT keep them: a letter about a vote that already
 *      happened can't change it. (PJ round 5, 2026-12-06: a May 12 council vote
 *      and a September special session still listed as Critical in December.)
 *      Rule: campaignEventOver in scripts/lib/dated-expiry.mjs.
 *
 *   node --env-file=.env.local scripts/expire-rotating-campaigns.mjs           # dry-run
 *   node --env-file=.env.local scripts/expire-rotating-campaigns.mjs --apply
 */
import { createClient } from "@supabase/supabase-js";
import {
  campaignEventOver, isRealBill, isShelfStamp, rotatingEndDecision, SHELF_DAYS, MAX_LIFE_DAYS, RECENT_SEND_DAYS,
} from "./lib/dated-expiry.mjs";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const t0 = Date.now();
const now = Date.now();
const recentCut = new Date(now - RECENT_SEND_DAYS * 86_400_000).toISOString();

console.log(`${APPLY ? "🔧 APPLY" : "🔍 DRY-RUN"} — rotating-campaign expiry (end date ${SHELF_DAYS}d, letters extend to ${MAX_LIFE_DAYS}d)\n`);

const BILL = "bills:bill_id(scope, title)";

// ── Pass 1: stamp ends_at on rotating campaigns missing one ──────────
const { data: stampRows } = await sb.from("campaigns")
  .select(`id, created_at, ${BILL}`)
  .eq("active", true).eq("auto_generated", true).eq("is_standing", false).is("ends_at", null);
const needStamp = (stampRows ?? []).filter((c) => !isRealBill(c.bills));
console.log(`Pass 1 — stamp ends_at: ${needStamp.length} rotating campaigns missing a timeout date`);
if (APPLY) {
  let stamped = 0;
  for (const c of needStamp ?? []) {
    const ends = new Date(new Date(c.created_at).getTime() + SHELF_DAYS * 86_400_000).toISOString();
    const { error } = await sb.from("campaigns").update({ ends_at: ends }).eq("id", c.id).is("ends_at", null);
    if (!error) stamped++;
  }
  console.log(`  → stamped ${stamped}`);
}

// ── Pass 1b: take the shelf stamp off real bills' campaigns ──────────
const { data: stamped1b } = await sb.from("campaigns")
  .select(`id, slug, created_at, ends_at, ${BILL}`)
  .eq("active", true).eq("auto_generated", true).eq("is_standing", false)
  .not("bill_id", "is", null).not("ends_at", "is", null);
const unstamp = (stamped1b ?? []).filter((c) => isRealBill(c.bills) && isShelfStamp(c.created_at, c.ends_at));
console.log(`\nPass 1b — clear shelf stamps on real bills' campaigns: ${unstamp.length}`);
for (const c of unstamp) console.log(`     ${c.slug} (was ${c.ends_at.slice(0, 10)})`);
let unstamped = 0;
if (APPLY) {
  for (const c of unstamp) {
    const { data, error } = await sb.from("campaigns").update({ ends_at: null }).eq("id", c.id).eq("ends_at", c.ends_at).select("id");
    if (error) console.error(`  ${c.slug}: ${error.message}`);
    unstamped += data?.length ?? 0;
  }
  console.log(`  → cleared ${unstamped}`);
}

// ── Pass 2: end date — extend a busy campaign, retire one whose time is up ──
const { data: dueRows } = await sb.from("campaigns")
  .select(`id, slug, state, title, created_at, ends_at, ${BILL}`)
  .eq("active", true).eq("auto_generated", true).eq("is_standing", false)
  .not("ends_at", "is", null).lte("ends_at", new Date(now + 3 * 86_400_000).toISOString());
const due = (dueRows ?? []).filter((c) => !isRealBill(c.bills) && isShelfStamp(c.created_at, c.ends_at));
console.log(`\nPass 2 — end date due: ${due.length} rotating campaigns at or near their end date`);
// One capped read per campaign: a chunked row read stops at PostgREST's 1000
// rows. A failed read counts as recent letters, which can only extend, never retire.
const plan = [];
for (const c of due) {
  const { data, error } = await sb.from("campaign_actions").select("campaign_id").eq("campaign_id", c.id).gte("sent_at", recentCut).limit(1);
  const sentRecently = !!error || (data?.length ?? 0) > 0;
  plan.push({ c, d: rotatingEndDecision({ createdAt: c.created_at, endsAt: c.ends_at, sentRecently, now }) });
}
const toExtend = plan.filter((p) => p.d.action === "extend");
const toRetire = plan.filter((p) => p.d.action === "retire");
console.log(`  ${toExtend.length} extend (letters in the last ${RECENT_SEND_DAYS}d) · ${toRetire.length} retire`);
for (const { c, d } of [...toExtend, ...toRetire].slice(0, 20)) {
  const what = d.action === "extend" ? `extend to ${d.endsAt.slice(0, 10)}` : d.why === "max" ? `retire (${MAX_LIFE_DAYS} days)` : "retire (no letters)";
  console.log(`     [${c.state ?? "--"}] ${(c.created_at || "").slice(0, 10)} ${(c.title || "").slice(0, 55)} → ${what}`);
}

let retired = 0;
let extended = 0;
if (APPLY) {
  for (const { c, d } of toExtend) {
    const { data } = await sb.from("campaigns").update({ ends_at: d.endsAt }).eq("id", c.id).eq("ends_at", c.ends_at).eq("active", true).select("id");
    extended += data?.length ?? 0;
  }
  for (const { c, d } of toRetire) {
    const why = d.why === "max" ? `open ${MAX_LIFE_DAYS} days, the most a news campaign gets` : `no letters in ${RECENT_SEND_DAYS} days`;
    const { data, error } = await sb.from("campaigns")
      .update({ active: false, review_reason: `auto-retired: end date ${c.ends_at.slice(0, 10)} reached, ${why} (expire-rotating-campaigns)`, reviewed_at: new Date().toISOString() })
      .eq("id", c.id).eq("active", true).eq("is_standing", false).select("id");
    if (error) console.error(`  ${c.slug}: ${error.message}`);
    retired += data?.length ?? 0;
  }
  console.log(`  → extended ${extended} · retired ${retired}`);
}

// ── Pass 3: reconcile orphans whose source alerts were ALL rejected ──
// Fable-flag reconcile (2026-07-02): the auto_campaign_on_alert engine can
// leave an orphan active after ALL its source alerts (linked via
// policy_alerts.campaign_id) were rejected by moderation — the campaign's
// entire justification is gone. Deactivate those, regardless of age. Engagement
// guard: keep any orphan that has EVER had an action (someone cared → let the
// age-based Pass 2 shelf govern it instead of yanking it here).
const { data: liveOrphans } = await sb.from("campaigns")
  .select("id, slug, state, title")
  .eq("active", true).eq("auto_generated", true).eq("is_standing", false).is("bill_id", null);
const orphanIds = (liveOrphans ?? []).map((c) => c.id);
const alertStatusByCamp = new Map();
const everActioned = new Set();
for (let i = 0; i < orphanIds.length; i += 200) {
  const chunk = orphanIds.slice(i, i + 200);
  if (!chunk.length) break;
  const { data: al } = await sb.from("policy_alerts").select("campaign_id, moderation_status").in("campaign_id", chunk);
  for (const a of al ?? []) {
    if (!alertStatusByCamp.has(a.campaign_id)) alertStatusByCamp.set(a.campaign_id, []);
    alertStatusByCamp.get(a.campaign_id).push(a.moderation_status);
  }
  const { data: act } = await sb.from("campaign_actions").select("campaign_id").in("campaign_id", chunk);
  for (const r of act ?? []) everActioned.add(r.campaign_id);
}
const rejectedOrphans = (liveOrphans ?? []).filter((c) => {
  const st = alertStatusByCamp.get(c.id);
  return st && st.length > 0 && st.every((s) => s === "rejected") && !everActioned.has(c.id);
});
console.log(`\nPass 3 — reconcile all-rejected-alert orphans: ${rejectedOrphans.length} (every source alert rejected + 0 actions)`);
for (const c of rejectedOrphans.slice(0, 12)) console.log(`     [${c.state ?? "--"}] ${(c.title || c.slug || "").slice(0, 60)}`);
if (rejectedOrphans.length > 12) console.log(`     … and ${rejectedOrphans.length - 12} more`);

let reconciled = 0;
if (APPLY && rejectedOrphans.length) {
  for (let i = 0; i < rejectedOrphans.length; i += 100) {
    const chunk = rejectedOrphans.slice(i, i + 100).map((c) => c.id);
    const { data, error } = await sb.from("campaigns")
      .update({ active: false, review_reason: "auto-reconciled: all source alerts rejected + 0 actions (expire-rotating-campaigns Pass 3)", reviewed_at: new Date().toISOString() })
      .in("id", chunk).eq("active", true).eq("is_standing", false).is("bill_id", null).select("id");
    if (error) { console.error(`  chunk failed: ${error.message}`); continue; }
    reconciled += data?.length ?? 0;
  }
  console.log(`  → reconciled ${reconciled}`);
}

// ── Pass 4: manual campaigns past the end date their author set ──
const { data: ended } = await sb.from("campaigns")
  .select("id, slug, state, title, ends_at")
  .eq("active", true).eq("auto_generated", false).eq("is_standing", false)
  .lt("ends_at", new Date(now).toISOString());
console.log(`\nPass 4 — manual campaigns past their end date: ${ended?.length ?? 0}`);
for (const c of (ended ?? []).slice(0, 12)) console.log(`     [${c.state ?? "--"}] ${(c.title || c.slug || "").slice(0, 60)} (ended ${c.ends_at.slice(0, 10)})`);

let endedOff = 0;
if (APPLY && ended?.length) {
  const { data, error } = await sb.from("campaigns")
    .update({ active: false, review_reason: "auto-retired: past the end date its author set (expire-rotating-campaigns Pass 4)", reviewed_at: new Date().toISOString() })
    .in("id", ended.map((c) => c.id)).eq("active", true).eq("auto_generated", false).eq("is_standing", false)
    .select("id");
  if (error) console.error(`  Pass 4 failed: ${error.message}`);
  endedOff = data?.length ?? 0;
  console.log(`  → retired ${endedOff}`);
}

// ── Pass 5: rotating campaigns whose dated event is over ─────────────
const { data: liveRows } = await sb.from("campaigns")
  .select(`id, slug, state, title, created_at, ends_at, is_standing, ${BILL}`)
  .eq("active", true).eq("auto_generated", true).eq("is_standing", false);
const rotating = (liveRows ?? []).filter((c) => !isRealBill(c.bills));
const eventsByCamp = new Map();
const rotIds = rotating.map((c) => c.id);
for (let i = 0; i < rotIds.length; i += 200) {
  const chunk = rotIds.slice(i, i + 200);
  const { data: al } = await sb.from("policy_alerts").select("campaign_id, occurs_at")
    .in("campaign_id", chunk).eq("moderation_status", "approved").not("occurs_at", "is", null);
  for (const a of al ?? []) {
    if (!eventsByCamp.has(a.campaign_id)) eventsByCamp.set(a.campaign_id, []);
    eventsByCamp.get(a.campaign_id).push(a.occurs_at);
  }
}
const eventOver = rotating
  .map((c) => ({ c, why: campaignEventOver({ campaign: c, bill: c.bills, eventDates: eventsByCamp.get(c.id) ?? [], now }) }))
  .filter((x) => x.why);
console.log(`\nPass 5 — dated event over: ${eventOver.length}`);
for (const { c, why } of eventOver) {
  // Exact count per campaign: a chunked row read stops at PostgREST's 1000 rows.
  const { count: sends } = await sb.from("campaign_actions").select("id", { count: "exact", head: true }).eq("campaign_id", c.id);
  console.log(`     [${c.state ?? "--"}] ${(c.title || c.slug).slice(0, 60)} (${why.kind} ${why.at.slice(0, 10)}, ${sends ?? "?"} sends)`);
}
let eventOff = 0;
if (APPLY) {
  for (const { c, why } of eventOver) {
    const { data, error } = await sb.from("campaigns")
      .update({ active: false, review_reason: `auto-retired: its dated event is over (${why.kind} ${why.at.slice(0, 10)}) (expire-rotating-campaigns Pass 5)`, reviewed_at: new Date().toISOString() })
      .eq("id", c.id).eq("active", true).eq("is_standing", false).select("id");
    if (error) console.error(`  ${c.slug}: ${error.message}`);
    eventOff += data?.length ?? 0;
  }
  console.log(`  → retired ${eventOff}`);
}

if (APPLY) {
  try {
    await sb.from("scraper_runs").insert({ source: "expire_rotating_campaigns", started_at: new Date(t0).toISOString(), finished_at: new Date().toISOString(),
      status: "success", rows_updated: retired + extended + reconciled + endedOff + eventOff + unstamped, notes: `stamped=${needStamp.length} unstamped=${unstamped} extended=${extended} retired=${retired} reconciled=${reconciled} ended=${endedOff} event_over=${eventOff}` });
  } catch { /* best-effort */ }
} else {
  console.log(`\n(dry-run — re-run with --apply to commit.)`);
}
console.log(`Done in ${((now - t0) / 1000 + (Date.now() - now) / 1000).toFixed(1)}s`);
