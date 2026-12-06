import { describe, it, expect } from "vitest";
import {
  upcomingCycles,
  oddYearStates,
  parseAllSeats,
  longDates,
  octoberSaturdays,
  parseEthicsSchedule,
  LA_ETHICS_SCHEDULE,
  oddCycleSeats,
  chamberElectionDate,
  ncslRacesUrl,
  wikiTitles,
} from "../scripts/lib/term-calendar.mjs";

/**
 * The officials-turnover engine all year round (migration 0342): odd-year
 * chambers (VA, NJ, LA, MS), whose seats are proven against NCSL's even-year
 * counts and whose election day needs two sources when it is not the federal
 * one (Louisiana).
 */
describe("which cycles the seat watch reads", () => {
  it("after the 2026 general, only 2027 is still ahead", () => {
    expect(upcomingCycles("2026-11-28")).toEqual([2027]);
  });
  it("before a general, this year and next", () => {
    expect(upcomingCycles("2026-10-01")).toEqual([2026, 2027]);
    expect(upcomingCycles("2026-11-03")).toEqual([2026, 2027]);
  });
});

describe("odd-year states from the even-year NCSL table", () => {
  const ncsl = new Map([
    ["Virginia", { upper: { termYears: 4, total: 40, up: 0 }, lower: { termYears: 2, total: 100, up: 0 } }],
    ["Ohio", { upper: { termYears: 4, total: 33, up: 17 }, lower: { termYears: 2, total: 99, up: 99 } }],
    ["Nebraska", { upper: { termYears: 4, total: 49, up: 24 }, lower: null }],
    ["Michigan", { upper: { termYears: 4, total: 38, up: 0 }, lower: { termYears: 2, total: 110, up: 110 } }],
    ["Broken", { upper: null, lower: null }],
  ]);
  it("every chamber listed with no seats up, and only those", () => {
    expect(oddYearStates(ncsl as never)).toEqual(["Virginia"]);
  });
  it("the odd-year table URL is named by the cycle", () => {
    expect(ncslRacesUrl(2026)).toBe("https://www.ncsl.org/elections-and-campaigns/2026-legislative-races-by-state-and-chamber");
  });
});

describe("an election article's own words", () => {
  it("reads 'All N seats' through links and entities", () => {
    expect(parseAllSeats("<p>All <a href='/x'>40</a>&#160;seats in the Senate of Virginia</p>")).toBe(40);
    expect(parseAllSeats("<p>Half of the seats</p>")).toBeNull();
  });
  it("every long date, in order, once", () => {
    expect(longDates("Primary October 9, 2027; runoff <b>November 20, 2027</b>; again October 9, 2027")).toEqual(["2027-10-09", "2027-11-20"]);
    expect(longDates("no date here")).toEqual([]);
  });
  it("the article titles include Virginia's and New Jersey's chamber names", () => {
    expect(wikiTitles(2027, "Virginia", "state_house")).toContain("2027 Virginia House of Delegates election");
    expect(wikiTitles(2027, "New Jersey", "state_house")).toContain("2027 New Jersey General Assembly election");
  });
});

describe("Louisiana's day, from the Board of Ethics schedule", () => {
  it("lists the Saturdays of October", () => {
    expect(octoberSaturdays(2027)).toEqual(["2027-10-02", "2027-10-09", "2027-10-16", "2027-10-23", "2027-10-30"]);
  });
  it("names the schedule PDF by the day", () => {
    expect(LA_ETHICS_SCHEDULE("2027-10-09")).toBe("https://www.ethics.la.gov/Pub/CampFinan/Sched/20271009.pdf");
  });
  it("reads the primary and its general (runoff) from the first line", () => {
    expect(parseEthicsSchedule("SCHEDULE  PRIMARY ELECTION – October 9, 2027   GENERAL ELECTION – November 20, 2027 Reports due")).toEqual({ primary: "2027-10-09", general: "2027-11-20" });
    expect(parseEthicsSchedule("PRIMARY ELECTION - October 9, 2027")).toEqual({ primary: "2027-10-09", general: null });
    expect(parseEthicsSchedule("<html>Page not found</html>")).toBeNull();
  });
});

describe("is every seat of an odd-year chamber up?", () => {
  it("the article's count must equal NCSL's", () => {
    expect(oddCycleSeats({ total: 40, allSeats: 40 }).status).toBe("all");
    expect(oddCycleSeats({ total: 40, allSeats: 39 }).status).toBe("unverified");
    expect(oddCycleSeats({ total: 40, allSeats: null }).status).toBe("unverified");
    expect(oddCycleSeats({ total: 0, allSeats: 40 }).status).toBe("unverified");
  });
  it("a district table, when there is one, must agree too (two members per NJ Assembly district)", () => {
    expect(oddCycleSeats({ total: 80, allSeats: 80, tableDistricts: 40, per: 2 }).status).toBe("all");
    const short = oddCycleSeats({ total: 100, allSeats: 100, tableDistricts: 98 });
    expect(short.status).toBe("unverified");
    expect(short.reason).toMatch(/98 seats, NCSL counts 100/);
  });
});

describe("which day an odd-year chamber votes", () => {
  it("the federal day, when the article names it", () => {
    expect(chamberElectionDate(2027, ["2027-11-02"], null)).toMatchObject({ date: "2027-11-02", runoff: null });
  });
  it("never a day the article does not name", () => {
    expect(chamberElectionDate(2027, ["2027-11-06"], null).date).toBeNull();
  });
  it("Louisiana: the official schedule and the article must agree on both days", () => {
    const official = { primary: "2027-10-09", general: "2027-11-20" };
    expect(chamberElectionDate(2027, ["2027-10-09", "2027-11-20"], official)).toMatchObject({ date: "2027-10-09", runoff: "2027-11-20" });
    const disagree = chamberElectionDate(2027, ["2027-10-16", "2027-11-20"], official);
    expect(disagree.date).toBeNull();
    expect(disagree.reason).toMatch(/official schedule says/);
  });
});
