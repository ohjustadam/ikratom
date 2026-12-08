/**
 * A successor with the same seat and surname was handed the predecessor's
 * votes (TX House 139: Jarvis Johnson's votes on Charlene Ward Johnson's
 * page). 2026-12-08.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { givenName, firstNameFits, predatesTerm } from "../scripts/lib/successor-votes.mjs";
import { givenNamesMatch, givenNameFits, matchPerson } from "../scripts/lib/legiscan-people.mjs";

describe("given names", () => {
  it("reads the first given name in either order, past titles", () => {
    expect(givenName("Johnson, Jarvis D.")).toBe("jarvis");
    expect(givenName("Senator Jamie Selzler")).toBe("jamie");
    expect(givenName("Egan")).toBeNull();
  });
  it("a nickname, a shared initial or the same name fits; a different person does not", () => {
    expect(givenNamesMatch("William", "Bill")).toBe(true);
    expect(givenNamesMatch("Marcia", "Cia")).toBe(true);
    expect(givenNamesMatch("Donald", "Bud")).toBe(true);
    expect(givenNamesMatch("James", "Jim")).toBe(true);
    expect(givenNamesMatch("Jarvis", "Charlene")).toBe(false);
    expect(givenNamesMatch("Art", "Noah")).toBe(false);
    expect(firstNameFits("Sabrina Cervantes", "Clarissa Cervantes")).toBe(false);
    expect(firstNameFits("William Stanley", "Bill Stanley")).toBe(true);
    expect(firstNameFits("Egan", "Peter Egan")).toBe(true); // a bare surname can't contradict
  });
  it("LegiScan's middle name or nickname counts", () => {
    expect(givenNameFits({ first_name: "James", middle_name: "W.", nickname: "Will" }, "Will Morefield")).toBe(true);
    expect(givenNameFits({ first_name: "Jarvis", middle_name: "", nickname: "" }, "Charlene Ward Johnson")).toBe(false);
  });
});

describe("a vote before the term", () => {
  it("more than 30 days before the term began", () => {
    expect(predatesTerm("2023-04-21", "2025-01-14")).toBe(true);
    expect(predatesTerm("2025-01-02", "2025-01-14")).toBe(false);
    expect(predatesTerm(null, "2025-01-14")).toBe(false);
    expect(predatesTerm("2023-04-21", null)).toBe(false);
  });
});

describe("the seat-and-surname match needs the given name too", () => {
  it("Bill Dean's votes do not go to Levi Dean in the same seat", () => {
    const cands = [{ id: "levi", full_name: "Levi Dean", district: "HD-071", role: "state_house", legiscan_people_id: null, term_start_date: "2025-01-01" }];
    const bill = { people_id: 1, first_name: "William", middle_name: "", nickname: "Bill", last_name: "Dean", name: "Bill Dean", role: "Rep", district: "HD-071", last_year: 2024 };
    expect(matchPerson(bill, cands)).toBeNull();
    // With no sign he left before Levi's term, the seat match stands (Isaac "Zack" Grady).
    expect(matchPerson({ ...bill, last_year: undefined }, cands)).toBe("levi");
    const levi = { ...bill, people_id: 2, first_name: "Levi", nickname: "", name: "Levi Dean" };
    expect(matchPerson(levi, cands)).toBe("levi");
  });
  it("the repair only acts on what LegiScan's own record confirms", () => {
    const src = readFileSync("scripts/repair-successor-vote-links.mjs", "utf8");
    expect(src).toMatch(/wrong = Boolean\(p\) && !givenNameFits\(p, l\.full_name\)/);
  });
});
