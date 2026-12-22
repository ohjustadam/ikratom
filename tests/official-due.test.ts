import { describe, expect, it } from "vitest";
import { missingDetails, newEnd, nextCheck, ownWord, pageVerdict, savedList, settleOne } from "../scripts/lib/official-due.mjs";
import { confirmingBanner } from "@/lib/seat-turnover";

const today = "2026-12-22";
const person = (over: Record<string, unknown> = {}) => ({
  id: "1", role: "state_house", state: "NH", level: "state", term_end_date: null, last_confirmed_at: "2026-12-22T15:00:00Z", confirmed_by: "https://gc.nh.gov/downloads/Members.txt", ...over,
});

describe("when an official is due a check", () => {
  it("is 30 days before the term ends", () => {
    expect(nextCheck({ end: "2028-12-06", seen: "2026-12-22", today })).toBe("2028-11-06");
  });
  it("is the end date itself once they were seen inside those 30 days", () => {
    expect(nextCheck({ end: "2027-01-06", seen: "2026-12-22", today })).toBe("2027-01-06");
  });
  it("stays due inside those 30 days when nobody has seen them since", () => {
    expect(nextCheck({ end: "2027-01-06", seen: "2026-11-20", today })).toBe("2026-12-07");
  });
  it("is 90 days after the last confirmation when there is no end date", () => {
    expect(nextCheck({ end: null, seen: "2026-12-22", today })).toBe("2027-03-22");
    expect(nextCheck({ end: null, seen: null, today })).toBe(today);
  });
});

describe("settling someone who is due", () => {
  it("keeps a person seen inside the last 30 days until their end date, whatever the source", () => {
    expect(settleOne(person({ term_end_date: "2027-01-06", confirmed_by: "openstates/people" }), today)).toEqual({ verdict: "staying", patch: { verify_by: "2027-01-06" } });
  });
  it("past the end date, a dataset is not enough: it can still show last term's members", () => {
    expect(settleOne(person({ term_end_date: "2026-12-07", confirmed_by: "openstates/people" }), today).verdict).toBe("not_confirmed");
    expect(settleOne(person({ term_end_date: "2026-12-07", confirmed_by: "names only: https://x.gov" }), today).verdict).toBe("not_confirmed");
  });
  it("past the end date, a confirmation from before it is not enough either", () => {
    expect(settleOne(person({ term_end_date: "2026-12-07", last_confirmed_at: "2026-12-05T15:00:00Z" }), today).verdict).toBe("not_confirmed");
  });
  it("gives a re-elected governor the next term's end, and an appointed officer a 90-day check", () => {
    const by = "https://governor.hawaii.gov/";
    expect(settleOne(person({ role: "governor", state: "HI", term_end_date: "2026-12-07", confirmed_by: by }), today)).toEqual({ verdict: "staying", patch: { term_end_date: "2030-12-07", verify_by: "2030-11-07" } });
    expect(settleOne(person({ role: "attorney_general", state: "HI", term_end_date: "2026-12-07", confirmed_by: by }), today)).toEqual({ verdict: "staying", patch: { term_end_date: null, verify_by: "2027-03-22" } });
  });
  it("never works out a legislator's end date from the old one", () => {
    expect(newEnd(person({ term_end_date: "2026-12-02" }))).toBeNull();
    expect(newEnd({ role: "governor", state: "VT", level: "state", term_end_date: "2027-01-07" })).toBe("2029-01-07");
  });
  it("tells an own page from a dataset", () => {
    expect(["https://a.gov", "openstates/people", "https://github.com/openstates/people/blob/main/data/hi/x.yml", null].map((x) => ownWord(x as string))).toEqual([true, false, false, false]);
  });
});

describe("a city or county page", () => {
  it("settles an absence only when it names most of the colleagues", () => {
    expect(pageVerdict({ onPage: true, colleagues: [] })).toBe("listed");
    expect(pageVerdict({ onPage: false, colleagues: [true, true, true, false] })).toBe("absent");
    expect(pageVerdict({ onPage: false, colleagues: [true, false, false, false] })).toBe("unreadable");
    expect(pageVerdict({ onPage: false, colleagues: [true] })).toBe("unreadable");
  });
});

describe("a saved letter list", () => {
  const left = new Map([["old", { seat: "NH 4" }]]);
  const inSeat = () => ["kept0", "new", "other"];
  it("gives the seat's new holder the old one's place on a whole-legislature list, one for one", () => {
    const ids = [...Array.from({ length: 45 }, (_, i) => `kept${i}`), "old"];
    const out = savedList(ids, left, inSeat);
    expect(out).toHaveLength(46);
    expect(out).toContain("new");
    expect(out).not.toContain("old");
  });
  it("only takes the name off a committee-sized list, and never empties one", () => {
    expect(savedList(["a", "old"], left, inSeat)).toEqual(["a"]);
    expect(savedList(["old"], left, inSeat)).toEqual(["old"]);
  });
});

describe("a new person's record", () => {
  it("lists what is still missing", () => {
    const r = { role: "state_senate", district: "4", email: "a@b.gov", phone: null, office_address: "x", website: null, portrait_url: "p", party: "R" };
    expect(missingDetails(r, { committees: false })).toEqual(["phone", "website", "committees"]);
  });
});

describe("the profile's note", () => {
  it("shows once the term on file has ended, and only then", () => {
    expect(confirmingBanner("2026-12-07", "Stephen Cox", today)?.title).toBe("We're confirming this seat");
    expect(confirmingBanner("2027-01-06", "A", today)).toBeNull();
    expect(confirmingBanner(null, "A", today)).toBeNull();
  });
});
