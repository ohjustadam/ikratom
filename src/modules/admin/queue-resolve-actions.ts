"use server";

/**
 * In-admin queue resolution — the on-site equivalent of the CLI/cron cleaners,
 * so the whole capability lives in the admin UI (no Claude / CLI dependency).
 *
 * Two modes share ONE analysis + apply core:
 *   - PREVIEW  (analyze* → applyPlan*): propose per-item, admin edits, then apply.
 *   - FULL-AUTO (autoResolveQueue): analyze + immediately apply every CONFIDENT
 *     decision: dedup → supersede, already published → reject, dead/enacted
 *     bill → reject, a high-confidence grounded reject → reject, a confident
 *     approve → approve. Anything uncertain is LEFT for a person
 *     (queue-resolve-policy.ts; until 2026-10-21 uncertain items were rejected,
 *     which buried real ones).
 *
 * Both run in STEPS (2026-12-12). One web fact-check takes 2-20 s and the free
 * search allows about one a minute, so the old single request (up to 40 checks
 * in a row) ran past the host's function timeout and the button just errored.
 * A step now does the instant checks plus whatever fact-checks fit in
 * STEP_BUDGET_MS, and reports what is left; the page calls again with `skip`.
 *
 * Everything reuses the canonical review-transition + intel actions so an auto
 * resolve writes EXACTLY what a manual review writes. Admin-gated + MFA + audit.
 */

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAdminContext, getCreatorContext } from "./actions";
import { requireMfaForMutation } from "./mfa";
import { recordAdminAction } from "@/lib/audit";
import { checkRateLimit } from "@/lib/rate-limit";
import { applyCampaignReviewTransition } from "./campaign-review-shared";
import { approveIntelTip, rejectIntelTip } from "@/modules/alerts/actions";
import { clusterKey, isBillTerminal } from "@/lib/moderation/heuristics";
import { factCheckItem } from "@/lib/moderation/factcheck";
import { autoDecision } from "./queue-resolve-policy";
import type {
  AnalyzeResult, ApplyResult, Decision, KeptItem, PlanItem, ProposedAction, QueueKind,
} from "./queue-resolve-types";

const PREVIEW_AI_CAP = 15; // fact-checks per step at most, preview
const AUTO_AI_CAP = 40; // and full-auto (the time budget usually stops it first)
const STEP_BUDGET_MS = 15_000; // no new fact-check starts after this
const STEPS_PER_HOUR = 120; // one resolve is ~1 step per item checked
const UUID_RE = /^[0-9a-f-]{36}$/i;
const PLACE_RE = /^([A-Z]{2}|FED)$/;
const band = (n: number): PlanItem["confidence"] => (n >= 0.75 ? "high" : n >= 0.45 ? "medium" : "low");
const billStatusOf = (bills: unknown): string | null => {
  const b = Array.isArray(bills) ? bills[0] : bills;
  return (b as { status?: string | null } | null)?.status ?? null;
};
const dispToAction = (d: "approve" | "reject" | "unsure"): ProposedAction =>
  d === "approve" ? "approve" : d === "reject" ? "reject" : "keep";

type Step = { skip: Set<string>; aiCap: number; deadline: number };
type Plan = { items: PlanItem[]; remaining: number; waitMs: number };

function cleanSkip(skip: unknown): Set<string> {
  return new Set((Array.isArray(skip) ? skip : []).filter((s): s is string => typeof s === "string" && UUID_RE.test(s)).slice(0, 500));
}

/** Fact-check items in order until the cap, the time budget or the AI's minute limit stops it. */
async function checkSome<T extends { id: string }>(
  rows: T[], step: Step, check: (r: T) => Promise<PlanItem & { retryAfterMs?: number }>,
): Promise<Plan> {
  const items: PlanItem[] = [];
  let waitMs = 0;
  let done = 0;
  for (const r of rows) {
    if (done >= step.aiCap || Date.now() > step.deadline) break;
    const { retryAfterMs, ...item } = await check(r);
    if (retryAfterMs) { waitMs = retryAfterMs; break; }
    items.push(item);
    done++;
  }
  return { items, remaining: rows.length - done, waitMs };
}

// ── Plan builders (no auth; callers gate) ──────────────────────────────────

