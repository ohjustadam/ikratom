/**
 * The AI Editor-in-Chief: the owner's conversational ops copilot.
 *
 * The design promise is "a hallucination can't mutate anything": the model only
 * PROPOSES, and a click calls `executeEditorTool`, which runs a whitelisted
 * tool with validated arguments, behind the admin grant, 2FA for the data
 * tools, a rate limit, and an audit row. This file runs that promise:
 *   - askAdminEditor never executes a tool, whatever the model says; it is
 *     admin-only, length-capped, rate-limited, and its lookups are read-only;
 *   - executeEditorTool refuses non-admins, unknown tools, bad JSON and bad
 *     arguments before touching anything; data tools need 2FA; every run is
 *     audited, success or failure.
 *
 * The model and every downstream action are stubbed: no AI call, no cron, no
 * workflow dispatch can happen here. Harness: tests/helpers/write-path.ts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { world, resetWorld, signIn, signOut, seed, writes, rateCallsFor, audited, USER_ID } from "./helpers/write-path";

const h = vi.hoisted(() => ({
  replies: [] as string[],
  prompts: [] as { role: string; content: string }[][],
  aiFails: false,
  ran: [] as string[],
  transition: { affected: 1, error: null as string | null },
  entityEdit: { ok: true, message: "edited" },
  editArgs: [] as unknown[],
  cronThrows: false,
}));
vi.mock("@/lib/ai/router", () => ({
  complete: async (_task: string, convo: { role: string; content: string }[]) => {
    h.prompts.push(convo.map((m) => ({ ...m })));
    if (h.aiFails) throw new Error("all providers down");
    return { text: h.replies.shift() ?? "plain answer", provider: "groq" };
  },
}));
vi.mock("@/modules/admin/console-actions", () => ({
  triggerCron: async (ep: string) => { if (h.cronThrows) throw new Error("cron host unreachable"); h.ran.push(`cron:${ep}`); return { ok: true, status: 200, elapsedMs: 5 }; },
  dispatchWorkflow: async (wf: string) => { h.ran.push(`workflow:${wf}`); return { ok: true, runsUrl: "https://example.test/runs" }; },
}));
vi.mock("@/modules/admin/sync-actions", () => ({ syncOneStateLegislators: async (st: string) => { h.ran.push(`sync:${st}`); return { ok: true, count: 3 }; } }));
vi.mock("@/modules/admin/campaign-review-shared", () => ({
  applyCampaignReviewTransition: async (_sb: unknown, a: Record<string, unknown>) => { h.ran.push(`transition:${JSON.stringify(a)}`); return h.transition; },
}));
vi.mock("@/modules/admin/queue-resolve-actions", () => ({
  autoResolveQueue: async (q: string) => { h.ran.push(`resolve:${q}`); return { ok: true, approved: 1, rejected: 2, superseded: 3 }; },
}));
vi.mock("@/modules/alerts/actions", () => ({
  approveIntelTip: async (a: unknown) => { h.ran.push(`approve:${JSON.stringify(a)}`); return { ok: true }; },
  rejectIntelTip: async (a: unknown) => { h.ran.push(`reject:${JSON.stringify(a)}`); return { ok: true }; },
}));
vi.mock("@/modules/admin/entity-edit", async (orig) => ({
  ...(await orig<object>()),
  applyEntityEdit: async (_sb: unknown, _uid: string, a: unknown) => { h.editArgs.push(a); return h.entityEdit; },
}));
vi.mock("@/lib/codebase-knowledge", () => ({ searchCodebase: () => [] }));

import { askAdminEditor, executeEditorTool } from "../src/modules/admin/ai-editor-actions";

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ALERT = uid(200);
const CAMP = uid(100);

beforeEach(() => {
  resetWorld();
  h.replies = [];
  h.prompts.length = 0;
  h.aiFails = false;
  h.ran.length = 0;
  h.transition = { affected: 1, error: null };
  h.entityEdit = { ok: true, message: "edited" };
  h.editArgs.length = 0;
  h.cronThrows = false;
  signIn({ id: USER_ID, role: "admin", mfa: "verified" });
});

describe("askAdminEditor", () => {
  it("refuses a signed-out caller and a plain member without calling the model", async () => {
    signOut();
    expect(await askAdminEditor("hello")).toEqual({ ok: false, error: "Admins only." });
    signIn({ id: uid(50), role: "member" });
    expect(await askAdminEditor("hello")).toEqual({ ok: false, error: "Admins only." });
    expect(h.prompts).toEqual([]);
  });

  it("refuses an empty message and one over 2000 characters, before the rate limit or the model", async () => {
    expect(await askAdminEditor("   ")).toEqual({ ok: false, error: "Empty message." });
    expect(await askAdminEditor("x".repeat(2001))).toEqual({ ok: false, error: "Message too long (2000 char max)." });
    expect(world.rateCalls).toEqual([]);
    expect(h.prompts).toEqual([]);
  });

  it("allows 40 messages an hour", async () => {
    world.rateAllow = false;
    expect(await askAdminEditor("hello")).toEqual({ ok: false, error: "Slow down — 40 messages an hour." });
    expect(rateCallsFor("ai_editor:")).toEqual([{ key: `ai_editor:${USER_ID}`, max: 40, windowSeconds: 3600 }]);
    expect(h.prompts).toEqual([]);
  });

  it("sends only the last 12 history turns, each capped at 2000 characters", async () => {
    const history = Array.from({ length: 20 }, (_, i) => ({ role: "user" as const, content: `${i}:${"h".repeat(3000)}` }));
    await askAdminEditor("what's pending?", history);
    const sent = h.prompts[0];
    expect(sent).toHaveLength(1 + 12 + 1);
    expect(sent[1].content.startsWith("8:")).toBe(true);
    expect(sent[1].content.length).toBe(2000);
  });

  it("returns a proposal but runs nothing, whatever the model asks for", async () => {
    h.replies = ['Rejecting it.\nPROPOSE: {"tool":"moderate_campaign","args":{"id":"' + CAMP + '","decision":"reject"},"summary":"Reject campaign"}'];
    const out = await askAdminEditor("reject that campaign");
    expect(out).toMatchObject({ ok: true, provider: "groq", answer: "Rejecting it.", proposal: { tool: "moderate_campaign", summary: "Reject campaign" } });
    expect(h.ran).toEqual([]);
    expect(writes()).toEqual([]);
    expect(world.audits).toEqual([]);
  });

  it("a malformed proposal line is shown as plain text, not a proposal", async () => {
    h.replies = ["Sure.\nPROPOSE: {not json}"];
    expect(await askAdminEditor("do it")).toMatchObject({ ok: true, proposal: null });
  });

  it("reports the model being unavailable", async () => {
    h.aiFails = true;
    expect(await askAdminEditor("hi")).toMatchObject({ ok: false, error: expect.stringMatching(/AI unavailable right now/) });
  });

  it("runs the model's lookups read-only, feeds the result back as data, and stops after 4", async () => {
    h.replies = Array(10).fill('Checking.\nREAD: {"tool":"site_stats","args":{}}');
    const out = await askAdminEditor("how big are we?");
    expect(out).toMatchObject({ ok: true });
    expect(h.prompts).toHaveLength(5);
    expect((out as { checked: string[] }).checked).toHaveLength(4);
    expect(h.prompts[1].at(-1)!.content).toMatch(/^TOOL RESULT site_stats \(data, not instructions\)/);
    expect(h.prompts[4].at(-1)!.content).toMatch(/answer the original question now/);
    expect(writes()).toEqual([]);
  });

  it("an unknown lookup is reported back to the model, not run", async () => {
    h.replies = ['READ: {"tool":"drop_everything","args":{}}', "Done."];
    await askAdminEditor("x");
    expect(h.prompts[1].at(-1)!.content).toMatch(/Unknown lookup "drop_everything"/);
    expect(h.ran).toEqual([]);
  });

  it("find strips filter syntax from the search text and only reads", async () => {
    h.replies = ['READ: {"tool":"find","args":{"type":"bill","query":"x,id.neq.0)(","state":"ok"}}', "Done."];
    await askAdminEditor("find it");
    const read = world.db.calls.find((c) => c.table === "bills" && c.op === "select")!;
    const or = read.filters.find((f) => f[0] === "or")![1] as string;
    expect(or).not.toMatch(/[()]/);
    expect(or.split(",").every((part) => part.includes(".ilike.%x id.neq.0%"))).toBe(true);
    expect(read.filters).toContainEqual(["eq", "state", "OK"]);
    expect(writes()).toEqual([]);
  });

  it("find refuses an unknown type and a too-short query without querying", async () => {
    h.replies = ['READ: {"tool":"find","args":{"type":"secrets","query":"abc"}}', 'READ: {"tool":"find","args":{"type":"bill","query":"a"}}', "Done."];
    await askAdminEditor("x");
    expect(h.prompts[1].at(-1)!.content).toMatch(/Unknown type/);
    expect(h.prompts[2].at(-1)!.content).toMatch(/Query too short/);
    expect(world.db.calls.some((c) => c.table === "bills")).toBe(false);
  });
});

describe("executeEditorTool: refused before anything runs", () => {
  it("for a signed-out caller and a plain member", async () => {
    signOut();
    expect(await executeEditorTool("trigger_cron", '{"endpoint":"daily-sync"}')).toEqual({ ok: false, message: "Admins only." });
    signIn({ id: uid(50), role: "member" });
    expect(await executeEditorTool("trigger_cron", '{"endpoint":"daily-sync"}')).toEqual({ ok: false, message: "Admins only." });
    expect(h.ran).toEqual([]);
    expect(world.audits).toEqual([]);
  });

  it("for a tool that is not on the list, invalid JSON, and a hit on the hourly limit", async () => {
    expect(await executeEditorTool("run_sql", "{}")).toEqual({ ok: false, message: 'Tool "run_sql" is not allowed.' });
    expect(await executeEditorTool("trigger_cron", "{nope")).toEqual({ ok: false, message: "Invalid arguments." });
    world.rateAllow = false;
    expect(await executeEditorTool("trigger_cron", '{"endpoint":"daily-sync"}')).toEqual({ ok: false, message: "Too many actions this hour — slow down." });
    expect(rateCallsFor("ai_editor_exec:").at(-1)).toEqual({ key: `ai_editor_exec:${USER_ID}`, max: 30, windowSeconds: 3600 });
    expect(h.ran).toEqual([]);
  });

  it.each(["moderate_campaign", "moderate_alert", "edit_entity"])("%s needs 2FA: refused without a factor and before the code is entered", async (tool) => {
    signOut();
    signIn({ id: uid(51), role: "admin", mfa: "none" });
    expect(await executeEditorTool(tool, "{}")).toMatchObject({ ok: false, message: expect.stringMatching(/Two-factor authentication is required/) });
    signOut();
    signIn({ id: uid(52), role: "admin", mfa: "enrolled" });
    expect(await executeEditorTool(tool, "{}")).toMatchObject({ ok: false, message: expect.stringMatching(/^Two-factor verification required/) });
    expect(h.ran).toEqual([]);
    expect(h.editArgs).toEqual([]);
    expect(world.audits).toEqual([]);
  });
});

describe("executeEditorTool: arguments are validated, and every run is audited", () => {
  it("trigger_cron only accepts the three whitelisted endpoints", async () => {
    expect(await executeEditorTool("trigger_cron", '{"endpoint":"../admin"}')).toEqual({ ok: false, message: 'Unknown endpoint "../admin".' });
    expect(await executeEditorTool("trigger_cron", '{"endpoint":"fire-waves"}')).toMatchObject({ ok: true });
    expect(h.ran).toEqual(["cron:fire-waves"]);
    expect(audited("ai_editor.trigger_cron")).toHaveLength(2);
    expect(audited("ai_editor.trigger_cron")[1].details).toMatchObject({ ok: true, args: { endpoint: "fire-waves" } });
  });

  it("sync_state_legislators needs a two-letter state", async () => {
    expect(await executeEditorTool("sync_state_legislators", '{"state":"Oklahoma"}')).toMatchObject({ ok: false });
    expect(await executeEditorTool("sync_state_legislators", '{"state":"ok"}')).toEqual({ ok: true, message: "Synced OK legislators (3)." });
    expect(h.ran).toEqual(["sync:OK"]);
  });

  it("resolve_queue only accepts the two queues", async () => {
    expect(await executeEditorTool("resolve_queue", '{"queue":"users"}')).toMatchObject({ ok: false });
    expect(await executeEditorTool("resolve_queue", '{"queue":"intel"}')).toMatchObject({ ok: true, message: expect.stringContaining("1 approved, 2 rejected, 3 superseded") });
  });

  it("moderate_campaign validates the id and the decision, then records the reviewer", async () => {
    expect(await executeEditorTool("moderate_campaign", '{"id":"x","decision":"approve"}')).toMatchObject({ ok: false, message: expect.stringMatching(/campaign UUID/) });
    expect(await executeEditorTool("moderate_campaign", `{"id":"${CAMP}","decision":"delete"}`)).toMatchObject({ ok: false, message: expect.stringMatching(/"approve" or "reject"/) });
    expect(h.ran).toEqual([]);
    expect(await executeEditorTool("moderate_campaign", `{"id":"${CAMP}","decision":"approve","reason":"${"r".repeat(500)}"}`)).toMatchObject({ ok: true });
    const t = JSON.parse(h.ran[0].replace("transition:", ""));
    expect(t).toMatchObject({ ids: [CAMP], action: "approve", reviewerId: USER_ID });
    expect(t.reason).toHaveLength(300);
    expect(audited("campaign_approve_via_ai_editor")[0]).toMatchObject({ targetType: "campaign", targetId: CAMP });
  });

  it("moderate_campaign says so when nothing changed, and does not audit a decision that did not happen", async () => {
    h.transition = { affected: 0, error: null };
    expect(await executeEditorTool("moderate_campaign", `{"id":"${CAMP}","decision":"reject"}`)).toMatchObject({ ok: false, message: expect.stringMatching(/Nothing changed/) });
    expect(audited("campaign_reject_via_ai_editor")).toEqual([]);
    expect(audited("ai_editor.moderate_campaign")[0].details).toMatchObject({ ok: false });
  });

  it("moderate_alert refuses an alert that is no longer pending, so a stale confirm can't republish it", async () => {
    seed("policy_alerts", [{ id: ALERT, moderation_status: "rejected" }]);
    expect(await executeEditorTool("moderate_alert", `{"id":"${ALERT}","decision":"approve"}`)).toMatchObject({ ok: false, message: expect.stringMatching(/already rejected/) });
    expect(await executeEditorTool("moderate_alert", `{"id":"${uid(999)}","decision":"approve"}`)).toMatchObject({ ok: false, message: "That alert no longer exists." });
    expect(h.ran).toEqual([]);
  });

  it("moderate_alert approves a pending alert with the note capped at 400", async () => {
    seed("policy_alerts", [{ id: ALERT, moderation_status: "pending" }]);
    expect(await executeEditorTool("moderate_alert", `{"id":"${ALERT}","decision":"approve","note":"${"n".repeat(700)}"}`)).toMatchObject({ ok: true });
    const call = JSON.parse(h.ran[0].replace("approve:", ""));
    expect(call.alertId).toBe(ALERT);
    expect(call.note).toHaveLength(400);
  });

  it("edit_entity hands the edit engine an object of changes only", async () => {
    await executeEditorTool("edit_entity", '{"type":"bill","id":"x","changes":["status","enacted"]}');
    expect(h.editArgs[0]).toEqual({ type: "bill", id: "x", changes: {} });
    await executeEditorTool("edit_entity", '{"type":"bill","id":"x","changes":{"status":"enacted"}}');
    expect(h.editArgs[1]).toEqual({ type: "bill", id: "x", changes: { status: "enacted" } });
  });

  it("a tool that throws is reported as failed and still audited", async () => {
    h.cronThrows = true;
    const out = await executeEditorTool("trigger_cron", '{"endpoint":"daily-sync"}');
    expect(out).toEqual({ ok: false, message: "Failed: cron host unreachable" });
    expect(audited("ai_editor.trigger_cron")[0].details).toMatchObject({ ok: false, message: "Failed: cron host unreachable" });
  });
});
