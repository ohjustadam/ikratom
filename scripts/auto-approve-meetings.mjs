#!/usr/bin/env node
/**
 * auto-approve-meetings.mjs — apply the admin auto-approval policy.
 *
 * AI-seeded municipal_meetings (from extract-news-events.mjs and
 * discover-municipal-meetings.mjs) land as moderation_status =
 * 'pending_review'. This script promotes the high-confidence, sourced
 * ones to 'approved' so they appear on /calendar and fire the 7d/3d/1d
 * reminders — without a manual admin click. Low-confidence or
 * source-less rows stay pending for human review.
 *
 * PROVENANCE GATE (2026-09-17). Confidence alone is not enough: only rows whose
 * confidence was assigned by CODE are eligible — see lib/meeting-autoapprove.mjs
 * for the allowlist and the two non-meetings that made it necessary. News-
 * extracted rows (a model's self-reported number) always wait for a human.
 *
 * The policy is admin-tunable on the site_config singleton (editable
 * from /admin/meetings, no deploy):
 *   - meeting_auto_approve_enabled        (default true)
 *   - meeting_auto_approve_min_confidence (default 0.85)
 *   - meeting_auto_approve_require_source (default true)
 *
 * Every auto-approval writes an admin_audit_log row with actor_id=null
 * (system action) recording the confidence + threshold, so the decision
 * is traceable and an admin can reject anything that slipped through.
 *
 * Only future-dated meetings are eligible (a past meeting auto-approved
 * onto the calendar is noise). Runs hourly after the extractors.
 *
 * Run:
 *   node --env-file=.env.local scripts/auto-approve-meetings.mjs
 *   node --env-file=.env.local scripts/auto-approve-meetings.mjs --dry-run
 */
import { createClient } from "@supabase/supabase-js";
import { VERIFIED_VIA_LIST, isAutoApprovable, CORROBORATED_FLOOR } from "./lib/meeting-autoapprove.mjs";
import { corroboratingWatch } from "./lib/vote-watch.mjs";

const DRY = process.argv.slice(2).includes("--dry-run");

const sb = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } },
);

const t0 = Date.now();
// Declared up front: tag() also runs on the early-exit paths below, and reading a
// not-yet-initialised const there throws even under typeof — inside tag()'s
// try/catch that would silently drop the run's telemetry row.
let heldForHuman = null;

// 1. Read the policy from site_config (singleton row).
const { data: cfg } = await sb
  .from("site_config")
  .select("meeting_auto_approve_enabled, meeting_auto_approve_min_confidence, meeting_auto_approve_require_source")
  .maybeSingle();

const enabled = cfg?.meeting_auto_approve_enabled ?? false;
const minConf = Number(cfg?.meeting_auto_approve_min_confidence ?? 0.85);
const requireSource = cfg?.meeting_auto_approve_require_source ?? true;

console.log(`Auto-approve-meetings${DRY ? " [DRY]" : ""} — enabled=${enabled} minConf=${minConf} requireSource=${requireSource}`);

if (!enabled) {
  console.log("  policy disabled — nothing to do");
  await tag("empty", 0, 0);
  process.exit(0);
}

// 2. Candidate pending meetings: future-dated, confident enough.
let q = sb
  .from("municipal_meetings")
  .select("id, state, locality, body_name, meeting_at, ai_confidence, source_url, discovered_via")
  .eq("moderation_status", "pending_review")
  .gte("meeting_at", new Date().toISOString())
  // Down to the two-source floor: a 0.75 row can publish when a pending vote watch backs it.
  .gte("ai_confidence", Math.min(minConf, CORROBORATED_FLOOR))
  // Provenance filter in the query too, not only in JS: never even fetch a row a
  // model scored for itself.
  .in("discovered_via", VERIFIED_VIA_LIST)
  .order("meeting_at", { ascending: true })
  .limit(200);
const { data: candidates, error } = await q;
if (error) { console.error("query failed:", error.message); await tag("error", 0, 0); process.exit(1); }

