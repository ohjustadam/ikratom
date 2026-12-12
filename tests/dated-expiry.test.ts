import { describe, expect, it } from "vitest";
import {
  alertActionLive, alertEventOver, campaignEventOver, campaignHiddenReason, eventDayOver,
  isRealBill, isShelfStamp, isShortNotice, STUB_BILL_MARK,
} from "../scripts/lib/dated-expiry.mjs";
import { STUB_BILL_MARK as SRC_STUB_MARK } from "../src/lib/bill-guards";

// Rows as they stood in production on 2026-12-08 (PJ round 5).
const NOW = Date.parse("2026-12-08T18:00:00Z");
const ordStub = { scope: "municipal", title: "city council vote to BAN kratom sales (May 12)" };
const njBill = { scope: "state", title: "\"CJ's Law\"; Criminalizes manufacture and distribution of substances" };

const sanBuenaventura = { is_standing: false, created_at: "2026-05-08T14:00:00Z", ends_at: "2026-05-13T07:00:00Z" };
const ndBan = { is_standing: false, created_at: "2026-08-26T03:14:31.473818+00:00", ends_at: "2026-11-24T03:14:31.473+00:00" };
const ndEvents = ["2026-09-05T12:00:00+00:00", "2026-09-03T12:00:00+00:00", "2026-09-08T12:00:00+00:00"];
const gaFranklin = { is_standing: false, created_at: "2026-10-01T10:00:00Z", ends_at: "2026-12-30T10:00:00Z" };
const njA1203 = { is_standing: false, created_at: "2026-05-06T12:00:00Z", ends_at: "2026-08-04T12:00:00Z" };
const paPermanent = { is_standing: false, created_at: "2026-05-19T09:00:00Z", ends_at: "2026-08-17T09:00:00Z" };

describe("eventDayOver", () => {
  it("counts the whole Eastern day, so a 12:00 UTC placeholder doesn't expire an evening meeting", () => {
    expect(eventDayOver("2026-12-01T12:00:00Z", Date.parse("2026-12-01T23:30:00Z"))).toBe(false);
    expect(eventDayOver("2026-12-01T12:00:00Z", Date.parse("2026-12-02T05:30:00Z"))).toBe(true);
  });
  it("ignores a missing or broken date", () => {
    expect(eventDayOver(null, NOW)).toBe(false);
    expect(eventDayOver("not a date", NOW)).toBe(false);
  });
});

describe("shelf stamps and real bills", () => {
  it("tells the janitor's 90-day stamp from an event date", () => {
    expect(isShelfStamp(ndBan.created_at, ndBan.ends_at)).toBe(true);
    expect(isShelfStamp(sanBuenaventura.created_at, sanBuenaventura.ends_at)).toBe(false);
  });
  it("a local-ordinance row or a news stub is not a legislature's bill", () => {
    expect(isRealBill(njBill)).toBe(true);
    expect(isRealBill(ordStub)).toBe(false);
    expect(isRealBill({ scope: "state", title: `HB 1 (${STUB_BILL_MARK})` })).toBe(false);
    expect(isRealBill(null)).toBe(false);
  });
  it("keeps the stub mark in step with src/lib/bill-guards", () => {
    expect(STUB_BILL_MARK).toBe(SRC_STUB_MARK);
  });
});

describe("campaignEventOver (the janitor retires these, sends or not)", () => {
  it("retires San Buenaventura: the May 12 vote is long over", () => {
    expect(campaignEventOver({ campaign: sanBuenaventura, bill: ordStub, eventDates: ["2026-05-13T12:00:00Z"], now: NOW }))
      .toMatchObject({ kind: "event_passed" });
    expect(campaignEventOver({ campaign: sanBuenaventura, bill: ordStub, now: NOW }))
      .toMatchObject({ kind: "event_ended" });
  });
  it("retires the ND special-session campaign: its latest dated event was Sept. 8", () => {
    expect(campaignEventOver({ campaign: ndBan, eventDates: [...ndEvents, null], now: NOW }))
      .toEqual({ kind: "event_passed", at: "2026-09-08T12:00:00.000Z" });
  });
  it("keeps GA Franklin County alive while the Hall County vote (Dec. 10) is ahead", () => {
    expect(campaignEventOver({ campaign: gaFranklin, eventDates: ["2026-12-10T12:00:00Z"], now: NOW })).toBeNull();
  });
  it("never judges a real bill's campaign or a standing one by dates", () => {
    expect(campaignEventOver({ campaign: njA1203, bill: njBill, eventDates: ["2026-01-01T00:00:00Z"], now: NOW })).toBeNull();
    expect(campaignEventOver({ campaign: { ...sanBuenaventura, is_standing: true }, now: NOW })).toBeNull();
  });
  it("leaves a shelf-stamped campaign with no event to the quiet-shelf rule", () => {
    expect(campaignEventOver({ campaign: paPermanent, now: NOW })).toBeNull();
  });
});

