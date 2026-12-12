/**
 * The campaign "I sent it" writers: logCampaignAction (mailto / call click
 * logging) and sendCampaignViaGmail (the original one-click path).
 *
 * Both write `campaign_actions`, which is what every member's send count, the
 * leaderboards and the 7-day resend lock are computed from. So the things
 * pinned here are the ones that would corrupt those numbers or let a crafted
 * request email an official outside a campaign:
 *   - refused before any write: signed out, read-only mode, unknown campaign,
 *     officials outside the campaign's scope, a full daily cap, a recent send;
 *   - every send reserves one unit of the daily rate limit, and a failed
 *     insert or a failed send gives it back;
 *   - the row written has the expected columns, with text capped.
 *
 * Harness: tests/helpers/write-path.ts. No network, no database.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  world, resetWorld, signIn, signOut, seed, rows, writes, wrote, inserted, rateCallsFor, USER_ID,
} from "./helpers/write-path";

const mail = vi.hoisted(() => ({
  sent: [] as { to: string; subject: string; body: string; fromName: string | null }[],
  integration: { provider: "gmail", account_email: "member@gmail.com" } as { provider: string; account_email: string } | null,
  failWith: null as Error | null,
  revoked: [] as string[],
  screen: { block: false, message: "", category: null as string | null },
}));

vi.mock("@/lib/email/user-send", () => {
  class EmailTokenRevokedError extends Error {
    provider = "gmail";
  }
  return {
    EmailTokenRevokedError,
    getEmailIntegration: async () => mail.integration,
    markEmailIntegrationRevoked: async (_u: string, provider: string) => { mail.revoked.push(provider); },
    sendOnUserBehalf: async (m: { to: string; subject: string; body: string; fromName: string | null }) => {
      if (mail.failWith) throw mail.failWith;
      mail.sent.push({ to: m.to, subject: m.subject, body: m.body, fromName: m.fromName });
    },
  };
});
vi.mock("@/modules/campaigns/letter-blocks", () => ({ screenLetterFrom: async () => mail.screen }));

import { logCampaignAction, sendCampaignViaGmail, getMyCampaignProgress } from "../src/modules/campaigns/actions";
import { EmailTokenRevokedError } from "../src/lib/email/user-send";
import { LOCKED_MESSAGE } from "../src/modules/campaigns/resend-cooldown";

const CAMPAIGN = "camp-1";
const L1 = "leg-1";
const L2 = "leg-2";
const OUTSIDER = "leg-9";

function seedCampaign() {
  seed("campaigns", [{ id: CAMPAIGN, target_legislator_ids: [L1, L2], target_roles: null, state: "OK", target_locality: null }]);
  seed("legislators", [
    { id: L1, state: "OK", role: "state_house", district: "1", full_name: "Jordan Smith", party: null, email: "one@okhouse.gov", active: true, email_changed_at: null },
    { id: L2, state: "OK", role: "state_senate", district: "2", full_name: "Casey Jones", party: null, email: "two@oksenate.gov", active: true, email_changed_at: null },
    { id: OUTSIDER, state: "OK", role: "state_house", district: "9", full_name: "Not In Scope", party: null, email: "nine@okhouse.gov", active: true, email_changed_at: null },
  ]);
}

beforeEach(() => {
  resetWorld();
  mail.sent.length = 0;
  mail.integration = { provider: "gmail", account_email: "member@gmail.com" };
  mail.failWith = null;
  mail.revoked.length = 0;
  mail.screen = { block: false, message: "", category: null };
  seedCampaign();
  signIn({ profile: { full_name: "Pat Member", username: "pat", city: "Tulsa", state: "OK", zip: "74103" } });
});

describe("logCampaignAction: refused before any write", () => {
  const ok = { campaignId: CAMPAIGN, legislatorIds: [L1], method: "mailto" as const };

  it("with no campaign or no officials", async () => {
    expect(await logCampaignAction({ ...ok, campaignId: "" })).toEqual({ error: "Missing inputs." });
    expect(await logCampaignAction({ ...ok, legislatorIds: [] })).toEqual({ error: "Missing inputs." });
    expect(writes()).toEqual([]);
  });

  it("when signed out", async () => {
    signOut();
    expect(await logCampaignAction(ok)).toEqual({ error: "Not signed in." });
    expect(writes()).toEqual([]);
    expect(world.rateCalls).toEqual([]);
  });

  it("in read-only mode", async () => {
    world.readOnly = "The platform is currently in read-only mode.";
    expect(await logCampaignAction(ok)).toEqual({ error: world.readOnly });
    expect(writes()).toEqual([]);
  });

  it("for a campaign that does not exist", async () => {
    expect(await logCampaignAction({ ...ok, campaignId: "nope" })).toEqual({ error: "Campaign not found." });
    expect(writes()).toEqual([]);
  });

  it("when none of the officials belong to the campaign", async () => {
    const out = await logCampaignAction({ ...ok, legislatorIds: [OUTSIDER] });
    expect(out).toEqual({ error: "None of the selected officials are part of this campaign." });
    expect(writes()).toEqual([]);
  });

  it("when the daily cap of 100 is already used", async () => {
    seed("campaign_actions", Array.from({ length: 100 }, (_, i) => ({
      user_id: USER_ID, campaign_id: `other-${i}`, legislator_id: L1, sent_at: new Date().toISOString(),
    })));
    const out = await logCampaignAction(ok);
    expect(out).toMatchObject({ error: expect.stringMatching(/Daily cap reached/) });
    expect(wrote("campaign_actions")).toEqual([]);
  });

  it("when this campaign already went to that official inside the cooldown", async () => {
    seed("campaign_actions", [{ user_id: USER_ID, campaign_id: CAMPAIGN, legislator_id: L1, sent_at: new Date().toISOString() }]);
    const out = await logCampaignAction(ok);
    expect(out).toEqual({ error: LOCKED_MESSAGE });
    expect(wrote("campaign_actions")).toEqual([]);
  });

  it("when the atomic daily-cap reservation is refused", async () => {
    world.rateAllow = false;
    const out = await logCampaignAction(ok);
    expect(out).toMatchObject({ error: expect.stringMatching(/Daily cap reached/) });
    expect(wrote("campaign_actions")).toEqual([]);
  });
});

describe("logCampaignAction: the write", () => {
  it("writes one campaign_actions row per official, with the expected columns", async () => {
    const out = await logCampaignAction({
      campaignId: CAMPAIGN, legislatorIds: [L1, L2, OUTSIDER], method: "mailto",
      subject: "S".repeat(500), body: "B".repeat(9000), isNonResident: true,
      recordNonce: "abcdefghijklmnop",
    });
    // The outsider is dropped by scope, not trusted.
    expect(out).toEqual({ count: 2, skipped: 0 });
    const call = wrote("campaign_actions", "insert");
    expect(call).toHaveLength(1);
    const payload = call[0].payload as Record<string, unknown>[];
    expect(payload.map((r) => r.legislator_id)).toEqual([L1, L2]);
    expect(payload[0]).toMatchObject({
      user_id: USER_ID, campaign_id: CAMPAIGN, method: "mailto", is_non_resident: true, referred_from: null,
      record_nonce: "abcdefghijklmnop",
    });
    expect((payload[0].subject as string).length).toBe(200);
    expect((payload[0].body as string).length).toBe(5000);
    expect(call[0].actor).toBe("user");
  });

  it("reserves one rate-limit unit per official under the user's daily key", async () => {
    await logCampaignAction({ campaignId: CAMPAIGN, legislatorIds: [L1, L2], method: "call" });
    expect(world.rateCalls).toEqual([
      { key: `campaign:send:user:${USER_ID}`, max: 100, windowSeconds: 86400 },
      { key: `campaign:send:user:${USER_ID}`, max: 100, windowSeconds: 86400 },
    ]);
  });

  it("logs only as many officials as the reservation allowed", async () => {
    let n = 0;
    world.rateAllow = () => ++n <= 1;
    const out = await logCampaignAction({ campaignId: CAMPAIGN, legislatorIds: [L1, L2], method: "call" });
    expect(out).toEqual({ count: 1, skipped: 1 });
    expect(rows("campaign_actions").map((r) => r.legislator_id)).toEqual([L1]);
  });

  it("keeps the record nonce for mailto only", async () => {
    const nonce = "abcdefghijklmnop";
    await logCampaignAction({ campaignId: CAMPAIGN, legislatorIds: [L1], method: "mailto", recordNonce: nonce });
    expect(inserted("campaign_actions").record_nonce).toBe(nonce);
    world.db.tables.campaign_actions = [];
    world.db.calls = [];
    await logCampaignAction({ campaignId: CAMPAIGN, legislatorIds: [L2], method: "call", recordNonce: nonce });
    expect(inserted("campaign_actions").record_nonce).toBeNull();
  });

  it("gives the reserved units back when the insert fails", async () => {
    world.db.failOn["campaign_actions.insert"] = "boom";
    const out = await logCampaignAction({ campaignId: CAMPAIGN, legislatorIds: [L1, L2], method: "mailto" });
    expect(out).toEqual({ error: "boom" });
    expect(world.rateReleased).toEqual([{ key: `campaign:send:user:${USER_ID}`, n: 2 }]);
  });
});

describe("sendCampaignViaGmail: refused before any mail or write", () => {
  const ok = { campaignId: CAMPAIGN, subject: "Please vote no", bodyTemplate: "Dear {{recipient_title}} {{recipient_last_name}},\n\nNo.\n\n{{full_name}}", targetIds: [L1, L2] };
  const nothingWent = () => {
    expect(mail.sent).toEqual([]);
    expect(wrote("campaign_actions")).toEqual([]);
  };

  it("with no targets", async () => {
    expect(await sendCampaignViaGmail({ ...ok, targetIds: [] })).toEqual({ error: "No targets." });
    nothingWent();
  });

  it("when signed out", async () => {
    signOut();
    expect(await sendCampaignViaGmail(ok)).toEqual({ error: "Not signed in." });
    nothingWent();
  });

  it("when the letter screen blocks it", async () => {
    mail.screen = { block: true, message: "That letter can't be sent.", category: "ban" };
    expect(await sendCampaignViaGmail(ok)).toEqual({ error: "That letter can't be sent." });
    nothingWent();
  });

  it("for an unknown campaign", async () => {
    expect(await sendCampaignViaGmail({ ...ok, campaignId: "nope" })).toEqual({ error: "Campaign not found." });
    nothingWent();
  });

  it("with no connected mailbox", async () => {
    mail.integration = null;
    expect(await sendCampaignViaGmail(ok)).toMatchObject({ error: expect.stringMatching(/No email provider connected/) });
    nothingWent();
  });

  it("when everyone selected is inside the resend cooldown", async () => {
    seed("campaign_actions", [L1, L2].map((l) => ({ user_id: USER_ID, campaign_id: CAMPAIGN, legislator_id: l, sent_at: new Date().toISOString() })));
    expect(await sendCampaignViaGmail(ok)).toEqual({ error: LOCKED_MESSAGE });
    nothingWent();
  });

  it("when the selected officials are outside the campaign's scope", async () => {
    expect(await sendCampaignViaGmail({ ...ok, targetIds: [OUTSIDER] })).toEqual({ error: "None of the selected officials are part of this campaign." });
    nothingWent();
  });

  it("when no in-scope official has a mailbox (contact-form only)", async () => {
    world.db.tables.legislators.forEach((l) => { l.email = "https://www.okhouse.gov/contact"; });
    expect(await sendCampaignViaGmail(ok)).toEqual({ error: "None of the selected targets have a sendable email." });
    nothingWent();
  });

  it("when the daily cap is already used", async () => {
    seed("campaign_actions", Array.from({ length: 100 }, (_, i) => ({
      user_id: USER_ID, campaign_id: `other-${i}`, legislator_id: L1, sent_at: new Date().toISOString(),
    })));
    expect(await sendCampaignViaGmail(ok)).toMatchObject({ error: expect.stringMatching(/Daily cap reached/) });
    nothingWent();
  });

  it("when the atomic reservation is refused for the first letter", async () => {
    world.rateAllow = false;
    expect(await sendCampaignViaGmail(ok)).toMatchObject({ error: expect.stringMatching(/Daily cap reached/) });
    nothingWent();
  });
});

describe("sendCampaignViaGmail: the send", () => {
  const ok = { campaignId: CAMPAIGN, subject: "Please vote no", bodyTemplate: "Dear {{recipient_title}} {{recipient_last_name}},\n\nNo.\n\n{{full_name}}", targetIds: [L1, L2] };

  it("sends one personalised letter each, reserves one unit each, and logs platform_email rows", async () => {
    const out = await sendCampaignViaGmail({ ...ok, isNonResident: false });
    expect(out).toMatchObject({ ok: true, sent: 2, failed: 0, skippedAlreadySent: 0 });
    expect(mail.sent.map((m) => m.to)).toEqual(["one@okhouse.gov", "two@oksenate.gov"]);
    expect(mail.sent[0].fromName).toBe("Pat Member");
    expect(mail.sent[0].body).toMatch(/Smith/);
    expect(mail.sent[0].body).not.toMatch(/\{\{/);
    expect(rateCallsFor("campaign:send:user:")).toHaveLength(2);
    const log = wrote("campaign_actions", "insert");
    expect(log).toHaveLength(1);
    const payload = log[0].payload as Record<string, unknown>[];
    expect(payload.map((r) => r.legislator_id)).toEqual([L1, L2]);
    expect(payload[0]).toMatchObject({ user_id: USER_ID, campaign_id: CAMPAIGN, method: "platform_email", subject: "Please vote no", is_non_resident: false });
    // The mailbox's last-used stamp is the only other write.
    expect(wrote("email_integrations", "update")).toHaveLength(1);
  });

  it("skips targets already sent inside the cooldown and says how many", async () => {
    seed("campaign_actions", [{ user_id: USER_ID, campaign_id: CAMPAIGN, legislator_id: L1, sent_at: new Date().toISOString() }]);
    const out = await sendCampaignViaGmail(ok);
    expect(out).toMatchObject({ ok: true, sent: 1, skippedAlreadySent: 1 });
    expect(mail.sent.map((m) => m.to)).toEqual(["two@oksenate.gov"]);
  });

  it("caps the logged subject at 200 and body at 5000 characters", async () => {
    await sendCampaignViaGmail({ ...ok, subject: "S".repeat(400), bodyTemplate: "B".repeat(9000) });
    const row = inserted("campaign_actions");
    expect((row.subject as string).length).toBe(200);
    expect((row.body as string).length).toBe(5000);
  });

  it("a failed send is refunded, not logged, and the batch carries on", async () => {
    mail.failWith = new Error("smtp down");
    const out = await sendCampaignViaGmail(ok);
    expect(out).toMatchObject({ ok: true, sent: 0, failed: 2 });
    expect(world.rateReleased).toHaveLength(2);
    expect(wrote("campaign_actions")).toEqual([]);
  });

  it("a revoked mailbox stops the batch, marks the connection, and logs nothing", async () => {
    mail.failWith = new EmailTokenRevokedError("gmail");
    const out = await sendCampaignViaGmail(ok);
    expect(out).toMatchObject({ error: expect.stringMatching(/expired or was revoked/) });
    expect(mail.revoked).toEqual(["gmail"]);
    expect(world.rateReleased).toHaveLength(1);
    expect(wrote("campaign_actions")).toEqual([]);
  });

  it("stops mid-batch when the reservation runs out, keeping what already went", async () => {
    let n = 0;
    world.rateAllow = () => ++n <= 1;
    const out = await sendCampaignViaGmail(ok);
    expect(out).toMatchObject({ ok: true, sent: 1 });
    expect(mail.sent).toHaveLength(1);
    expect((inserted("campaign_actions").legislator_id)).toBe(L1);
  });
});

describe("the resend lock reopens (resend-cooldown.ts)", () => {
  const DAY = 86_400_000;
  const sentAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString();
  const locked = (days: number) => seed("campaign_actions", [{ user_id: USER_ID, campaign_id: CAMPAIGN, legislator_id: L1, sent_at: sentAgo(days) }]);
  const tryLog = () => logCampaignAction({ campaignId: CAMPAIGN, legislatorIds: [L1], method: "call" });

  it("stays locked for a recent send", async () => {
    locked(3);
    expect(await tryLog()).toEqual({ error: LOCKED_MESSAGE });
  });

  it("opens again after 60 days", async () => {
    locked(61);
    expect(await tryLog()).toEqual({ count: 1, skipped: 0 });
  });

  it("opens when a campaign admin starts a new round after the send", async () => {
    locked(10);
    world.db.tables.campaigns[0].round_started_at = sentAgo(2);
    expect(await tryLog()).toEqual({ count: 1, skipped: 0 });
  });

  it("opens when the official's email was fixed after the send", async () => {
    locked(10);
    world.db.tables.legislators.find((l) => l.id === L1)!.email_changed_at = sentAgo(2);
    expect(await tryLog()).toEqual({ count: 1, skipped: 0 });
  });

  it("opens when the campaign's bill moved after the send, but only once the send is a week old", async () => {
    seed("bills", [{ id: "bill-1", last_action_at: sentAgo(1) }]);
    world.db.tables.campaigns[0].bill_id = "bill-1";
    locked(3);
    expect(await tryLog()).toEqual({ error: LOCKED_MESSAGE });
    world.db.tables.campaign_actions = [];
    locked(9);
    expect(await tryLog()).toEqual({ count: 1, skipped: 0 });
  });
});

describe("getMyCampaignProgress", () => {
  it("is empty for a signed-out visitor and writes nothing", async () => {
    signOut();
    expect(await getMyCampaignProgress(CAMPAIGN)).toEqual({ sentLegislatorIds: [], lastSentAt: null });
    expect(writes()).toEqual([]);
  });

  it("lists only the caller's own cooling-down sends", async () => {
    const now = new Date().toISOString();
    seed("campaign_actions", [
      { user_id: USER_ID, campaign_id: CAMPAIGN, legislator_id: L1, sent_at: now },
      { user_id: "someone-else", campaign_id: CAMPAIGN, legislator_id: L2, sent_at: now },
    ]);
    const out = await getMyCampaignProgress(CAMPAIGN);
    expect(out.sentLegislatorIds).toEqual([L1]);
    expect(out.lastSentAt).toBe(now);
  });
});