async function buildCampaignPlan(sb: SupabaseClient, step: Step): Promise<Plan> {
  const [{ data }, { data: live }] = await Promise.all([
    sb.from("campaigns")
      .select("id,title,state,bill_id,blurb,created_at,bills(status)")
      .eq("review_state", "pending_review")
      // A link-box draft waits for a person; "Auto-resolve all" leaves it (mig 0335).
      .eq("hold_for_person", false)
      .order("created_at", { ascending: false })
      .limit(200),
    // Campaigns already running: a pending copy of one of these is a duplicate.
    sb.from("campaigns").select("id,title,state").eq("active", true).eq("auto_generated", true).eq("is_standing", false).limit(500),
  ]);
  const liveByKey = new Map<string, { id: string; title: string }>();
  for (const c of live ?? []) liveByKey.set(clusterKey(c.state, c.title), c);
  const seen = new Map<string, string>();
  const items: PlanItem[] = [];
  const needAI: NonNullable<typeof data> = [];
  for (const r of data ?? []) {
    const key = clusterKey(r.state, r.title);
    const running = liveByKey.get(key);
    const twin = seen.get(key);
    if (!twin) seen.set(key, r.title);
    if (step.skip.has(r.id)) continue;
    if (running) {
      items.push({ id: r.id, title: r.title, subtitle: `${r.state || "FED"} · already running`, action: "supersede", reason: `Duplicate of the running campaign "${running.title}"`, confidence: "high", source: "duplicate", supersededBy: running.id });
      continue;
    }
    if (twin) {
      items.push({ id: r.id, title: r.title, subtitle: `${r.state || "FED"} · duplicate`, action: "supersede", reason: `Duplicate of "${twin}" (same event/state)`, confidence: "high", source: "duplicate" });
      continue;
    }
    const status = billStatusOf(r.bills);
    if (r.bill_id && isBillTerminal(status)) {
      items.push({ id: r.id, title: r.title, subtitle: `${r.state || "FED"} · bill ${status}`, action: "reject", reason: `Linked bill is ${status} — constituent action no longer applies`, confidence: "high", source: "bill-status" });
      continue;
    }
    needAI.push(r);
  }
  const ai = await checkSome(needAI, step, async (r) => {
    const v = await factCheckItem("campaign", r.title, r.state, { summary: r.blurb });
    return { id: r.id, title: r.title, subtitle: `${r.state || "FED"}`, action: dispToAction(v.disposition), reason: v.reason, confidence: band(v.confidence), source: "ai", retryAfterMs: v.retryAfterMs };
  });
  return { items: [...items, ...ai.items], remaining: ai.remaining, waitMs: ai.waitMs };
}

async function buildIntelPlan(sb: SupabaseClient, step: Step): Promise<Plan> {
  const { data } = await sb
    .from("policy_alerts")
    .select("id,title,locality,kind,body,source_url,created_at,dedupe_key")
    .eq("moderation_status", "pending")
    .order("created_at", { ascending: false })
    .limit(200);
  const rows = data ?? [];
  // The same story already published can never be approved again (one approved
  // row per duplicate key, ux_policy_alerts_dedupe_approved).
  const keys = [...new Set(rows.map((r) => r.dedupe_key).filter((k): k is string => !!k))];
  const published = new Map<string, string>();
  if (keys.length) {
    const { data: pub } = await sb.from("policy_alerts").select("dedupe_key,title").eq("moderation_status", "approved").in("dedupe_key", keys);
    for (const p of pub ?? []) if (p.dedupe_key) published.set(p.dedupe_key, p.title);
  }
  const seen = new Map<string, string>();
  const items: PlanItem[] = [];
  const needAI: typeof rows = [];
  for (const r of rows) {
    const key = clusterKey(r.locality, r.title);
    const twin = seen.get(key);
    if (!twin) seen.set(key, r.title);
    if (step.skip.has(r.id)) continue;
    const pub = r.dedupe_key ? published.get(r.dedupe_key) : undefined;
    if (pub) {
      items.push({ id: r.id, title: r.title, subtitle: `${r.locality} · already published`, action: "reject", reason: `Already published as "${pub}"`, confidence: "high", source: "published" });
      continue;
    }
    if (twin) {
      items.push({ id: r.id, title: r.title, subtitle: `${r.locality} · duplicate`, action: "reject", reason: `Duplicate of "${twin}" (same story)`, confidence: "high", source: "duplicate" });
      continue;
    }
    needAI.push(r);
  }
  const ai = await checkSome(needAI, step, async (r) => {
    const v = await factCheckItem("intel", r.title, r.locality, { summary: r.body, sourceUrl: r.source_url });
    const moved = v.location && PLACE_RE.test(v.location) && v.location !== r.locality ? v.location : undefined;
    return {
      id: r.id, title: r.title, subtitle: moved ? `${r.locality} → ${moved}` : `${r.locality}`,
      action: dispToAction(v.disposition), reason: v.reason, confidence: band(v.confidence), source: "ai",
      locality: moved, retryAfterMs: v.retryAfterMs,
    };
  });
  return { items: [...items, ...ai.items], remaining: ai.remaining, waitMs: ai.waitMs };
}

