/**
 * PJ round 6: "Recent wins". Real outcomes only, each with a source, worded as
 * what happened (never ally/opponent), natural-leaf axis only, and dead never
 * beats terminal.
 */
import { describe, expect, it } from "vitest";
import { billWins, localWins, pickSourceUrl, recentWins, winDate, type WinBillRow, type WinOutcomeRow } from "@/lib/recent-wins";
import { measureKind } from "../scripts/lib/local-vote-kind.mjs";

const out = (over: Partial<WinOutcomeRow> = {}): WinOutcomeRow => ({
  id: "o1", state: "GA", locality: "Dawson County", vote_date: "2026-12-03", outcome: "passed",
  measure: "Kratom sales rules with license penalties", measure_kind: "regulation", instead_of_ban: true,
  source_url: "https://www.dawsonnews.com/x", ...over,
});

const bill = (over: Partial<WinBillRow> = {}): WinBillRow => ({
  id: "b1", state: "ND", bill_number: "SB 2408", title: "A BILL to ban kratom", status: "dead",
  kratom_relevance: "anti", targets_natural_leaf: true, last_action_at: "2026-09-04", signed_at: null,
  official_url: "https://ndlegis.gov/x", source_url: null, scope: "state", verification_status: null, ...over,
});

describe("local wins", () => {
  it("lists a regulation adopted instead of a proposed ban (Dawson County)", () => {
    const [w] = localWins([out()]);
    expect(w).toMatchObject({ kind: "local_regulation_instead", place: "Dawson County, GA", date: "2026-12-03", headline: "Adopted rules instead of a ban" });
    expect(w.sourceUrl).toMatch(/^https:/);
  });
  it("never lists a passed ban, and needs a source for instead_of_ban", () => {
    expect(localWins([out({ measure_kind: "ban", instead_of_ban: false })])).toEqual([]);
    expect(localWins([out({ instead_of_ban: false })])).toEqual([]);
    expect(localWins([out({ source_url: null })])).toEqual([]);
  });
  it("lists a defeated leaf ban once, but not a synthetics-only one or a tabled one", () => {
    const failed = out({ id: "f", locality: "Peoria", state: "IL", outcome: "failed", measure_kind: "ban", measure: "Council rejects kratom ban - WEEK", instead_of_ban: false });
    const copy = { ...failed, id: "f2", vote_date: "2026-12-05" };
    const wins = localWins([copy, failed]);
    expect(wins).toHaveLength(1);
    expect(wins[0]).toMatchObject({ key: "local:f", detail: "Council rejects kratom ban" });
    expect(localWins([{ ...failed, measure: "Springfield rejects ban on synthetic kratom" }])).toEqual([]);
    expect(localWins([{ ...failed, outcome: "tabled" }])).toEqual([]);
  });
  it("drops a defeated ban when a ban passed in the same place later", () => {
    const failed = out({ locality: "Spokane", state: "WA", outcome: "failed", measure_kind: "ban", instead_of_ban: false, vote_date: "2026-04-01" });
    const later = { ...failed, id: "p", outcome: "passed", vote_date: "2026-05-09" };
    expect(localWins([failed, later])).toEqual([]);
  });
});

describe("state bill wins", () => {
  it("lists a leaf ban that died, a vetoed one, and a pro law", () => {
    const wins = billWins([
      bill(),
      bill({ id: "v", state: "KY", bill_number: "HB 1", status: "vetoed" }),
      bill({ id: "p", state: "DE", bill_number: "HB 332", status: "enacted", kratom_relevance: "pro", signed_at: "2026-09-08", last_action_at: "2026-09-10" }),
    ]);
    const byKind = Object.fromEntries(wins.map((w) => [w.kind, w]));
    expect(byKind.state_ban_failed).toMatchObject({ place: "North Dakota", href: "/bills/b1", headline: "Ban bill did not pass" });
    expect(byKind.state_ban_vetoed.place).toBe("Kentucky");
    expect(byKind.pro_law_enacted).toMatchObject({ date: "2026-09-08", headline: "Became law" });
  });
  it("skips synthetics-only bans, anti laws, pro bills that died, and rows with no source", () => {
    expect(billWins([bill({ targets_natural_leaf: false })])).toEqual([]);
    expect(billWins([bill({ status: "enacted" })])).toEqual([]);
    expect(billWins([bill({ kratom_relevance: "pro" })])).toEqual([]);
    expect(billWins([bill({ official_url: null, source_url: "not a url" })])).toEqual([]);
  });
  it("dead never beats terminal: a twin that is law, or still moving later, cancels the claim", () => {
    expect(billWins([bill(), bill({ id: "t", bill_number: "SB2408", status: "enacted" })])).toEqual([]);
    expect(billWins([bill(), bill({ id: "t", status: "passed_chamber", last_action_at: "2026-10-01" })])).toEqual([]);
    // a twin not yet classified doesn't hide the win; one that says "not the leaf" does
    expect(billWins([bill({ targets_natural_leaf: null }), bill({ id: "b2" })])).toHaveLength(1);
    expect(billWins([bill({ targets_natural_leaf: false }), bill({ id: "b2" })])).toEqual([]);
    // two dead copies on different dates are still one win
    expect(billWins([bill({ last_action_at: "2026-03-11" }), bill({ id: "b2" })])).toHaveLength(1);
  });
});

