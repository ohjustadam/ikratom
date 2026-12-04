#!/usr/bin/env node
/**
 * clear-review-queues.mjs — the liveness/quality fact-check the existing queue
 * automation is missing, now with optional FULL AUTONOMY (--approve).
 *
 * WHAT ALREADY EXISTS (don't rebuild — see docs/RUNBOOK_review_queues.md):
 *   - auto-approve-campaigns.mjs   (hourly)  approve/supersede high-confidence,
 *                                            ESCALATE ambiguous, reject OFF.
 *   - cleanup-pending-campaigns.mjs (daily)  topic-cluster collapse + 45d-stale.
 *   - dedupe-pending-alerts.mjs     (daily)  intel-queue cluster collapse.
 *   - reject-wrongstate-pending-alerts.mjs (daily) geo-mismatch reject.
 *
 * THE GAP this fills: items the engine ESCALATES and the janitors don't catch —
 * news-derived campaigns about bills already DEAD or ENACTED (moot), wrong-geo,
 * or partisan items. Each survivor is judged against its OWN source article
 * first, plus a keyless web search (SearXNG, on the box) filtered to results that
 * mention kratom, by a FREE-tier AI verdict (aiRouter — NEVER Claude). The rules
 * are in lib/moderation-gate.mjs: a failed search never counts as evidence, and
 * intel is news, so an enacted ban is still publishable. Then it acts:
 *   default        → REJECT the clearly-bad ones (reversible, audit-logged).
 *   with --approve → ALSO auto-APPROVE the confidently-real+live+on-mission ones
 *                    (campaigns fire the same user-notification trigger as a manual
 *                    approve; intel publishes to /pulse as news). This is the
 *                    zero-click autonomy — gated to HIGH confidence + real
 *                    evidence (the source article or 2 relevant snippets), capped
 *                    per run, and it honors the
 *                    site_config read_only_mode / emergency_mode kill switches.
 *
 * Uncertain items are always LEFT for the next pass / a human — the unattended
 * path never blind-rejects or blind-approves a low-confidence item.
 *
 *   node --env-file=.env.local scripts/clear-review-queues.mjs                    # list only
 *   node --env-file=.env.local scripts/clear-review-queues.mjs --ai               # + fact-check (dry-run)
 *   node --env-file=.env.local scripts/clear-review-queues.mjs --ai --apply       # commit rejects
 *   node --env-file=.env.local scripts/clear-review-queues.mjs --ai --apply --approve   # full autonomy
 */
import { createClient } from "@supabase/supabase-js";
import { aiRouter } from "./lib/ai-router.mjs";
import { searxngSearch, searxngConfigured } from "./lib/searxng.mjs";
import { REJECT_COLUMNS, APPROVE_COLUMNS, SUPERSEDE_COLUMNS } from "./lib/campaign-review-columns.mjs";
import { runWithLogging } from "./lib/scraper-run.mjs";
import { billKey, federalTopicKey, strongTopicKey, normalizedTitleKey } from "./lib/topic-key.mjs";
import { promptFor, relevantSnippets, articleExcerpt, canAutoReject, canAutoApprove, isThinTitle } from "./lib/moderation-gate.mjs";
import { fetchPageText } from "./lib/page-text.mjs";

const args = process.argv.slice(2);
const AI = args.includes("--ai");
const APPLY = args.includes("--apply");
const APPROVE = args.includes("--approve");
const ACTOR = (() => { const i = args.indexOf("--actor"); return i >= 0 ? args[i + 1] : null; })();
const LIMIT = (() => { const i = args.indexOf("--limit"); return i >= 0 ? parseInt(args[i + 1], 10) || 200 : 200; })();
const APPROVE_CAP = (() => { const i = args.indexOf("--approve-cap"); return i >= 0 ? parseInt(args[i + 1], 10) || 20 : 20; })();

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