// ── Decision appliers (caller already auth+MFA'd) ──────────────────────────

function sanitize(decisions: Decision[]): Decision[] {
  return (decisions ?? []).filter(
    (d) => typeof d?.id === "string" && UUID_RE.test(d.id) && ["approve", "reject", "supersede"].includes(d.action),
  ).slice(0, 500).map((d) => ({
    id: d.id, action: d.action, reason: d.reason,
    supersededBy: typeof d.supersededBy === "string" && UUID_RE.test(d.supersededBy) ? d.supersededBy : undefined,
    locality: typeof d.locality === "string" && PLACE_RE.test(d.locality) ? d.locality : undefined,
  }));
}

async function applyCampaignDecisions(sb: SupabaseClient, reviewerId: string, ds: Decision[]) {
  let approved = 0, rejected = 0, superseded = 0;
  const approveIds = ds.filter((d) => d.action === "approve").map((d) => d.id);
  if (approveIds.length) {
    // suppressNotify: a bulk/auto resolve must NOT fire a notification per
    // approved campaign (that's the spam). Deliberate single approves still notify.
    const r = await applyCampaignReviewTransition(sb, { ids: approveIds, action: "approve", reviewerId, suppressNotify: true });
    if (!r.error) { approved = r.affected; for (const id of approveIds) await recordAdminAction({ action: "campaign_review_approved", targetType: "campaign", targetId: id, details: { via: "auto-resolve", notify: false } }); }
  }
  for (const d of ds.filter((d) => d.action === "reject")) {
    const r = await applyCampaignReviewTransition(sb, { ids: [d.id], action: "reject", reviewerId, reason: (d.reason || "Auto-resolve").slice(0, 500) });
    if (!r.error && r.affected) { rejected++; await recordAdminAction({ action: "campaign_review_rejected", targetType: "campaign", targetId: d.id, details: { reason: d.reason, via: "auto-resolve" } }); }
  }
  for (const d of ds.filter((d) => d.action === "supersede")) {
    const r = await applyCampaignReviewTransition(sb, { ids: [d.id], action: "supersede", reviewerId, reason: (d.reason || "Duplicate").slice(0, 500), supersededBy: d.supersededBy ?? null });
    if (!r.error && r.affected) { superseded++; await recordAdminAction({ action: "campaign_bulk_supersede", targetType: "campaign", targetId: d.id, details: { reason: d.reason, superseded_by: d.supersededBy ?? null, via: "auto-resolve" } }); }
  }
  return { approved, rejected, superseded };
}

async function applyIntelDecisions(ds: Decision[]) {
  let approved = 0, rejected = 0;
  for (const d of ds) {
    if (d.action === "approve") {
      // suppressPush: publish to /pulse but don't let push-critical-alerts blast
      // it — a bulk resolve shouldn't spam. Deliberate single approves still push.
      const r = await approveIntelTip({ alertId: d.id, actionRequired: false, suppressPush: true, note: (d.reason || "Auto-resolve: verified news").slice(0, 500), ...(d.locality ? { locality: d.locality } : {}) });
      if ("error" in r) continue;
      // Already published: approve closed this copy as a duplicate instead.
      if ("closedAsDuplicate" in r && r.closedAsDuplicate) rejected++; else approved++;
    } else {
      const r = await rejectIntelTip({ alertId: d.id, note: (d.reason || "Auto-resolve: not actionable").slice(0, 500) });
      if (!("error" in r)) rejected++;
    }
  }
  return { approved, rejected, superseded: 0 };
}

// ── Public server actions ──────────────────────────────────────────────────

const stepFor = (skip: unknown, aiCap: number): Step => ({ skip: cleanSkip(skip), aiCap, deadline: Date.now() + STEP_BUDGET_MS });

export async function analyzeCampaignQueue(skip: string[] = []): Promise<AnalyzeResult> {
  const ctx = await getAdminContext({ require: "moderate_intel_queue" });
  if (!ctx.ok) return { ok: false, error: "Admin only." };
  if (!(await checkRateLimit(`queue-analyze:camp:${ctx.userId}`, STEPS_PER_HOUR, 3600))) return { ok: false, error: "Rate limit reached — try again in a bit." };
  const sb = await createClient();
  return { ok: true, ...(await buildCampaignPlan(sb, stepFor(skip, PREVIEW_AI_CAP))) };
}

export async function analyzeIntelQueue(skip: string[] = []): Promise<AnalyzeResult> {
  const ctx = await getAdminContext({ require: "moderate_intel_queue" });
  if (!ctx.ok) return { ok: false, error: "Admin only." };
  if (!(await checkRateLimit(`queue-analyze:intel:${ctx.userId}`, STEPS_PER_HOUR, 3600))) return { ok: false, error: "Rate limit reached — try again in a bit." };
  const sb = await createClient();
  return { ok: true, ...(await buildIntelPlan(sb, stepFor(skip, PREVIEW_AI_CAP))) };
}