// Defense in depth: the same predicate the test suite pins, so the query filter
// and the rule cannot drift apart.
// Before the Vote (0341): pending vote watches are the second source for held rows.
// Missing table or a failed read means no corroboration, never a failed run.
let watches = [];
try {
  const { data, error: wErr } = await sb.from("local_vote_watches")
    .select("id, state, place_key, status, first_seen_at, last_seen_at").eq("status", "pending").limit(500);
  if (!wErr) watches = data ?? [];
} catch { /* optional */ }

const verdicts = (candidates ?? []).map((m) => {
  const watch = corroboratingWatch(m, watches);
  return { m, v: isAutoApprovable(m, { minConf, requireSource, watch }) };
});
const eligible = verdicts.filter((x) => x.v.ok);
const twoSource = eligible.filter((x) => x.v.corroboratedBy).length;
console.log(`  ${candidates?.length ?? 0} verified-provenance pending · ${eligible.length} eligible (${twoSource} by two sources) · ${watches.length} open vote watches`);

// Say out loud what is being held back, so "approved 0" never reads as "nothing
// was waiting" when confident model-scored rows are sitting in the queue.
({ count: heldForHuman } = await sb
  .from("municipal_meetings")
  .select("id", { count: "exact", head: true })
  .eq("moderation_status", "pending_review")
  .gte("meeting_at", new Date().toISOString())
  .gte("ai_confidence", minConf)
  .not("discovered_via", "in", `(${VERIFIED_VIA_LIST.join(",")})`));
if (heldForHuman) console.log(`  ${heldForHuman} confident row(s) held for human review — model-scored provenance`);

let approved = 0;
for (const { m, v } of eligible) {
  const label = `${m.state} ${m.meeting_at?.slice(0, 10)} ${m.body_name ?? m.locality ?? "(event)"} conf=${m.ai_confidence}${v.corroboratedBy ? " + vote watch" : ""}`;
  if (DRY) { console.log(`  would approve: ${label}`); continue; }

  const { error: upErr } = await sb
    .from("municipal_meetings")
    .update({
      moderation_status: "approved",
      moderation_reviewed_at: new Date().toISOString(),
      // moderation_reviewed_by stays null → system action (see audit row)
    })
    .eq("id", m.id)
    .eq("moderation_status", "pending_review"); // guard against races
  if (upErr) { console.log(`  ⚠ approve failed ${m.id.slice(0, 8)}: ${upErr.message?.slice(0, 80)}`); continue; }

  approved++;
  console.log(`  ✓ approved: ${label}`);
  try {
    await sb.from("admin_audit_log").insert({
      actor_id: null,
      action: "municipal_meeting_auto_approved",
      target_type: "policy_alert",
      target_id: m.id,
      details: {
        confidence: m.ai_confidence,
        threshold: minConf,
        require_source: requireSource,
        discovered_via: m.discovered_via,
        state: m.state,
        locality: m.locality,
        meeting_at: m.meeting_at,
        reason: v.reason,
        corroborated_by_watch: v.corroboratedBy ?? null,
      },
    });
  } catch { /* audit is best-effort, never blocks approval */ }
  if (v.corroboratedBy) {
    await sb.from("local_vote_watches").update({ meeting_id: m.id, updated_at: new Date().toISOString() })
      .eq("id", v.corroboratedBy).then(() => {}, () => {});
  }
}

console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s — approved ${approved}/${eligible.length} eligible.`);
await tag(approved > 0 ? "success" : "empty", approved, eligible.length);

async function tag(status, added, processed) {
  if (DRY) return;
  try {
    await sb.from("scraper_runs").insert({
      source: "auto_approve_meetings",
      started_at: new Date(t0).toISOString(),
      finished_at: new Date().toISOString(),
      status,
      rows_added: added,
      rows_updated: processed,
      notes: `enabled=${enabled} minConf=${minConf} requireSource=${requireSource} · approved ${added}/${processed}`
        + (typeof heldForHuman === "number" && heldForHuman > 0 ? ` · ${heldForHuman} held for human (model-scored)` : ""),
    });
  } catch { /* best-effort */ }
}
