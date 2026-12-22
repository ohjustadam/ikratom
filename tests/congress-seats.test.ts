import { describe, expect, it } from "vitest";
import { MAX_EARLY, clerkVacancies, congressPlan, leftOffice, senateList } from "../scripts/lib/congress-seats.mjs";

/** The federal roster against unitedstates/congress-legislators (sync-congress-roster-diff.mjs). */
const today = "2026-12-22";
const row = (bio: string, full_name: string, over = {}) => ({ id: `id-${bio}`, bioguide_id: bio, full_name, state: "OK", role: "us_house", district: "1", active: true, term_start_date: "2025-01-03", term_end_date: "2027-01-03", ...over });
const member = (first: string, last: string, t = {}, nickname?: string) => ({ m: { name: { first, last, nickname, official_full: `${first} ${last}` } }, t: { type: "rep", state: "OK", district: 1, start: "2025-01-03", end: "2027-01-03", ...t } });

describe("what the current file changes", () => {
  it("a House member sworn into the Senate changes seat; their successor's record gets its own name", () => {
    const p = congressPlan([row("H001082", "Kevin Hern"), row("T000493", "Kevin Hern")], new Map([
      ["H001082", member("Kevin", "Hern", { type: "sen", district: undefined, start: "2026-11-30" })],
      ["T000493", member("Mark", "Tedford", { start: "2026-11-30" })],
    ]), today);
    expect(p.moved.map((x) => x.bio)).toEqual(["H001082"]);
    expect(p.renamed.map((x) => x.bio)).toEqual(["T000493"]);
    expect([p.departed, p.newcomers, p.redistricted]).toEqual([[], [], []]);
  });
  it("a nickname is not a wrong name, and an at-large district is not a new one", () => {
    const p = congressPlan([row("A000001", "Chuck Grass", { district: "0" })], new Map([["A000001", member("Charles", "Grass", { district: 0 }, "Chuck")]]), today);
    expect([p.renamed, p.redistricted]).toEqual([[], []]);
  });
  it("a new district number, a new term's end and a returning member are seen", () => {
    const p = congressPlan([row("A000001", "Ann Abbott"), row("B000001", "Bob Baker", { active: false })], new Map([
      ["A000001", member("Ann", "Abbott", { district: 5, end: "2029-01-03" })], ["B000001", member("Bob", "Baker")]]), today);
    expect(p.redistricted).toHaveLength(1);
    expect(p.endFixes).toHaveLength(1);
    expect(p.back.map((x) => x.bio)).toEqual(["B000001"]);
  });
  it("a new Congress is not a broken source; the same number leaving mid-term is", () => {
    const many = Array.from({ length: MAX_EARLY + 60 }, (_, i) => row(`X${String(i).padStart(6, "0")}`, `Member ${i}`));
    expect(congressPlan(many, new Map(), "2027-01-03").held).toBe(false);
    expect(congressPlan(many, new Map(), today).held).toBe(true);
  });
});

describe("leaving before the term ends takes a second word", () => {
  const clerk = clerkVacancies(`<div>California &ndash; 34th District</div><p>Resigned December 03, 2026</p><a>Rep. Jimmy Gomez</a><div>Oklahoma &ndash; 1st District</div><p>Resigned November 27, 2026</p><a>Rep. Kevin Hern</a><a>Rep. Mark Tedford</a><p>Oath of Office on November 30, 2026</p>`);
  const gomez = row("G000585", "Jimmy Gomez", { state: "CA", district: "34" });
  const boebert = row("B000825", "Lauren Boebert", { state: "CO", district: "4" });
  it("the House Clerk's vacancies page is one, for the person who left and not the one who took the seat", () => {
    expect(leftOffice(gomez, { clerk, today })).toMatchObject({ day: "2026-12-03" });
    expect(leftOffice(row("T000493", "Mark Tedford"), { clerk, today })).toBeNull();
  });
  it("missing alone is never enough; a stated date is, once it is three days old", () => {
    expect(leftOffice(boebert, { clerk, today })).toBeNull();
    expect(leftOffice(boebert, { clerk, ended: "2026-12-21", today })).toBeNull();
    expect(leftOffice(boebert, { clerk, ended: "2026-12-21", today: "2026-12-24" })).toMatchObject({ day: "2026-12-21" });
  });
  it("a senator is gone when the Senate's own list, updated since, no longer has them", () => {
    const xml = (day: string, extra = "") => `<last_updated>${day}T10:08-05:00</last_updated>${Array.from({ length: 99 }, (_, i) => `<bioguide_id>S${String(i).padStart(6, "0")}</bioguide_id>`).join("")}${extra}`;
    const sen = row("A000383", "Alan Armstrong", { role: "us_senate", district: null });
    const at = (x: string) => leftOffice(sen, { ended: "2026-12-20", senate: senateList(x), today });
    expect(at(xml("2026-12-21"))).toMatchObject({ day: "2026-12-20" });
    expect(at(xml("2026-12-15"))).toBeNull();
    expect(at(xml("2026-12-21", "<bioguide_id>A000383</bioguide_id>"))).toBeNull();
  });
  it("when the term is over, missing is enough", () => {
    expect(leftOffice(gomez, { today: "2027-01-03" })).toEqual({ day: "2027-01-03", why: "their term ended" });
  });
});
