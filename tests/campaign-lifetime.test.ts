/**
 * How long a campaign stays open (owner, 2026-12-12: "some campaigns may need
 * to stay open forever or much longer, some may not").
 *
 * Pinned here: the janitor's end-date ladder (90 → 120 → 150 → 180 days),
 * that letters extend a news campaign only up to 180 days, that a date a
 * person set is never moved, and that saving the edit form without touching
 * End date leaves the column alone (so an edit never turns a timer into a
 * fixed date).
 */
import { describe, it, expect } from "vitest";
import { isShelfStamp, rotatingEndDecision } from "../scripts/lib/dated-expiry.mjs";
import { campaignLifetimeNote, endDateInputValue, readEndDate } from "../src/modules/admin/campaign-lifetime";

const DAY = 86_400_000;
const created = "2026-08-01T12:00:00.000Z";
const at = (days: number) => new Date(Date.parse(created) + days * DAY).toISOString();
const nowAt = (days: number) => Date.parse(created) + days * DAY;

describe("the janitor's end dates", () => {
  it("recognises every step of the ladder as its own, and nothing else", () => {
    for (const d of [90, 120, 150, 180]) expect(isShelfStamp(created, at(d))).toBe(true);
    for (const d of [60, 100, 210]) expect(isShelfStamp(created, at(d))).toBe(false);
    expect(isShelfStamp(created, "2026-12-01T04:59:00.000Z")).toBe(false); // a date a person picked
  });

  it("a quiet campaign closes on its end date", () => {
    expect(rotatingEndDecision({ createdAt: created, endsAt: at(90), sentRecently: false, now: nowAt(91) })).toEqual({ action: "retire", why: "quiet" });
    // not yet: two days left, nothing to do
    expect(rotatingEndDecision({ createdAt: created, endsAt: at(90), sentRecently: false, now: nowAt(88) })).toEqual({ action: "keep" });
  });

  it("recent letters move it out 30 days at a time, a little before the date passes", () => {
    expect(rotatingEndDecision({ createdAt: created, endsAt: at(90), sentRecently: true, now: nowAt(88) })).toEqual({ action: "extend", endsAt: at(120) });
    expect(rotatingEndDecision({ createdAt: created, endsAt: at(120), sentRecently: true, now: nowAt(119) })).toEqual({ action: "extend", endsAt: at(150) });
    // far from its date: left alone
    expect(rotatingEndDecision({ createdAt: created, endsAt: at(120), sentRecently: true, now: nowAt(100) })).toEqual({ action: "keep" });
  });

  it("a long-overdue busy campaign jumps to the right step, and at 180 days it closes anyway", () => {
    expect(rotatingEndDecision({ createdAt: created, endsAt: at(90), sentRecently: true, now: nowAt(130) })).toEqual({ action: "extend", endsAt: at(150) });
    expect(rotatingEndDecision({ createdAt: created, endsAt: at(180), sentRecently: true, now: nowAt(181) })).toEqual({ action: "retire", why: "max" });
    expect(rotatingEndDecision({ createdAt: created, endsAt: at(90), sentRecently: true, now: nowAt(200) })).toEqual({ action: "retire", why: "max" });
  });

  it("never touches a date a person or an event set", () => {
    const set = "2026-09-01T04:59:00.000Z";
    expect(rotatingEndDecision({ createdAt: created, endsAt: set, sentRecently: true, now: nowAt(300) })).toEqual({ action: "keep" });
    expect(rotatingEndDecision({ createdAt: created, endsAt: null, sentRecently: false, now: nowAt(300) })).toEqual({ action: "keep" });
  });
});

describe("the edit form's End date", () => {
  const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };

  it("unchanged means leave the column alone; cleared means no date; a new day ends that evening, Eastern", () => {
    expect(readEndDate(form({ ends_at: "2027-01-10", ends_at_was: "2027-01-10" }))).toBeUndefined();
    expect(readEndDate(form({}))).toBeUndefined();
    expect(readEndDate(form({ ends_at: "", ends_at_was: "2027-01-10" }))).toBeNull();
    expect(readEndDate(form({ ends_at: "2027-03-01", ends_at_was: "2027-01-10" }))).toBe("2027-03-02T04:59:00.000Z");
    expect(readEndDate(form({ ends_at: "not a date", ends_at_was: "" }))).toBeUndefined();
  });

  it("shows the stored date as that day in Eastern time", () => {
    expect(endDateInputValue("2027-03-02T04:59:00.000Z")).toBe("2027-03-01");
    expect(endDateInputValue(null)).toBe("");
  });

  it("says in one line when it closes and why", () => {
    expect(campaignLifetimeNote({ is_standing: true })).toMatch(/until you close it/);
    expect(campaignLifetimeNote({ bill: { scope: "state", title: "SB 1" } })).toMatch(/while its bill is alive/);
    expect(campaignLifetimeNote({ auto_generated: true, created_at: created, ends_at: at(90) })).toMatch(/30 more days at a time, up to January 28, 2027/);
    expect(campaignLifetimeNote({ auto_generated: true, created_at: created, ends_at: "2027-03-02T04:59:00.000Z" })).toMatch(/Closes March 1, 2027 \(a set date/);
    expect(campaignLifetimeNote({ auto_generated: false })).toMatch(/until you close it or set an end date/);
  });
});