describe("campaignHiddenReason (the public list and urgency sort)", () => {
  it("hides a campaign past its end date", () => {
    expect(campaignHiddenReason({ campaign: paPermanent, bill: ordStub, now: NOW })).toMatchObject({ kind: "past_end" });
    expect(campaignHiddenReason({ campaign: ndBan, now: NOW })).toMatchObject({ kind: "past_end" });
  });
  it("keeps a live state bill's campaign listed though the janitor once shelf-stamped it", () => {
    expect(campaignHiddenReason({ campaign: njA1203, bill: njBill, now: NOW })).toBeNull();
  });
  it("hides a real bill's campaign when a person set the end date", () => {
    expect(campaignHiddenReason({ campaign: { ...njA1203, ends_at: "2026-11-01T00:00:00Z" }, bill: njBill, now: NOW }))
      .toMatchObject({ kind: "past_end" });
  });
  it("an event still ahead keeps a campaign listed past its shelf date", () => {
    const stale = { ...gaFranklin, ends_at: "2026-12-01T00:00:00Z", created_at: "2026-09-02T00:00:00Z" };
    expect(campaignHiddenReason({ campaign: stale, eventDates: ["2026-12-10T12:00:00Z"], now: NOW })).toBeNull();
  });
  it("never hides a standing campaign or one with no end date", () => {
    expect(campaignHiddenReason({ campaign: { ...paPermanent, is_standing: true }, now: NOW })).toBeNull();
    expect(campaignHiddenReason({ campaign: { ...paPermanent, ends_at: null }, now: NOW })).toBeNull();
  });
});

describe("alerts: past events stop asking for action", () => {
  // NH, added Nov. 30 22:18 UTC for the Dec. 1 BMA meetings.
  const nh = { action_required: true, occurs_at: "2026-12-01T12:00:00Z", expires_at: null, bill_id: null, created_at: "2026-11-30T22:18:00Z" };
  // ND roundup with no date and no bill, two months old.
  const ndRoundup = { action_required: true, occurs_at: null, expires_at: null, bill_id: null, created_at: "2026-10-08T12:00:00Z" };

  it("the NH meeting alert is over the day after, and was short notice", () => {
    expect(alertEventOver(nh, Date.parse("2026-12-01T20:00:00Z"))).toBe(false);
    expect(alertEventOver(nh, NOW)).toBe(true);
    expect(alertActionLive(nh, { now: NOW })).toBe(false);
    expect(isShortNotice(nh)).toBe(true);
  });
  it("an expiry in the past ends it even before the event date", () => {
    expect(alertEventOver({ occurs_at: "2026-12-20T12:00:00Z", expires_at: "2026-12-05T00:00:00Z" }, NOW)).toBe(true);
  });
  it("an old undated roundup with no bill loses Action required; one on a bill keeps it", () => {
    expect(alertActionLive(ndRoundup, { now: NOW })).toBe(false);
    expect(alertActionLive({ ...ndRoundup, bill_id: "b1" }, { now: NOW })).toBe(true);
    expect(alertActionLive({ ...ndRoundup, created_at: "2026-12-01T00:00:00Z" }, { now: NOW })).toBe(true);
  });
  it("a retired campaign takes Action required with it", () => {
    const fresh = { ...ndRoundup, created_at: "2026-12-07T00:00:00Z" };
    expect(alertActionLive(fresh, { now: NOW, campaignActive: false })).toBe(false);
    expect(alertActionLive(fresh, { now: NOW, campaignActive: true })).toBe(true);
  });
  it("needs action_required in the first place", () => {
    expect(alertActionLive({ ...nh, action_required: false, occurs_at: "2026-12-20T12:00:00Z" }, { now: NOW })).toBe(false);
  });
  it("a notice posted days ahead is not short notice", () => {
    expect(isShortNotice({ occurs_at: "2026-12-10T12:00:00Z", created_at: "2026-12-08T09:00:00Z" })).toBe(false);
    expect(isShortNotice({ occurs_at: null, created_at: "2026-12-08T09:00:00Z" })).toBe(false);
  });
});