// Prompts + reject rules live in scripts/lib/moderation-gate.mjs (2026-10-21): the
// item's own source article is the primary evidence, irrelevant search results
// are dropped, and "couldn't confirm it" is never a reason to reject.
async function classify(kind, title, state, { sourceText, snippets }) {
  const source = articleExcerpt(sourceText);
  if (!source && !snippets.length) return { verdict: "keep", confidence: "low", reason: "no source article and no relevant web evidence — left for human review" };
  const ev = snippets.slice(0, 5).map((s, i) => `[${i + 1}] ${s.title} — ${s.content}`.slice(0, 320)).join("\n");
  const user = `TYPE: ${kind}\nTITLE: ${title}\nTAGGED LOCATION: ${state || "FED/national"}\nTODAY: ${new Date().toISOString().slice(0, 10)}\n\n`
    + `SOURCE ARTICLE:\n${source || "(could not be fetched)"}\n\nRELEVANT WEB SNIPPETS:\n${ev || "(none)"}`;
  try {
    const { parsed } = await aiRouter({ systemPrompt: promptFor(kind), userPrompt: user, maxTokens: 300 });
    const v = ["approve", "reject", "keep"].includes(parsed?.verdict) ? parsed.verdict : "keep";
    const c = ["high", "medium", "low"].includes(parsed?.confidence) ? parsed.confidence : "low";
    return { verdict: v, confidence: c, reason: String(parsed?.reason || "").slice(0, 300) };
  } catch (e) {
    return { verdict: "keep", confidence: "low", reason: `AI error, kept: ${String(e?.message ?? e).slice(0, 80)}` };
  }
}

/** The article the item was built from: its alert's source, else the linked news item. */
async function sourceUrlFor(kind, row) {
  try {
    let alert = null;
    if (kind === "intel") alert = { id: row.id, source_url: row.source_url };
    else {
      const { data } = await sb.from("policy_alerts").select("id, source_url").eq("campaign_id", row.id).limit(1).maybeSingle();
      alert = data;
    }
    if (!alert) return null;
    const { data: n } = await sb.from("news_items").select("url, resolved_url").eq("policy_alert_id", alert.id).eq("active", true)
      .order("published_at", { ascending: false }).limit(1).maybeSingle();
    const url = n?.resolved_url || alert.source_url || n?.url || null;
    // A news.google.com redirect isn't the article; only a resolved publisher URL is readable.
    return url && !/news\.google\.com/.test(url) ? url : null;
  } catch { return null; }
}

async function fetchSource(url) {
  if (!url) return "";
  try {
    return (await Promise.race([fetchPageText(url, { diag: {} }), new Promise((r) => setTimeout(() => r(""), 25_000))])) ?? "";
  } catch { return ""; }
}

// Canonical cross-outlet dedup key (mirrors the janitors): a shared bill, the
// coarse federal-story bucket (collapses the FDA/DEA push mis-tagged across
// states + outlets), a strong STATE|kw|event, else the exact normalized title.
function bestKey(state, title, billId) {
  return (billId ? `bill_id:${billId}` : null)
    || billKey(state, title)
    // force-FED: a national story (title carries FDA/DEA/HHS/nationwide signal) is
    // ONE story even when per-outlet RSS mis-tagged it to different states, so key
    // it federally regardless of the stored state before falling to state keys.
    || federalTopicKey("FED", title)
    || strongTopicKey(state, title)
    || normalizedTitleKey(title);
}

