/**
 * The official results files for Idaho, West Virginia and North Dakota, whose
 * legislators take office on December 1. Each fixture copies the shape the
 * state's own API returned on 2026-11-28, cut to one or two contests.
 */
import { describe, it, expect } from "vitest";
import { parseIdahoResults, parseClarityResults, parseNorthDakotaResults, sameWinners } from "../scripts/lib/election-results.mjs";

const en = (text: string) => [{ languageId: "en", text }];
const winners = (map: Map<string, { winners: string[] }[]>, key: string) => map.get(key)?.[0]?.winners;

describe("Idaho's results API", () => {
  const option = (name: string, voteCount: number, isWinner = false) => ({ name: en(name), voteCount, isWinner });
  const item = (name: string, options: object[], done = true) => ({
    name: en(name), voteFor: en("1"),
    summaryResults: { ballotOptions: options },
    reportingStatus: { reportingUnits: done ? 12 : 11, totalUnits: 12 },
  });
  const read = (items: object[], certified = true) =>
    parseIdahoResults([JSON.stringify({ electionDate: "2026-11-03", isOfficialResults: certified }), JSON.stringify({ data: items })]);

  it("keys House seats by district and seat letter, and names the winner", () => {
    const map = read([item("State Representative District 10 Seat A", [option("Jane Doe", 6000, true), option("John Roe", 4000)])]);
    expect(winners(map, "state_house-10a")).toEqual(["Jane Doe"]);
  });

  it("an unopposed candidate is elected only on the certified canvass", () => {
    const race = [item("State Senator District 7", [option("Solo Candidate", 9000, true)])];
    expect(winners(read(race, true), "state_senate-7")).toEqual(["Solo Candidate"]);
    expect(winners(read(race, false), "state_senate-7")).toEqual([]);
  });

  it("names nobody while precincts are out, or when the state's own winner mark disagrees", () => {
    expect(winners(read([item("State Representative District 3 Seat B", [option("A Lead", 6000, true), option("B Trail", 4000)], false)]), "state_house-3b")).toEqual([]);
    expect(winners(read([item("State Representative District 3 Seat B", [option("A Lead", 6000), option("B Trail", 4000, true)])]), "state_house-3b")).toEqual([]);
  });

  it("skips a senate race that names a seat letter", () => {
    expect(read([item("State Senator District 4 Seat A", [option("X Y", 10, true), option("Z W", 5)])]).size).toBe(0);
  });
});

describe("West Virginia's Clarity summary", () => {
  const contest = (C: string, CH: string[], V: number[], done = true) => ({ C, CH, V, TP: 5, PR: done ? 5 : 4, VF: 1 });

  it("names the winner in plain case, and counts the write-in line as someone to beat", () => {
    const map = parseClarityResults(JSON.stringify([
      contest("HOUSE OF DELEGATES, 42nd District", ["JOHN K JORDAN", "MARY MCDONALD", "Write-in"], [5000, 3000, 10]),
    ]));
    expect(winners(map, "state_house-42")).toEqual(["John K Jordan"]);
  });

  it("files an unexpired term as a special, and leaves a sub-half-point margin alone", () => {
    const map = parseClarityResults(JSON.stringify([
      contest("STATE SENATOR, 3rd Senatorial District - UNEXPIRED TERM", ["ANN BEE", "CAL DEE"], [5010, 4990]),
    ]));
    expect(map.has("state_senate-3-special")).toBe(true);
    expect(winners(map, "state_senate-3-special")).toEqual([]);
  });
});

describe("North Dakota's results API", () => {
  const list = { response: { contests: { 11: {
    contestName: "State Representative District 08", voteFor: 2,
    choices: { 1: { name: "Greg Vetter" }, 2: { name: "Steve Sauter" }, 3: { name: "Pat Third" }, 4: { name: "write-in" } },
  } } } };
  const results = (over: object = {}, official = true) => ({ isOfficial: official, response: { contests: { 11: {
    contestID: 11, totalPrecincts: 4, precinctsReporting: 4, precinctsPartiallyReporting: false, hasRecount: false,
    choices: [
      { choiceID: 1, totalVotes: 3000, isWinner: true }, { choiceID: 2, totalVotes: 2800, isWinner: true },
      { choiceID: 3, totalVotes: 1000 }, { choiceID: 4, totalVotes: 5 },
    ],
    ...over,
  } } } });
  const read = (r: object) => parseNorthDakotaResults([JSON.stringify(list), JSON.stringify(r)]);

  it("a House district elects two, keyed without the leading zero", () => {
    expect(winners(read(results()), "state_house-8")).toEqual(["Greg Vetter", "Steve Sauter"]);
  });

  it("names nobody during a recount", () => {
    expect(winners(read(results({ hasRecount: true })), "state_house-8")).toEqual([]);
  });
});

describe("sameWinners", () => {
  it("a two-member district's pair matches in either order", () => {
    expect(sameWinners("Steve Sauter, Greg Vetter", "Greg Vetter, Steve Sauter")).toBe(true);
  });
  it("one person still compares as one person", () => {
    expect(sameWinners("Jane Doe", "Jane Doe")).toBe(true);
    expect(sameWinners("Greg Vetter, Steve Sauter", "Greg Vetter")).toBe(false);
  });
});