describe("the reading of the bill's text decides (PJ, 2026-12-19)", () => {
  const hemp = { title: "Controlled substances; psychoactive derivatives of hemp added as Schedule I drug", leaf_stance: "unaddressed", mitragynine_stance: "unaddressed" };
  it("AL SB 132, a hemp bill tagged anti, is not a defeated kratom ban", () => {
    expect(billWins([bill({ state: "AL", bill_number: "SB 132", ...hemp })])).toEqual([]);
  });
  it("KS HB 2765, which adds only 7-OH, is not one either; KS SB 497, which adds both, is", () => {
    const title = "Adding and removing certain substances in schedules I, III and IV of the uniform controlled substances act";
    expect(billWins([bill({ state: "KS", bill_number: "HB 2765", title, leaf_stance: "unaddressed", mitragynine_stance: "unaddressed" })])).toEqual([]);
    expect(billWins([bill({ state: "KS", bill_number: "SB 497", title, leaf_stance: "unaddressed", mitragynine_stance: "schedules" })])).toHaveLength(1);
  });
  it("a bill that only limits sales (FL H 1205, TN HB 1728) is not called a ban", () => {
    expect(billWins([bill({ title: "Kratom", leaf_stance: "restricts", mitragynine_stance: "restricts" })])).toEqual([]);
  });
  it("a bill nobody has read yet counts only when its title names kratom", () => {
    expect(billWins([bill({ leaf_stance: null })])).toHaveLength(1);
    expect(billWins([bill({ title: "Uniform Controlled Substances Act; revise schedules" })])).toEqual([]);
  });
  it("an unrelated law tagged pro is not listed as a law that passed", () => {
    const law = { status: "enacted", kratom_relevance: "pro", signed_at: "2026-09-08" };
    expect(billWins([bill({ ...law, ...hemp, title: "Unfair Real Estate Service Agreement Act" })])).toEqual([]);
    expect(billWins([bill({ ...law, title: "Virginia Consumer Protection Act", leaf_stance: "preserves" })])).toHaveLength(1);
  });
});

describe("bill rows that never count", () => {
  it("skips news stubs and rows hidden as unverified, but keeps retired ones", () => {
    expect(billWins([bill({ title: "HB 9 (auto-extracted from kratom-related coverage)" })])).toEqual([]);
    expect(billWins([bill({ verification_status: "unverified" })])).toEqual([]);
    expect(billWins([bill({ scope: "municipal" })])).toEqual([]);
  });
  it("links a readable page, not a legislature API or data file", () => {
    expect(pickSourceUrl("https://ndlegis.gov/api/assembly/69-2025/data/bills.json", "https://openstates.org/nd/bills/69/HB1628/")).toBe("https://openstates.org/nd/bills/69/HB1628/");
    expect(pickSourceUrl("https://billstatus.ls.state.ms.us/2026/pdf/history/HB/HB0865.xml", null)).toBe("https://billstatus.ls.state.ms.us/2026/pdf/history/HB/HB0865.xml");
    expect(pickSourceUrl("https://alison.legislature.state.al.us/bill-search", "https://openstates.org/al/bills/2025rs/SB132/")).toBe("https://openstates.org/al/bills/2025rs/SB132/");
    expect(pickSourceUrl(null, "nope")).toBeNull();
  });
});

describe("recentWins", () => {
  it("keeps the last 12 months, newest first", () => {
    const wins = recentWins([out()], [bill(), bill({ id: "old", bill_number: "HB 9", last_action_at: "2025-06-01" })], "2026-12-12");
    expect(wins.map((w) => w.key)).toEqual(["local:o1", "bill:b1"]);
  });
});

describe("helpers", () => {
  it("reads what a local measure is about", () => {
    expect(measureKind("Warren County votes to ban sales of kratom")).toBe("ban");
    expect(measureKind("Blue Springs bans synthetic 7-OH, regulates kratom for adults")).toBe("ban");
    expect(measureKind("Excelsior Springs approves new kratom sales rules")).toBe("regulation");
    expect(measureKind("Kershaw County passes ordinance restricting gas station drugs")).toBeNull();
  });
  it("dates a win without the year inside the current year", () => {
    expect(winDate("2026-12-03", 2026)).toBe("Dec 3");
    expect(winDate("2025-12-03", 2026)).toBe("Dec 3, 2025");
  });
});
