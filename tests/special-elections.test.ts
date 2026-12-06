import { describe, it, expect } from "vitest";
import {
  specialsPageTitle,
  officeOf,
  districtFor,
  raceDates,
  parseSpecialElections,
  specialKey,
  raceRows,
  specialReadings,
} from "../scripts/lib/special-elections.mjs";

/**
 * State legislative specials and runoffs from Wikipedia's "<year> United
 * States state legislative elections" list. A first round never takes its
 * runoff's winner; a TBD race gets no row (a guessed date is worse than none).
 */
describe("the Results cell", () => {
  it("a scheduled special", () => {
    expect(raceDates("Incumbent died November 12, 2026. New member to be elected March 13, 2027.")).toEqual({
      date: "2027-03-13", firstRound: null, held: false, runoff: false, tbd: false,
    });
  });
  it("a held special", () => {
    expect(raceDates("Incumbent resigned. New member elected February 3, 2026. Republican hold.")).toMatchObject({ date: "2026-02-03", held: true, runoff: false });
  });
  it("a runoff after nobody won the first round", () => {
    expect(raceDates("New member elected January 6, 2026, after no candidate received over 50% of the vote on December 9, 2025.")).toEqual({
      date: "2026-01-06", firstRound: "2025-12-09", held: true, runoff: true, tbd: false,
    });
  });
  it("a runoff announced before it is held", () => {
    expect(raceDates("No candidate received a majority on December 9, 2025. A runoff will be held January 6, 2026.")).toMatchObject({
      date: "2026-01-06", firstRound: "2025-12-09", held: false, runoff: true,
    });
  });
  it("TBD has no date; an old interim appointment is not a race", () => {
    expect(raceDates("Incumbent resigned. New member to be elected TBD.")).toMatchObject({ date: null, tbd: true });
    expect(raceDates("Interim appointee elected November 5, 2024.")).toMatchObject({ date: null, tbd: false, held: false });
  });
});

describe("labels", () => {
  it("chambers map to our roles (DC's council and Nebraska's legislature are senates)", () => {
    expect(officeOf("Senate")).toBe("state_senate");
    expect(officeOf("Council")).toBe("state_senate");
    expect(officeOf("Legislature")).toBe("state_senate");
    expect(officeOf("House of Delegates")).toBe("state_house");
    expect(officeOf("Assembly")).toBe("state_house");
    expect(officeOf("Governor")).toBeNull();
  });
  it("districts in our form", () => {
    expect(districtFor("VA", "House", "77[a]")).toBe("77");
    expect(districtFor("DC", "Council", "Ward 4")).toBe("Ward 4");
    expect(districtFor("DC", "Council", "At-large")).toBe("At-Large");
    expect(districtFor("NH", "House", "Hillsborough 12")).toBe("Hillsborough 12");
  });
  it("one page per year", () => {
    expect(specialsPageTitle(2027)).toBe("2027 United States state legislative elections");
  });
});

const PAGE = `
<div class="mw-heading mw-heading3"><h3 id="Louisiana">Louisiana</h3></div>
<table class="wikitable">
<tr><th colspan="2">This race</th><th colspan="3">Incumbent</th><th rowspan="2">Results</th><th rowspan="2">Candidates</th></tr>
<tr><th>Chamber</th><th>No.</th><th>Representative</th><th>Party</th><th>First elected</th></tr>
<tr><td>Senate</td><td>14</td><td>Cleo Fields†</td><td>Democratic</td><td>2019</td>
  <td>Incumbent resigned. New member to be elected December 12, 2026.</td><td><ul><li>Ann Lee (Democratic)</li></ul></td></tr>
<tr><td>House</td><td>77</td><td>Mark Wright</td><td>Republican</td><td>2019</td>
  <td>Incumbent resigned. New member elected March 13, 2026. Republican hold.</td>
  <td><ul>
<li><b>Y</b> Kim Carver (Republican) 61.0%</li>
<li>Bob Smith (Democratic) 39.0%</li>
</ul></td></tr>
</table>
<div class="mw-heading mw-heading3"><h3 id="Georgia">Georgia</h3></div>
<table class="wikitable">
<tr><th colspan="2">This race</th><th colspan="3">Incumbent</th><th rowspan="2">Results</th><th rowspan="2">Candidates</th></tr>
<tr><th>Chamber</th><th>No.</th><th>Senator</th><th>Party</th><th>First elected</th></tr>
<tr><td>Senate</td><td>21</td><td>Brandon Beach</td><td>Republican</td><td>2012</td>
  <td>New member elected September 23, 2025, after no candidate received over 50% of the vote on August 26, 2025.</td>
  <td><ul>
<li><b>Y</b> Jason Dickerson (Republican) 61.6%</li>
<li>Debra Shigley (Democratic) 38.4%</li>
</ul></td></tr>
</table>
<div class="mw-heading mw-heading2"><h2 id="Notes">Notes</h2></div>
<table class="wikitable"><tr><th>State</th><th>Seats</th></tr><tr><td>Ohio</td><td>99</td></tr></table>`;

describe("parseSpecialElections", () => {
  const races = parseSpecialElections(PAGE);

  it("reads each state's table under its heading, and nothing else", () => {
    expect(races.map((r) => `${r.state} ${r.office} ${r.district}`)).toEqual(["LA state_senate 14", "LA state_house 77", "GA state_senate 21"]);
  });
  it("the incumbent without Wikipedia's marks", () => {
    expect(races[0].incumbent).toBe("Cleo Fields");
  });
  it("a scheduled race has no winner, a held one has the ticked candidate", () => {
    expect(races[0]).toMatchObject({ date: "2026-12-12", held: false, winners: [] });
    expect(races[1]).toMatchObject({ date: "2026-03-13", held: true, winners: ["Kim Carver"] });
    expect(races[2]).toMatchObject({ date: "2025-09-23", firstRound: "2025-08-26", runoff: true, winners: ["Jason Dickerson"] });
  });

  it("a runoff is two rows: the closed first round and the runoff", () => {
    expect(raceRows(races[2])).toEqual([
      { kind: "special", election_date: "2025-08-26", closed: true },
      { kind: "runoff", election_date: "2025-09-23", closed: false },
    ]);
    expect(raceRows(races[0])).toEqual([{ kind: "special", election_date: "2026-12-12", closed: false }]);
    expect(raceRows({ ...races[0], date: null })).toEqual([]);
  });

  it("readings are keyed by the deciding day, so the first round never takes the runoff's winner", () => {
    const m = specialReadings(races);
    expect([...m.keys()].sort()).toEqual(["GA|state_senate|21|2025-09-23", "LA|state_house|77|2026-03-13"]);
    expect(m.get(specialKey("GA", "state_senate", "21", "2025-08-26"))).toBeUndefined();
    expect(m.get(specialKey("LA", "state_house", "77", "2026-03-13"))).toEqual([{ incumbent: "Mark Wright", winners: ["Kim Carver"] }]);
  });
});
