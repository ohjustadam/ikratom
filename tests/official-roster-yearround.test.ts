import { describe, expect, it } from "vitest";
import { emailFor, linkIndex, profileLinks, vacancyPlan, MIN_VACANCY_MISSES } from "../scripts/lib/official-roster.mjs";

/**
 * Newcomer emails (fill-newcomer-emails.mjs) and census vacancy rows
 * (check-official-rosters.mjs). An address is the one the official page
 * prints, never a guess; an absence opens a review row, never a retirement.
 */
describe("emailFor: the member's own short first name", () => {
  it("Tennessee prints rep.andy.swafford@ for our Andrew Swafford", () => {
    const html = `<a href="mailto:rep.andy.swafford@capitol.tn.gov">Email</a> <a href="mailto:rep.amy.swafford@capitol.tn.gov">Email</a>`;
    expect(emailFor("Andrew Swafford", html, "https://www.capitol.tn.gov/house/members/")).toBe("rep.andy.swafford@capitol.tn.gov");
  });
  it("another first name is not theirs", () => {
    const html = `<a href="mailto:rep.amy.swafford@capitol.tn.gov">Email</a>`;
    expect(emailFor("Andrew Swafford", html, "https://www.capitol.tn.gov/house/members/")).toBeNull();
  });
});

describe("links to a member's own page", () => {
  const list = `
    <ul>
      <li><a href="/members/101">Rep. Kim Carver</a></li>
      <li><a href="/members/102" aria-label="Robert Smith's profile">View</a></li>
      <li><a href="https://house.example.gov/members/103"><img src="p.jpg" alt="Dana White"></a></li>
      <li><a href="mailto:kim.carver@house.example.gov">Email</a></li>
      <li><a href="/files/roster.pdf">Kim Carver (PDF)</a></li>
      <li><a href="/members/104">Kimberly Carverton</a></li>
    </ul>`;
  const index = linkIndex(list, "https://house.example.gov/members");

  it("by the link's text, its aria-label, or an image's alt", () => {
    expect(profileLinks(index, "Kim Carver")).toEqual(["https://house.example.gov/members/101"]);
    expect(profileLinks(index, "Bob Smith")).toEqual(["https://house.example.gov/members/102"]);
    expect(profileLinks(index, "Dana White")).toEqual(["https://house.example.gov/members/103"]);
  });
  it("never a mailto, a PDF, or someone else's name", () => {
    expect(index.some((l) => l.href.startsWith("mailto:") || l.href.endsWith(".pdf"))).toBe(false);
    expect(profileLinks(index, "Jane Doe")).toEqual([]);
  });
  it("a JSON roster's record URL counts when the record names the member (Delaware)", () => {
    const json = JSON.stringify({ Data: [{ DisplayName: "Annie Norman", PersonUrl: "https://legis.delaware.gov/LegislatorDetail?personId=1" }, { DisplayName: "Bob Jones", PersonUrl: "https://legis.delaware.gov/LegislatorDetail?personId=2" }] });
    expect(profileLinks(linkIndex(json, "https://legis.delaware.gov/json/House/GetRepresentatives"), "Annie Norman")).toEqual(["https://legis.delaware.gov/LegislatorDetail?personId=1"]);
  });
});

describe("census → vacancy rows", () => {
  const member = (id: string, over: Record<string, unknown> = {}) => ({ id, state: "TN", role: "state_house", district: "12", full_name: `Member ${id}`, active: true, multi: false, ...over });
  const check = (id: string, misses: number, over: Record<string, unknown> = {}) => ({ legislator_id: id, misses, first_missed_on: "2026-11-20", url: "https://capitol.tn.gov/house/members/", cleared_on: null, ...over });

  it(`opens a review row at ${MIN_VACANCY_MISSES} misses in a row, not before`, () => {
    const members = new Map([["a", member("a")], ["b", member("b")]]);
    const plan = vacancyPlan([check("a", MIN_VACANCY_MISSES), check("b", MIN_VACANCY_MISSES - 1)], members, []);
    expect(plan.open).toHaveLength(1);
    expect(plan.open[0]).toMatchObject({ kind: "vacancy", status: "vacancy_review", incumbent_id: "a", election_date: "2026-11-20", district: "12", seat: "" });
    expect(plan.open[0].review_reason).toMatch(/Nobody is retired/);
    expect(plan.close).toEqual([]);
  });

  it("a multi-member district keys the row by the member", () => {
    const plan = vacancyPlan([check("a", 9)], new Map([["a", member("a", { multi: true })]]), []);
    expect(plan.open[0].seat).toBe("a");
  });

  it("never twice for an open row", () => {
    const plan = vacancyPlan([check("a", 12)], new Map([["a", member("a")]]), [{ id: "row1", incumbent_id: "a" }]);
    expect(plan).toEqual({ open: [], close: [] });
  });

  it("closes when the member is listed again or leaves our roster", () => {
    const listed = vacancyPlan([check("a", 9, { cleared_on: "2026-11-28" })], new Map([["a", member("a")]]), [{ id: "row1", incumbent_id: "a" }]);
    expect(listed.close).toEqual([{ id: "row1", why: "listed again on 2026-11-28" }]);
    const gone = vacancyPlan([], new Map(), [{ id: "row2", incumbent_id: "z" }]);
    expect(gone.close).toEqual([{ id: "row2", why: "no longer active in our roster" }]);
  });

  it("an open row for a member whose chamber was not read today stays open", () => {
    const plan = vacancyPlan([], new Map([["a", member("a")]]), [{ id: "row1", incumbent_id: "a" }]);
    expect(plan).toEqual({ open: [], close: [] });
  });
});
