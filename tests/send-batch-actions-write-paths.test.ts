/**
 * The durable send queue's server actions (migration 0248).
 *
 * These are the ONLY user-space writers to campaign_send_batches / _items, and
 * that queue drives real email out of a member's own mailbox. If a crafted call
 * got past them, iKratom would be a spam relay wearing the member's From:
 * address. So the things pinned here:
 *   - a signed-out caller, a double-click, a malformed id, an unknown or
 *     inactive campaign, a missing mailbox, an oversized or blocked letter and a
 *     letter with unfilled {{fields}} are all refused before any batch is written;
 *   - recipients and addresses come from the database, never from the browser:
 *     out-of-scope ids and contact-form-only officials are dropped, and a
 *     batch's items carry the DB's address;
 *   - a batch whose items fail to write is rolled back, not left half-built;
 *   - cancelling is scoped to the caller's own batch in the WHERE clause.
 *
 * Harness: tests/helpers/write-path.ts. No network, no database.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  world, resetWorld, signIn, signOut, seed, rows, writes, wrote, inserted, rateCallsFor, USER_ID,
} from "./helpers/write-path";

const h = vi.hoisted(() => ({
  integration: { provider: "gmail", account_email: "member@gmail.com" } as { provider: string; account_email: string } | null,
  screen: { block: false, message: "", category: null as string | null },
  leaseSeeded: [] as string[],
  driven: [] as unknown[],
}));

vi.mock("@/lib/email/user-send", () => ({ getEmailIntegration: async () => h.integration }));
vi.mock("@/modules/campaigns/letter-blocks", () => ({ screenLetterFrom: async () => h.screen }));
vi.mock("@/modules/campaigns/drain-lease", () => ({ ensureDrainLeaseRow: async (u: string) => { h.leaseSeeded.push(u); } }));
vi.mock("@/modules/campaigns/drive-queue", () => ({ driveMemberQueue: async (...a: unknown[]) => { h.driven.push(a); } }));
vi.mock("@/modules/campaigns/safe-mode", () => ({ getSafeMode: async () => null }));

import { LOCKED_MESSAGE } from "../src/modules/campaigns/resend-cooldown";
import {
  enqueueCampaignSend, cancelBatch, setProviderTier, checkLetter, continueMySend, getSendAllowance,
} from "../src/modules/campaigns/send-batch-actions";

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const L1 = uid(1);
const L2 = uid(2);
const L3 = uid(3);
const L_FORM = uid(4);
const OUTSIDER = uid(9);
const BATCH = uid(50);
const TEMPLATE_BODY = "Dear {{recipient_title}} {{recipient_last_name}},\n\nPlease vote no.\n\n{{full_name}}";

const ok = () => ({ campaignSlug: "stop-hb-1", legislatorIds: [L1, L2] });

beforeEach(() => {
  resetWorld();
  h.integration = { provider: "gmail", account_email: "member@gmail.com" };
  h.screen = { block: false, message: "", category: null };
  h.leaseSeeded.length = 0;
  h.driven.length = 0;
  signIn({ profile: { full_name: "Pat Member", username: "pat", city: "Tulsa", state: "OK", zip: "74103", email_provider_tier: null } });
  seed("campaigns", [{
    id: "camp-1", slug: "stop-hb-1", title: "Stop HB 1", state: "OK", active: true,
    target_locality: null, target_roles: null, target_legislator_ids: [L1, L2, L3, L_FORM],
    subject_template: "Please oppose HB 1", body_template: TEMPLATE_BODY,
  }]);
  const leg = (id: string, n: number, email: string) => ({
    id, state: "OK", role: "state_house", district: String(n), full_name: `Jordan Smith${n}`, party: null,
    email, level: "state", locality: null, body: null, title: null, active: true,
  });
  seed("legislators", [
    leg(L1, 1, "one@okhouse.gov"), leg(L2, 2, "two@okhouse.gov"), leg(L3, 3, "three@okhouse.gov"),
    leg(L_FORM, 4, "https://www.okhouse.gov/contact"), leg(OUTSIDER, 9, "nine@okhouse.gov"),
  ]);
});

const nothingQueued = () => {
  expect(wrote("campaign_send_batches")).toEqual([]);
  expect(wrote("campaign_send_batch_items")).toEqual([]);
  expect(h.leaseSeeded).toEqual([]);
};

describe("enqueueCampaignSend: refused before anything is queued", () => {
  it("when signed out", async () => {
    signOut();
    expect(await enqueueCampaignSend(ok())).toEqual({ ok: false, error: "Sign in to send." });
    nothingQueued();
    expect(world.rateCalls).toEqual([]);
  });

  it("on a second click inside ten seconds (the rate limiter says no)", async () => {
    world.rateAllow = false;
    expect(await enqueueCampaignSend(ok())).toMatchObject({ ok: false, error: expect.stringMatching(/Slow down/) });
    expect(world.rateCalls).toEqual([{ key: `campaign:enqueue:${USER_ID}`, max: 3, windowSeconds: 10 }]);
    nothingQueued();
  });

  it("when no id is a real uuid", async () => {
    const out = await enqueueCampaignSend({ ...ok(), legislatorIds: ["", "x", "DROP TABLE", "123"] });
    expect(out).toEqual({ ok: false, error: "Pick at least one recipient." });
    nothingQueued();
  });

  it("for an unknown campaign, and for one that is no longer active", async () => {
    expect(await enqueueCampaignSend({ ...ok(), campaignSlug: "nope" })).toEqual({ ok: false, error: "Campaign not found." });
    world.db.tables.campaigns[0].active = false;
    expect(await enqueueCampaignSend(ok())).toEqual({ ok: false, error: "This campaign is no longer active." });
    nothingQueued();
  });

  it("with no connected mailbox", async () => {
    h.integration = null;
    expect(await enqueueCampaignSend(ok())).toMatchObject({ ok: false, error: expect.stringMatching(/Connect Gmail or Outlook/) });
    nothingQueued();
  });

  it("for a custom letter with no subject", async () => {
    expect(await enqueueCampaignSend({ ...ok(), subject: "  ", body: "Hello" })).toEqual({ ok: false, error: "Add a subject line before sending." });
    nothingQueued();
  });

  it("for a custom letter over 300 characters of subject or 12,000 of body", async () => {
    const tooLong = { ok: false, error: "That message is too long to send. Trim it and try again." };
    expect(await enqueueCampaignSend({ ...ok(), subject: "S".repeat(301), body: "Hello" })).toEqual(tooLong);
    expect(await enqueueCampaignSend({ ...ok(), subject: "Hi", body: "B".repeat(12_001) })).toEqual(tooLong);
    nothingQueued();
  });

  it("for a custom letter the screen blocks", async () => {
    h.screen = { block: true, message: "That letter can't be sent.", category: "ban" };
    const out = await enqueueCampaignSend({ ...ok(), subject: "Hi", body: "Hello" });
    expect(out).toMatchObject({ ok: false, error: expect.stringContaining("That letter can't be sent.") });
    nothingQueued();
  });

  it("for a letter that would go out with {{fields}} we can't fill", async () => {
    const out = await enqueueCampaignSend({ ...ok(), subject: "Hi", body: "Dear {{mystery_field}}, vote no." });
    expect(out).toMatchObject({ ok: false, error: expect.stringContaining("{{mystery_field}}") });
    nothingQueued();
  });

  it("when none of the ids are in the campaign's scope, and says so instead of 'already sent'", async () => {
    const out = await enqueueCampaignSend({ ...ok(), legislatorIds: [OUTSIDER] });
    expect(out).toEqual({ ok: false, error: expect.stringMatching(/None of those officials are on this campaign/) });
    expect(out).not.toEqual({ ok: false, error: LOCKED_MESSAGE });
    nothingQueued();
  });

  it("when the only official named has no email address, and says so instead of 'already sent'", async () => {
    const out = await enqueueCampaignSend({ ...ok(), legislatorIds: [L_FORM] });
    expect(out).toEqual({ ok: false, error: expect.stringMatching(/email address on file/) });
    nothingQueued();
  });

  it("when every sendable official was already written to for this campaign", async () => {
    seed("campaign_actions", [L1, L2].map((l) => ({ user_id: USER_ID, campaign_id: "camp-1", legislator_id: l, sent_at: new Date().toISOString() })));
    expect(await enqueueCampaignSend(ok())).toEqual({ ok: false, error: LOCKED_MESSAGE });
    nothingQueued();
  });
});

describe("enqueueCampaignSend: the batch", () => {
  it("writes one batch and one item per official, with addresses from the database", async () => {
    // The browser may only name ids; whatever else it sends is ignored.
    const out = await enqueueCampaignSend({ ...ok(), legislatorIds: [L1, L2, L1, OUTSIDER, L_FORM] });
    expect(out).toMatchObject({ ok: true, total: 2, skippedOutOfScope: 1, skippedNoEmail: 1, skippedAlreadySent: 0 });
    const batch = inserted("campaign_send_batches");
    expect(batch).toMatchObject({
      user_id: USER_ID, campaign_id: "camp-1", provider: "gmail", status: "queued", total_count: 2,
      subject_template: "Please oppose HB 1", body_template: TEMPLATE_BODY,
    });
    const items = wrote("campaign_send_batch_items", "insert")[0].payload as Record<string, unknown>[];
    expect(items).toEqual([
      { batch_id: expect.any(String), legislator_id: L1, email: "one@okhouse.gov" },
      { batch_id: expect.any(String), legislator_id: L2, email: "two@okhouse.gov" },
    ]);
    expect(items[0].batch_id).toBe((out as { batchId: string }).batchId);
    // Service role writes, and the lease row is seeded before anything drains.
    expect(wrote("campaign_send_batches")[0].actor).toBe("service");
    expect(h.leaseSeeded).toEqual([USER_ID]);
  });

  it("a member's own words are snapshotted instead of the campaign template", async () => {
    await enqueueCampaignSend({ ...ok(), subject: "My subject", body: "Dear {{recipient_last_name}}, no.\n\n{{full_name}}" });
    expect(inserted("campaign_send_batches")).toMatchObject({
      subject_template: "My subject", body_template: "Dear {{recipient_last_name}}, no.\n\n{{full_name}}",
    });
  });

  it("at most 1000 ids reach the lookup, and only active officials", async () => {
    await enqueueCampaignSend({ ...ok(), legislatorIds: Array.from({ length: 1200 }, (_, i) => uid(1000 + i)) });
    const lookup = world.db.calls.find((c) => c.table === "legislators" && c.op === "select")!;
    const inFilter = lookup.filters.find((f) => f[0] === "in")!;
    expect((inFilter[2] as string[]).length).toBe(1000);
    expect(lookup.filters).toContainEqual(["eq", "active", true]);
  });

  it("rolls the batch back when its recipients can't be written", async () => {
    world.db.failOn["campaign_send_batch_items.insert"] = "disk full";
    const out = await enqueueCampaignSend(ok());
    expect(out).toEqual({ ok: false, error: "Could not queue the recipients. Nothing was sent." });
    const del = wrote("campaign_send_batches", "delete");
    expect(del).toHaveLength(1);
    expect(del[0].filters).toContainEqual(["eq", "id", expect.any(String)]);
    expect(rows("campaign_send_batches")).toEqual([]);
    expect(h.leaseSeeded).toEqual([]);
  });

  it("reports a batch that could not be created", async () => {
    world.db.failOn["campaign_send_batches.insert"] = "nope";
    expect(await enqueueCampaignSend(ok())).toEqual({ ok: false, error: "Could not queue the send. Try again." });
    expect(wrote("campaign_send_batch_items")).toEqual([]);
  });
});

describe("cancelBatch", () => {
  const mine = () => seed("campaign_send_batches", [{ id: BATCH, user_id: USER_ID, status: "sending" }]);

  it("refuses a signed-out caller and a malformed id before writing", async () => {
    signOut();
    expect(await cancelBatch(BATCH)).toEqual({ ok: false, error: "Sign in." });
    signIn({ id: uid(77) });
    expect(await cancelBatch("not-a-uuid")).toEqual({ ok: false, error: "Bad batch id." });
    expect(writes()).toEqual([]);
  });

  it("cancels the caller's own batch and skips its pending items", async () => {
    mine();
    seed("campaign_send_batch_items", [
      { id: "i1", batch_id: BATCH, status: "pending" },
      { id: "i2", batch_id: BATCH, status: "sent" },
    ]);
    expect(await cancelBatch(BATCH)).toEqual({ ok: true });
    expect(rows("campaign_send_batches")[0]).toMatchObject({ status: "cancelled", pause_reason: "Cancelled by you." });
    expect(rows("campaign_send_batch_items").map((r) => r.status)).toEqual(["skipped", "sent"]);
    // Ownership lives in the WHERE clause, not in trust.
    expect(wrote("campaign_send_batches", "update")[0].filters).toContainEqual(["eq", "user_id", USER_ID]);
  });

  it("will not touch someone else's batch or its items", async () => {
    seed("campaign_send_batches", [{ id: BATCH, user_id: uid(88), status: "sending" }]);
    seed("campaign_send_batch_items", [{ id: "i1", batch_id: BATCH, status: "pending" }]);
    expect(await cancelBatch(BATCH)).toEqual({ ok: false, error: "That batch is already finished." });
    expect(rows("campaign_send_batches")[0].status).toBe("sending");
    expect(rows("campaign_send_batch_items")[0].status).toBe("pending");
    expect(wrote("campaign_send_batch_items")).toEqual([]);
  });

  it("will not 'cancel' a batch that already finished", async () => {
    seed("campaign_send_batches", [{ id: BATCH, user_id: USER_ID, status: "complete" }]);
    expect(await cancelBatch(BATCH)).toEqual({ ok: false, error: "That batch is already finished." });
  });

  it("reports a database error", async () => {
    mine();
    world.db.failOn["campaign_send_batches.update"] = "boom";
    expect(await cancelBatch(BATCH)).toEqual({ ok: false, error: "Could not cancel." });
  });
});

describe("setProviderTier", () => {
  it("is refused when signed out, and for a tier we don't know", async () => {
    signOut();
    expect(await setProviderTier("gmail_free")).toEqual({ ok: false, error: "Sign in." });
    signIn({ id: uid(77) });
    expect(await setProviderTier("unlimited" as never)).toEqual({ ok: false, error: "Unknown provider tier." });
    expect(writes()).toEqual([]);
  });

  it("saves a known tier on the caller's own profile only, and null clears it", async () => {
    expect(await setProviderTier("gmail_workspace")).toEqual({ ok: true });
    expect(rows("profiles")[0].email_provider_tier).toBe("gmail_workspace");
    expect(wrote("profiles", "update")[0].filters).toContainEqual(["eq", "id", USER_ID]);
    expect(await setProviderTier(null)).toEqual({ ok: true });
    expect(rows("profiles")[0].email_provider_tier).toBeNull();
  });

  it("reports a failed save", async () => {
    world.db.failOn["profiles.update"] = "boom";
    expect(await setProviderTier("gmail_free")).toEqual({ ok: false, error: "Could not save." });
  });
});

describe("checkLetter", () => {
  it("lets a signed-out visitor through without screening", async () => {
    signOut();
    h.screen = { block: true, message: "blocked", category: "ban" };
    expect(await checkLetter("s", "b")).toEqual({ ok: true, message: "" });
  });

  it("rate-limits the screen at 30 per ten minutes and fails open", async () => {
    world.rateAllow = false;
    h.screen = { block: true, message: "blocked", category: "ban" };
    expect(await checkLetter("s", "b")).toEqual({ ok: true, message: "" });
    expect(rateCallsFor("letter:screen:")).toEqual([{ key: `letter:screen:${USER_ID}`, max: 30, windowSeconds: 600 }]);
  });

  it("reports what the screen decided", async () => {
    h.screen = { block: true, message: "That letter can't be sent.", category: "ban" };
    expect(await checkLetter("s", "b")).toEqual({ ok: false, message: "That letter can't be sent." });
  });
});

describe("continueMySend", () => {
  it("does nothing for a signed-out caller or a malformed id", async () => {
    signOut();
    expect(await continueMySend("stop-hb-1", BATCH)).toBeNull();
    signIn({ id: uid(77) });
    expect(await continueMySend("stop-hb-1", "nope")).toBeNull();
    expect(h.driven).toEqual([]);
  });

  it("never drives someone else's batch", async () => {
    seed("campaign_send_batches", [{ id: BATCH, user_id: uid(88), campaign_id: "camp-1", status: "sending" }]);
    expect(await continueMySend("stop-hb-1", BATCH)).toBeNull();
    expect(h.driven).toEqual([]);
  });

  it("drives the caller's own unfinished batch, and not a finished one", async () => {
    seed("campaign_send_batches", [{ id: BATCH, user_id: USER_ID, campaign_id: "camp-1", status: "sending", total_count: 2, sent_count: 0, failed_count: 0 }]);
    await continueMySend("stop-hb-1", BATCH);
    expect(h.driven).toHaveLength(1);
    world.db.tables.campaign_send_batches[0].status = "complete";
    await continueMySend("stop-hb-1", BATCH);
    expect(h.driven).toHaveLength(1);
  });
});

describe("getSendAllowance", () => {
  it("is null with no mailbox, and counts only the caller's platform sends from the last day", async () => {
    signOut();
    expect(await getSendAllowance()).toBeNull();
    signIn({ id: uid(77) });
    h.integration = null;
    expect(await getSendAllowance()).toBeNull();
    h.integration = { provider: "gmail", account_email: "member@gmail.com" };
    seed("campaign_actions", [
      { user_id: uid(77), method: "platform_email", sent_at: new Date().toISOString() },
      { user_id: uid(77), method: "mailto", sent_at: new Date().toISOString() },
      { user_id: uid(78), method: "platform_email", sent_at: new Date().toISOString() },
    ]);
    expect(await getSendAllowance()).toMatchObject({ used: 1 });
  });
});