// Group rows by bestKey; keeperCmp sorts each group so [0] is the keeper. Returns
// { reps: keepers, dups: [{dup, keeper}] }.
function dedupe(rows, keyState, keeperCmp) {
  const groups = new Map();
  for (const r of rows) {
    const k = bestKey(keyState(r), r.title, r.bill_id);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const reps = [], dups = [];
  for (const g of groups.values()) {
    g.sort(keeperCmp);
    reps.push(g[0]);
    for (let i = 1; i < g.length; i++) dups.push({ dup: g[i], keeper: g[0] });
  }
  return { reps, dups };
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let idx = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (idx < items.length) { const i = idx++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

async function audit(action, targetType, targetId, reason) {
  try {
    await sb.from("admin_audit_log").insert({
      actor_id: ACTOR, actor_email: "system:clear-review-queues.mjs",
      action, target_type: targetType, target_id: targetId,
      details: { reason, via: "clear-review-queues.mjs" },
    });
  } catch { /* never block the write on audit failure */ }
}

// Kill switch: never auto-APPROVE (which fires user notifications) while the site
// is in read-only / emergency mode. Best-effort — if the read fails, no approvals.
async function approvalsAllowed() {
  if (!APPROVE) return false;
  try {
    const { data } = await sb.from("site_config").select("read_only_mode, emergency_mode").limit(1).maybeSingle();
    if (data?.read_only_mode || data?.emergency_mode) { console.log("⚠ read_only/emergency mode — skipping auto-approve"); return false; }
  } catch { return false; }
  return true;
}

await runWithLogging({ source: "clear_review_queues", supabase: sb }, async () => {
  const canApprove = await approvalsAllowed();
  console.log(`${APPLY ? "🔧 APPLY" : "🔍 DRY-RUN"} — clear-review-queues${AI ? " (AI fact-check)" : " (list only)"}${canApprove ? " +AUTO-APPROVE" : ""}`);
  console.log(`SearXNG grounding: ${searxngConfigured() ? "configured" : "OFF (set SEARXNG_URL; without it every item is kept)"}\n`);

  const { data: intel = [] } = await sb.from("policy_alerts")
    .select("id, kind, title, locality, source_url, created_at")
    .eq("moderation_status", "pending").order("created_at", { ascending: false }).limit(LIMIT);
  const { data: camps = [] } = await sb.from("campaigns")
    .select("id, title, state, slug, bill_id, mobilization_type, created_at")
    .eq("review_state", "pending_review")
    // A link-box draft waits for a person: never auto-approve or auto-reject it (mig 0335).
    .eq("hold_for_person", false)
    .order("created_at", { ascending: false }).limit(LIMIT);

  console.log(`Intel queue pending: ${intel.length}    Campaign queue pending: ${camps.length}`);
  if (!AI) {
    for (const a of intel) console.log(`  intel   [${a.locality || "??"}] ${a.title.slice(0, 90)}`);
    for (const c of camps) console.log(`  campaign[${c.state || "FED"}] ${c.title.slice(0, 90)}`);
    console.log(`\nRe-run with --ai (+ --apply, + --approve for full autonomy) to act.`);
    return { rowsAdded: 0, rowsUpdated: 0, notes: `dry list: ${intel.length} intel / ${camps.length} campaigns` };
  }

  let rejected = 0, approved = 0, superseded = 0, dupRejected = 0, approveBudget = APPROVE_CAP;
  const now = () => new Date().toISOString();

  // ── Dedup pre-pass (deterministic, no AI): collapse the SAME story across
  //    outlets / mis-tagged states BEFORE fact-checking or approving, so we never
  //    approve+notify a duplicate. Keep the freshest campaign / earliest alert.
  const campDedup = dedupe(camps, (r) => r.state, (a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const intelDedup = dedupe(intel, (r) => r.locality, (a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  for (const { dup, keeper } of campDedup.dups) {
    console.log(`  ⧉ SUPERSEDE[${dup.state || "FED"}] ${dup.title.slice(0, 60)} → keeps ${keeper.id.slice(0, 8)}`);
    if (APPLY) {
      const { data } = await sb.from("campaigns")
        .update({ ...SUPERSEDE_COLUMNS, reviewed_at: now(), reviewed_by: ACTOR, superseded_by: keeper.id, review_reason: `Cross-outlet duplicate of "${keeper.title}"`.slice(0, 500) })
        .eq("id", dup.id).eq("review_state", "pending_review").select("id");
      if (data?.length) { await audit("campaign_bulk_supersede", "campaign", dup.id, "cross-outlet duplicate"); superseded++; }
    } else superseded++;
  }
  for (const { dup, keeper } of intelDedup.dups) {
    console.log(`  ⧉ DEDUP-REJ[${dup.locality || "??"}] ${dup.title.slice(0, 60)}`);
    if (APPLY) {
      const { data } = await sb.from("policy_alerts")
        .update({ moderation_status: "rejected", moderated_by: ACTOR, moderated_at: now(), moderation_note: `Cross-outlet duplicate of "${keeper.title}"`.slice(0, 500) })
        .eq("id", dup.id).eq("moderation_status", "pending").select("id");
      if (data?.length) { await audit("intel_tip_rejected", "policy_alert", dup.id, "cross-outlet duplicate"); dupRejected++; }
    } else dupRejected++;
  }
  const campsR = campDedup.reps, intelR = intelDedup.reps;
  if (campDedup.dups.length || intelDedup.dups.length)
    console.log(`  (deduped ${campDedup.dups.length} campaign + ${intelDedup.dups.length} intel cross-outlet copies)\n`);

  const decide = async (kind, row, title, state) => {
    // A title that names no story can't be checked by searching it (isThinTitle).
    if (isThinTitle(title)) {
      return { verdict: "keep", confidence: "low", reason: "the title names no story, so a person reads it", canReject: false, canApproveItem: false };
    }
    const [sourceText, hits] = await Promise.all([
      sourceUrlFor(kind, row).then(fetchSource),
      searxngSearch(`${title} ${state || ""} kratom`, { count: 6 }).catch(() => []),
    ]);
    const evidence = { sourceText, snippets: relevantSnippets(hits) };
    const d = await classify(kind, title, state, evidence);
    return { ...d, canReject: canAutoReject(d, evidence), canApproveItem: canApprove && canAutoApprove(d, evidence) };
  };

  // Campaigns (representatives only — dups already superseded above)
  const cd = await pool(campsR, 4, (c) => decide("campaign", c, c.title, c.state));
  for (let i = 0; i < campsR.length; i++) {
    const d = cd[i], c = campsR[i];
    if (d.canApproveItem && approveBudget > 0) {
      console.log(`  ✅ APPROVE [${c.state || "FED"}] ${c.title.slice(0, 66)} — ${d.reason.slice(0, 100)}`);
      if (APPLY) {
        // suppress_notify: an autonomous approve must not fire the per-campaign
        // notification (that's the spam) — migration 0231 makes the trigger honor it.
        const { data } = await sb.from("campaigns").update({ ...APPROVE_COLUMNS, reviewed_at: now(), reviewed_by: ACTOR, suppress_notify: true })
          .eq("id", c.id).eq("review_state", "pending_review").select("id");
        if (data?.length) { await audit("campaign_review_approved", "campaign", c.id, d.reason); approved++; approveBudget--; }
      } else { approved++; approveBudget--; }
    } else if (d.canReject) {
      console.log(`  ❌ REJECT  [${c.state || "FED"}] ${c.title.slice(0, 66)} — ${d.reason.slice(0, 100)}`);
      const reason = `Auto-rejected (clear-review-queues, ${now().slice(0, 10)}): ${d.reason}`;
      if (APPLY) {
        const { data } = await sb.from("campaigns").update({ ...REJECT_COLUMNS, reviewed_at: now(), reviewed_by: ACTOR, review_reason: reason.slice(0, 500) })
          .eq("id", c.id).eq("review_state", "pending_review").select("id");
        if (data?.length) { await audit("campaign_review_rejected", "campaign", c.id, d.reason); rejected++; }
      } else rejected++;
    } else {
      console.log(`  •  keep    [${c.state || "FED"}] ${c.title.slice(0, 66)} — ${d.confidence}: ${d.reason.slice(0, 90)}`);
    }
  }

  // Intel (representatives only — dups already rejected above)
  const id_ = await pool(intelR, 4, (a) => decide("intel", a, a.title, a.locality));
  for (let i = 0; i < intelR.length; i++) {
    const d = id_[i], a = intelR[i];
    if (d.canApproveItem && approveBudget > 0) {
      console.log(`  ✅ APPROVE [${a.locality || "??"}] ${a.title.slice(0, 66)} — ${d.reason.slice(0, 100)}`);
      if (APPLY) {
        // auto_pushed_at: publish to /pulse but mark already-pushed so
        // push-critical-alerts.mjs skips it — no push spam from a bulk resolve.
        const { data } = await sb.from("policy_alerts")
          .update({ moderation_status: "approved", action_required: false, auto_pushed_at: now(), moderated_by: ACTOR, moderated_at: now(), moderation_note: `Auto-approved (clear-review-queues): ${d.reason}`.slice(0, 500) })
          .eq("id", a.id).eq("moderation_status", "pending").select("id");
        if (data?.length) { await audit("intel_tip_approved", "policy_alert", a.id, d.reason); approved++; approveBudget--; }
      } else { approved++; approveBudget--; }
    } else if (d.canReject) {
      console.log(`  ❌ REJECT  [${a.locality || "??"}] ${a.title.slice(0, 66)} — ${d.reason.slice(0, 100)}`);
      const reason = `Auto-rejected (clear-review-queues, ${now().slice(0, 10)}): ${d.reason}`;
      if (APPLY) {
        const { data } = await sb.from("policy_alerts")
          .update({ moderation_status: "rejected", moderated_by: ACTOR, moderated_at: now(), moderation_note: reason.slice(0, 500) })
          .eq("id", a.id).eq("moderation_status", "pending").select("id");
        if (data?.length) { await audit("intel_tip_rejected", "policy_alert", a.id, d.reason); rejected++; }
      } else rejected++;
    } else {
      console.log(`  •  keep    [${a.locality || "??"}] ${a.title.slice(0, 66)} — ${d.confidence}: ${d.reason.slice(0, 90)}`);
    }
  }

  const dedupTotal = superseded + dupRejected;
  console.log(`\n${APPLY ? "Applied" : "Would apply"}: ${approved} approved, ${rejected} rejected, ${dedupTotal} deduped (${superseded} superseded + ${dupRejected} dup-rejected). Uncertain items left for the next pass.`);
  return { rowsAdded: 0, rowsUpdated: APPLY ? approved + rejected + dedupTotal : 0, notes: `${approved} approved, ${rejected} rejected, ${dedupTotal} deduped${canApprove ? " (autonomy on)" : ""}` };
});
