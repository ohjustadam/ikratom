/**
 * The admin review-queue resolver (campaigns and intel tips): preview,
 * apply, and one-click full-auto.
 *
 * Auto-resolve rejects, supersedes and approves real members' work, so the
 * gates matter more than the AI: pinned here are
 *   - who may run it (the `moderate_intel_queue` grant; admins only for
 *     approvals and full-auto), behind 2FA, before any write;
 *   - the rate limits on the AI-backed paths (120 steps an hour each: a
 *     resolve is a series of short steps, so no request outlives the host's
 *     function timeout);
 *   - the plan: duplicates supersede (into a running campaign when there is
 *     one), an intel story already published rejects, a dead or enacted linked
 *     bill rejects, a held-for-person draft is never touched, and what a step
 *     could not check is reported as remaining, never dropped;
 *   - decisions are sanitized (uuid ids, known actions, at most 500);
 *   - what full-auto does with each kind of proposal, and that it audits.
 *
 * The AI fact-check and the transition writers are stubbed.
 * Harness: tests/helpers/write-path.ts. No network, no database.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { world, resetWorld, signIn, signOut, seed, writes, rateCallsFor, audited, grantPermission } from "./helpers/write-path";

const h = vi.hoisted(() => ({
  verdicts: {} as Record<string, { disposition: "approve" | "reject" | "unsure"; reason: string; confidence: number; location?: string }>,
  limited: new Set<string>(),
  factChecked: [] as string[],
  transitions: [] as Record<string, unknown>[],
  tips: [] as { fn: string; arg: Record<string, unknown> }[],
}));
vi.mock("@/lib/moderation/factcheck", () => ({
  factCheckItem: async (_k: string, title: string) => {
    if (h.limited.has(title)) return { disposition: "unsure", reason: "limit", confidence: 0, retryAfterMs: 7000 };
    h.factChecked.push(title);
    return h.verdicts[title] ?? { disposition: "unsure", reason: "no verdict", confidence: 0.5 };
  },
}));
vi.mock("@/modules/admin/campaign-review-shared", () => ({
  applyCampaignReviewTransition: async (_sb: unknown, a: { ids: string[] } & Record<string, unknown>) => {
    h.transitions.push(a);
    return { affected: a.ids.length, error: null };
  },
}));
vi.mock("@/modules/alerts/actions", () => ({
  approveIntelTip: async (arg: Record<string, unknown>) => { h.tips.push({ fn: "approve", arg }); return { ok: true }; },
  rejectIntelTip: async (arg: Record<string, unknown>) => { h.tips.push({ fn: "reject", arg }); return { ok: true }; },
}));

import {
  analyzeCampaignQueue, analyzeIntelQueue, applyCampaignQueuePlan, applyIntelQueuePlan, autoResolveQueue, queueCounts,
} from "../src/modules/admin/queue-resolve-actions";

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ADMIN = uid(1);
const camp = (n: number, extra: Record<string, unknown> = {}) => ({
  id: uid(100 + n), title: `Campaign ${n}`, state: "OK", bill_id: null, blurb: "b", review_state: "pending_review",
  hold_for_person: false, created_at: `2026-12-0${(n % 9) + 1}T00:00:00.000Z`, bills: null, ...extra,
});

beforeEach(() => {
  resetWorld();
  h.verdicts = {};
  h.limited.clear();
  h.factChecked.length = 0;
  h.transitions.length = 0;
  h.tips.length = 0;
  signIn({ id: ADMIN, role: "admin", mfa: "verified" });
});

describe("refused before any read of the queue or any write", () => {
  it("analyze refuses signed-out callers, members, and leaders without the grant", async () => {
    signOut();
    expect(await analyzeCampaignQueue()).toEqual({ ok: false, error: "Admin only." });
    signIn({ id: uid(50), role: "member" });
    expect(await analyzeIntelQueue()).toEqual({ ok: false, error: "Admin only." });
    signOut();
    signIn({ id: uid(51), role: "leader" });
    expect(await analyzeCampaignQueue()).toEqual({ ok: false, error: "Admin only." });
    expect(world.db.calls.some((c) => c.table === "campaigns")).toBe(false);
    expect(h.factChecked).toEqual([]);
  });

  it("apply and full-auto refuse a signed-out caller, a member and an admin without 2FA", async () => {
    const d = [{ id: uid(1), action: "reject" as const }];
    for (const who of [() => signOut(), () => { signOut(); signIn({ id: uid(50), role: "member" }); }]) {
      who();
      expect(await applyCampaignQueuePlan(d)).toMatchObject({ ok: false });
      expect(await applyIntelQueuePlan(d)).toMatchObject({ ok: false });
      expect(await autoResolveQueue("campaigns")).toMatchObject({ ok: false });
    }
    signOut();
    signIn({ id: uid(52), role: "admin", mfa: "none" });
    expect(await applyCampaignQueuePlan(d)).toMatchObject({ ok: false, error: expect.stringMatching(/Two-factor/) });
    expect(await applyIntelQueuePlan(d)).toMatchObject({ ok: false, error: expect.stringMatching(/Two-factor/) });
    expect(await autoResolveQueue("intel")).toMatchObject({ ok: false, error: expect.stringMatching(/Two-factor/) });
    expect(writes()).toEqual([]);
    expect(h.transitions).toEqual([]);
    expect(h.tips).toEqual([]);
    expect(world.audits).toEqual([]);
  });

  it("queueCounts is zero for a non-admin and queries nothing", async () => {
    signOut();
    signIn({ id: uid(50), role: "member" });
    expect(await queueCounts()).toEqual({ campaigns: 0, intel: 0 });
    expect(world.db.calls.some((c) => c.table === "campaigns")).toBe(false);
  });
});

describe("rate limits on the AI-backed paths", () => {
  it("preview is 120 steps an hour per kind, and a refusal does no fact-check", async () => {
    world.rateAllow = false;
    expect(await analyzeCampaignQueue()).toEqual({ ok: false, error: "Rate limit reached — try again in a bit." });
    expect(await analyzeIntelQueue()).toEqual({ ok: false, error: "Rate limit reached — try again in a bit." });
    expect(rateCallsFor("queue-analyze:")).toEqual([
      { key: `queue-analyze:camp:${ADMIN}`, max: 120, windowSeconds: 3600 },
      { key: `queue-analyze:intel:${ADMIN}`, max: 120, windowSeconds: 3600 },
    ]);
    expect(h.factChecked).toEqual([]);
  });

  it("full-auto is 120 steps an hour per kind, and a refusal writes nothing", async () => {
    world.rateAllow = false;
    expect(await autoResolveQueue("campaigns")).toEqual({ ok: false, error: "Rate limit reached — try again in a bit." });
    expect(rateCallsFor("queue-auto:")).toEqual([{ key: `queue-auto:campaigns:${ADMIN}`, max: 120, windowSeconds: 3600 }]);
    expect(h.transitions).toEqual([]);
  });
});

describe("the campaign plan", () => {
  it("supersedes the older of two duplicates, rejects one tied to a dead bill, skips drafts held for a person, and fact-checks the rest", async () => {
    seed("campaigns", [
      camp(1), camp(2, { title: "Campaign 1" }),
      camp(3, { bill_id: "b1", bills: [{ status: "dead" }] }),
      camp(4, { hold_for_person: true }),
      camp(5),
    ]);
    h.verdicts["Campaign 5"] = { disposition: "approve", reason: "real, current", confidence: 0.9 };
    const out = await analyzeCampaignQueue() as { ok: true; items: { id: string; action: string; source: string; confidence: string }[] };
    const by = Object.fromEntries(out.items.map((i) => [i.id, i]));
    // Newest first: the newer headline stays, the older one is superseded.
    expect(by[uid(101)]).toMatchObject({ action: "supersede", source: "duplicate" });
    expect(by[uid(103)]).toMatchObject({ action: "reject", source: "bill-status" });
    expect(by[uid(104)]).toBeUndefined();
    expect(by[uid(105)]).toMatchObject({ action: "approve", confidence: "high", source: "ai" });
    expect(h.factChecked).toEqual(["Campaign 5", "Campaign 1"]); // newest first
    expect(writes()).toEqual([]);
  });

  it("fact-checks at most 15 in a step and reports the rest as remaining; the next step skips what it already has", async () => {
    seed("campaigns", Array.from({ length: 20 }, (_, i) => camp(i + 1, { title: `Distinct headline ${i} ${"x".repeat(i)}` })));
    const out = await analyzeCampaignQueue() as { items: { id: string }[]; remaining: number };
    expect(h.factChecked).toHaveLength(15);
    expect(out.items).toHaveLength(15);
    expect(out.remaining).toBe(5);
    const next = await analyzeCampaignQueue(out.items.map((i) => i.id)) as { items: { id: string }[]; remaining: number };
    expect(next.items).toHaveLength(5);
    expect(next.remaining).toBe(0);
    expect(new Set([...out.items, ...next.items].map((i) => i.id)).size).toBe(20);
  });

  it("a pending copy of a RUNNING campaign supersedes into it", async () => {
    seed("campaigns", [
      camp(1, { title: "Virginia moves to ban kratom sales", state: "VA" }),
      { id: uid(900), title: "Virginia AG pushes kratom ban", state: "VA", active: true, auto_generated: true, is_standing: false, review_state: "auto_active" },
    ]);
    const out = await analyzeCampaignQueue() as { items: { id: string; action: string; supersededBy?: string }[] };
    expect(out.items).toEqual([expect.objectContaining({ id: uid(101), action: "supersede", supersededBy: uid(900) })]);
    expect(h.factChecked).toEqual([]);
  });

  it("stops at the free AI's minute limit and says how long to wait", async () => {
    seed("campaigns", [camp(1, { title: "First" }), camp(2, { title: "Second" })]);
    h.limited.add("First");
    const out = await analyzeCampaignQueue() as { items: unknown[]; remaining: number; waitMs: number };
    // Newest first: "Second" (Dec 3) is checked, "First" (Dec 2) hits the limit.
    expect(out).toMatchObject({ remaining: 1, waitMs: 7000 });
    expect(out.items).toHaveLength(1);
  });
});

describe("apply: decisions are sanitized", () => {
  it("rejects an empty or entirely invalid list", async () => {
    expect(await applyCampaignQueuePlan([])).toEqual({ ok: false, error: "No changes to apply." });
    const junk = [{ id: "not-a-uuid", action: "reject" }, { id: uid(1), action: "delete" }] as never;
    expect(await applyCampaignQueuePlan(junk)).toEqual({ ok: false, error: "No changes to apply." });
    expect(await applyIntelQueuePlan(junk)).toEqual({ ok: false, error: "No changes to apply." });
    expect(h.transitions).toEqual([]);
    expect(h.tips).toEqual([]);
  });

  it("keeps at most 500 decisions", async () => {
    const many = Array.from({ length: 600 }, (_, i) => ({ id: uid(1000 + i), action: "reject" as const }));
    const out = await applyCampaignQueuePlan(many);
    expect(out).toMatchObject({ ok: true, rejected: 500 });
  });

  it("a leader holding the grant may reject but never approve campaigns", async () => {
    signOut();
    const leader = signIn({ id: uid(60), role: "leader" });
    grantPermission(leader, "moderate_intel_queue");
    expect(await applyCampaignQueuePlan([{ id: uid(1), action: "approve" }])).toEqual({ ok: false, error: "Only an admin can approve campaigns for publication." });
    expect(h.transitions).toEqual([]);
    expect(await applyCampaignQueuePlan([{ id: uid(1), action: "reject", reason: "dead" }])).toMatchObject({ ok: true, rejected: 1 });
    expect(h.transitions[0]).toMatchObject({ action: "reject", reviewerId: leader });
  });

  it("an admin's bulk approve is silent (no notification per campaign) and audited per campaign", async () => {
    const out = await applyCampaignQueuePlan([{ id: uid(1), action: "approve" }, { id: uid(2), action: "approve" }]);
    expect(out).toMatchObject({ ok: true, approved: 2 });
    expect(h.transitions[0]).toMatchObject({ action: "approve", suppressNotify: true, ids: [uid(1), uid(2)] });
    expect(audited("campaign_review_approved")).toHaveLength(2);
    expect(world.revalidated).toContain("/admin/campaigns/pending");
  });

  it("supersede and reject cap the reason at 500 characters and audit each", async () => {
    await applyCampaignQueuePlan([{ id: uid(1), action: "supersede", reason: "r".repeat(900) }, { id: uid(2), action: "reject" }]);
    const bySource = (a: string) => h.transitions.find((t) => t.action === a)!;
    expect((bySource("supersede").reason as string).length).toBe(500);
    expect(bySource("reject").reason).toBe("Auto-resolve");
    expect(audited("campaign_bulk_supersede")).toHaveLength(1);
    expect(audited("campaign_review_rejected")).toHaveLength(1);
  });

  it("intel decisions go through the canonical approve and reject, approvals without a push", async () => {
    const out = await applyIntelQueuePlan([{ id: uid(1), action: "approve" }, { id: uid(2), action: "reject", reason: "old" }]);
    expect(out).toEqual({ ok: true, approved: 1, rejected: 1, superseded: 0 });
    expect(h.tips[0]).toEqual({ fn: "approve", arg: { alertId: uid(1), actionRequired: false, suppressPush: true, note: "Auto-resolve: verified news" } });
    expect(h.tips[1]).toMatchObject({ fn: "reject", arg: { alertId: uid(2), note: "old" } });
  });
});

describe("autoResolveQueue", () => {
  it("applies the confident decisions, leaves the unsure ones, and audits the run", async () => {
    seed("campaigns", [camp(1, { title: "Duplicate headline" }), camp(2, { title: "Duplicate headline" }), camp(3, { title: "Good one" }), camp(4, { title: "Unsure one" }), camp(5, { title: "Weak approve" })]);
    h.verdicts["Good one"] = { disposition: "approve", reason: "ok", confidence: 0.9 };
    h.verdicts["Duplicate headline"] = { disposition: "unsure", reason: "?", confidence: 0.5 };
    h.verdicts["Weak approve"] = { disposition: "approve", reason: "maybe", confidence: 0.2 };
    const out = await autoResolveQueue("campaigns");
    expect(out).toMatchObject({ ok: true, approved: 1, rejected: 0, superseded: 1, remaining: 0 });
    // What it left for a person comes back with the reason, so the page can skip it next step.
    expect((out as { kept: { id: string }[] }).kept.map((k) => k.id).sort()).toEqual([uid(102), uid(104), uid(105)].sort());
    const approved = h.transitions.find((t) => t.action === "approve")!;
    expect(approved.ids).toEqual([uid(103)]);
    expect(h.transitions.find((t) => t.action === "supersede")!.ids).toEqual([uid(101)]);
    expect(h.transitions.some((t) => (t.ids as string[]).includes(uid(104)) || (t.ids as string[]).includes(uid(105)))).toBe(false);
    expect(audited("queue_auto_resolved")[0]).toMatchObject({ targetType: "campaign", details: { kind: "campaigns", approved: 1, superseded: 1, via: "auto-resolve-oneclick" } });
  });

  it("a low-confidence AI reject is left for a person; a high-confidence one applies", async () => {
    seed("policy_alerts", [
      { id: uid(201), title: "Weak reject", locality: "OK", kind: "news", body: "b", source_url: "u", moderation_status: "pending", created_at: "2026-12-01T00:00:00.000Z" },
      { id: uid(202), title: "Strong reject", locality: "OK", kind: "news", body: "b", source_url: "u", moderation_status: "pending", created_at: "2026-12-02T00:00:00.000Z" },
    ]);
    h.verdicts["Weak reject"] = { disposition: "reject", reason: "meh", confidence: 0.5 };
    h.verdicts["Strong reject"] = { disposition: "reject", reason: "not about kratom", confidence: 0.95 };
    expect(await autoResolveQueue("intel")).toMatchObject({ ok: true, approved: 0, rejected: 1, superseded: 0 });
    expect(h.tips).toEqual([{ fn: "reject", arg: { alertId: uid(202), note: "not about kratom" } }]);
  });

  it("with nothing confident to do, applies and audits nothing", async () => {
    seed("campaigns", [camp(1)]);
    expect(await autoResolveQueue("campaigns")).toMatchObject({ ok: true, approved: 0, rejected: 0, superseded: 0, remaining: 0 });
    expect(h.transitions).toEqual([]);
    expect(world.audits).toEqual([]);
  });
});

describe("intel: already published, and the wrong place", () => {
  it("rejects a pending copy of a published story without a fact-check", async () => {
    seed("policy_alerts", [
      { id: uid(301), title: "VA push to ban kratom", locality: "VA", kind: "news_break", moderation_status: "pending", dedupe_key: "news:va", created_at: "2026-12-10T00:00:00.000Z" },
      { id: uid(302), title: "VA push to ban kratom (earlier)", locality: "VA", kind: "news_break", moderation_status: "approved", dedupe_key: "news:va", created_at: "2026-12-01T00:00:00.000Z" },
    ]);
    expect(await autoResolveQueue("intel")).toMatchObject({ ok: true, rejected: 1 });
    expect(h.tips).toEqual([{ fn: "reject", arg: { alertId: uid(301), note: 'Already published as "VA push to ban kratom (earlier)"' } }]);
    expect(h.factChecked).toEqual([]);
  });

  it("publishes a real story under the place the fact-check found", async () => {
    seed("policy_alerts", [{ id: uid(311), title: "DC hearing on kratom", locality: "WA", kind: "news_break", moderation_status: "pending", created_at: "2026-12-10T00:00:00.000Z" }]);
    h.verdicts["DC hearing on kratom"] = { disposition: "approve", reason: "Senate hearing", confidence: 0.9, location: "FED" };
    // the mock verdict carries location through factCheckItem's return
    expect(await autoResolveQueue("intel")).toMatchObject({ ok: true, approved: 1 });
    expect(h.tips[0]).toMatchObject({ fn: "approve", arg: { alertId: uid(311), locality: "FED", actionRequired: false, suppressPush: true } });
  });
});

describe("queueCounts", () => {
  it("counts only pending items", async () => {
    seed("campaigns", [camp(1), camp(2, { review_state: "approved" })]);
    seed("policy_alerts", [{ id: "a", moderation_status: "pending" }, { id: "b", moderation_status: "approved" }, { id: "c", moderation_status: "pending" }]);
    expect(await queueCounts()).toEqual({ campaigns: 1, intel: 2 });
  });
});