export async function applyCampaignQueuePlan(decisions: Decision[]): Promise<ApplyResult> {
  const ctx = await getCreatorContext({ require: "moderate_intel_queue" });
  if (!ctx.ok) return { ok: false, error: "Admin or leader only." };
  const mfaErr = requireMfaForMutation(ctx); if (mfaErr) return { ok: false, error: mfaErr };
  const ds = sanitize(decisions);
  if (!ds.length) return { ok: false, error: "No changes to apply." };
  if (ds.some((d) => d.action === "approve") && !ctx.isAdmin && !ctx.isOwner) return { ok: false, error: "Only an admin can approve campaigns for publication." };
  const sb = await createClient();
  const r = await applyCampaignDecisions(sb, ctx.userId, ds);
  revalidatePath("/admin/campaigns/pending"); revalidatePath("/admin/moderation");
  return { ok: true, ...r };
}

export async function applyIntelQueuePlan(decisions: Decision[]): Promise<ApplyResult> {
  const ctx = await getAdminContext({ require: "moderate_intel_queue" });
  if (!ctx.ok) return { ok: false, error: "Admin only." };
  const mfaErr = requireMfaForMutation(ctx); if (mfaErr) return { ok: false, error: mfaErr };
  const ds = sanitize(decisions);
  if (!ds.length) return { ok: false, error: "No changes to apply." };
  const r = await applyIntelDecisions(ds);
  revalidatePath("/admin/intel-queue"); revalidatePath("/admin/moderation");
  return { ok: true, ...r };
}

/**
 * One step of FULL AUTO: analyze + apply every confident decision. Returns
 * what it left for a person (`kept`, pass their ids back as `skip`) and how many
 * are still unchecked (`remaining`); the page keeps calling until that is 0.
 */
export async function autoResolveQueue(kind: QueueKind, skip: string[] = []): Promise<ApplyResult> {
  const ctx = await getAdminContext({ require: "moderate_intel_queue" }); // full-auto approves → admin required
  if (!ctx.ok) return { ok: false, error: "Admin only." };
  const mfaErr = requireMfaForMutation(ctx); if (mfaErr) return { ok: false, error: mfaErr };
  if (!(await checkRateLimit(`queue-auto:${kind}:${ctx.userId}`, STEPS_PER_HOUR, 3600))) return { ok: false, error: "Rate limit reached — try again in a bit." };
  const sb = await createClient();
  const step = stepFor(skip, AUTO_AI_CAP);
  const plan = kind === "campaigns" ? await buildCampaignPlan(sb, step) : await buildIntelPlan(sb, step);
  const decided = plan.items.map((p) => ({ item: p, action: autoDecision(p) }));
  const kept: KeptItem[] = decided.filter((x) => x.action === "keep").map((x) => ({ id: x.item.id, title: x.item.title, reason: x.item.reason }));
  const decisions: Decision[] = decided
    .filter((x) => x.action !== "keep")
    .map((x) => ({ id: x.item.id, action: x.action, reason: x.item.reason, supersededBy: x.item.supersededBy, locality: x.item.locality }));
  const info = { remaining: plan.remaining, waitMs: plan.waitMs, kept };
  if (!decisions.length) return { ok: true, approved: 0, rejected: 0, superseded: 0, ...info };
  const r = kind === "campaigns"
    ? await applyCampaignDecisions(sb, ctx.userId, decisions)
    : await applyIntelDecisions(decisions);
  await recordAdminAction({ action: "queue_auto_resolved", targetType: kind === "campaigns" ? "campaign" : "policy_alert", details: { kind, ...r, via: "auto-resolve-oneclick" } });
  revalidatePath(kind === "campaigns" ? "/admin/campaigns/pending" : "/admin/intel-queue");
  revalidatePath("/admin/moderation");
  return { ok: true, ...r, ...info };
}

/** Pending counts for the unified moderation panel. */
export async function queueCounts(): Promise<{ campaigns: number; intel: number }> {
  const ctx = await getAdminContext({ require: "moderate_intel_queue" });
  if (!ctx.ok) return { campaigns: 0, intel: 0 };
  const sb = await createClient();
  const [c, i] = await Promise.all([
    sb.from("campaigns").select("id", { count: "exact", head: true }).eq("review_state", "pending_review"),
    sb.from("policy_alerts").select("id", { count: "exact", head: true }).eq("moderation_status", "pending"),
  ]);
  return { campaigns: c.count ?? 0, intel: i.count ?? 0 };
}
