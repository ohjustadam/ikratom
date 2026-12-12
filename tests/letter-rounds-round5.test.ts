/**
 * PJ round 5 (2026-12-06), letter rounds and setup:
 *   idea 5: a second round on a stalled bill (60 days, or the bill moves);
 *   idea 6: "Start a new round" on a campaign (the federal campaign);
 *   idea 1: the setup and refresher pop-up (owner decision 4);
 *   bug 11: "this official asked to be written at another address".
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { sendStillLocks, coolingTargets, ROUND_DAYS } from "../src/modules/campaigns/resend-cooldown";
import { shouldShowRefresher, cameBackAfterAWeek, refresherPathAllowed, REFRESHER_WEEK_MS } from "../src/lib/setup-refresher";
import { addressReportInput, correctionNote } from "../src/modules/officials/address-report";
import { rejectedEmails } from "../scripts/lib/legislator-contacts.mjs";

const DAY = 24 * 3600 * 1000;
const NOW = Date.parse("2026-12-08T12:00:00Z");
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();
const none = { roundStartedAt: null, billLastActionAt: null };

describe("the already-sent lock (ideas 5 and 6)", () => {
  it("locks a recent send", () => {
    expect(sendStillLocks(ago(3), null, none, NOW)).toBe(true);
    expect(sendStillLocks(ago(30), null, none, NOW)).toBe(true);
  });

  it(`opens after ${ROUND_DAYS} days, where a batch send used to lock forever`, () => {
    expect(sendStillLocks(ago(ROUND_DAYS), null, none, NOW)).toBe(false);
  });

  it("opens when the bill records a new action, once the send is a week old", () => {
    const moved = { roundStartedAt: null, billLastActionAt: ago(1) };
    expect(sendStillLocks(ago(10), null, moved, NOW)).toBe(false);
    // A bill moving daily in session can't make the campaign a daily mailing.
    expect(sendStillLocks(ago(3), null, moved, NOW)).toBe(true);
    // An action from before the send changes nothing.
    expect(sendStillLocks(ago(10), null, { roundStartedAt: null, billLastActionAt: ago(20) }, NOW)).toBe(true);
  });

  it("opens at once when a new round starts after the send", () => {
    expect(sendStillLocks(ago(2), null, { roundStartedAt: ago(1), billLastActionAt: null }, NOW)).toBe(false);
    // A send in the new round locks again.
    expect(sendStillLocks(ago(1), null, { roundStartedAt: ago(2), billLastActionAt: null }, NOW)).toBe(true);
  });

  it("still opens an official whose email changed after the send (round 4)", () => {
    expect(sendStillLocks(ago(2), ago(1), none, NOW)).toBe(false);
  });

  it("applies per official", () => {
    const locked = coolingTargets(
      [{ legislator_id: "a", sent_at: ago(2) }, { legislator_id: "b", sent_at: ago(61) }, { legislator_id: null, sent_at: ago(1) }],
      new Map(), none, NOW,
    );
    expect([...locked]).toEqual(["a"]);
  });

  const actions = readFileSync("src/modules/campaigns/actions.ts", "utf8");
  const batch = readFileSync("src/modules/campaigns/send-batch-actions.ts", "utf8");
  const admin = readFileSync("src/modules/admin/campaign-actions.ts", "utf8");

  it("one-off sends, batches and the badges all use the one rule", () => {
    expect(actions).toMatch(/lockedTargets\(supabase, userId, campaignId\)/);
    expect(actions).toMatch(/lockedTargets\(supabase, user\.id, campaignId\)/);
    expect(batch).toMatch(/lockedTargets\(admin, user\.id, campaign\.id\)/);
    // The old all-time batch lock is gone.
    expect(batch).not.toMatch(/Never write to the same office twice for one campaign/);
  });

  it("starting a round is checked, gated and audited like an edit", () => {
    const fn = admin.slice(admin.indexOf("export async function startCampaignRound"));
    expect(fn).toMatch(/getCreatorContext\(\{ require: "author_campaigns" \}\)/);
    expect(fn).toMatch(/requireMfaForMutation\(ctx\)/);
    expect(fn).toMatch(/canEditCampaign\(/);
    expect(fn).toMatch(/action: "campaign_new_round"/);
  });
});

describe("the setup and refresher pop-up (idea 1)", () => {
  const base = { now: NOW, path: "/campaigns", emailConnected: true, never: false, lastShown: null, due: false };

  it("shows to a member with no connected sender", () => {
    expect(shouldShowRefresher({ ...base, emailConnected: false })).toBe(true);
  });

  it("shows to a member back after 7+ days away, and not otherwise", () => {
    expect(shouldShowRefresher({ ...base, due: true })).toBe(true);
    expect(shouldShowRefresher(base)).toBe(false);
    expect(cameBackAfterAWeek(NOW, NOW - REFRESHER_WEEK_MS)).toBe(true);
    expect(cameBackAfterAWeek(NOW, NOW - 6 * DAY)).toBe(false);
    expect(cameBackAfterAWeek(NOW, null)).toBe(false);
  });

  it("at most once a week, never after Don't show again", () => {
    expect(shouldShowRefresher({ ...base, emailConnected: false, lastShown: NOW - 3 * DAY })).toBe(false);
    expect(shouldShowRefresher({ ...base, emailConnected: false, lastShown: NOW - 8 * DAY })).toBe(true);
    expect(shouldShowRefresher({ ...base, emailConnected: false, never: true })).toBe(false);
  });

  it("stays off the dashboard tour, account settings and sign-in pages", () => {
    for (const p of ["/dashboard", "/account", "/account/character", "/login", "/admin/campaigns"]) {
      expect(refresherPathAllowed(p), p).toBe(false);
    }
    for (const p of ["/", "/campaigns", "/campaigns/some-slug", "/states/LA"]) expect(refresherPathAllowed(p), p).toBe(true);
  });

  it("the campaign message box opens expanded", () => {
    expect(readFileSync("src/modules/campaigns/components/CampaignAction.tsx", "utf8")).toMatch(/const \[editing, setEditing\] = useState\(true\)/);
  });
});

describe("official address reports (bug 11)", () => {
  const id = "3b83297c-800a-4a72-a2a1-e4cc795a8e37";

  it("cleans an address pasted out of an auto-reply", () => {
    expect(addressReportInput({ legislatorId: id, email: " <Rod.Pelton@Example.gov>. " })).toEqual({
      legislatorId: id, email: "rod.pelton@example.gov", note: null,
    });
    expect(addressReportInput({ legislatorId: id, email: "mailto:a@b.org", note: " x " })).toMatchObject({ email: "a@b.org", note: "x" });
  });

  it("refuses a bad id or address", () => {
    expect(addressReportInput({ legislatorId: "nope", email: "a@b.org" })).toHaveProperty("error");
    expect(addressReportInput({ legislatorId: id, email: "not an email" })).toHaveProperty("error");
    expect(addressReportInput({ legislatorId: id, email: "https://x.gov/contact" })).toHaveProperty("error");
  });

  it("an applied report keeps the old address from coming back on the next sync", () => {
    const line = correctionNote("rod.pelton.senate@coleg.gov", "rod@example.gov", "2026-12-08");
    expect([...rejectedEmails(line)]).toEqual(["rod.pelton.senate@coleg.gov"]);
  });

  const actions = readFileSync("src/modules/officials/address-report-actions.ts", "utf8");
  it("is never auto-swapped: only an admin with edit_legislators and MFA applies it", () => {
    const resolve = actions.slice(actions.indexOf("export async function resolveAddressReport"));
    expect(resolve).toMatch(/getAdminContext\(\{ require: "edit_legislators" \}\)/);
    expect(resolve).toMatch(/requireMfaForMutation\(ctx\)/);
    expect(resolve).toMatch(/recordAdminAction\(/);
    const report = actions.slice(actions.indexOf("export async function reportOfficialAddress"), actions.indexOf("export async function resolveAddressReport"));
    expect(report).not.toMatch(/from\("legislators"\)\s*\.update/);
    expect(report).toMatch(/checkRateLimit\(/);
  });
});
