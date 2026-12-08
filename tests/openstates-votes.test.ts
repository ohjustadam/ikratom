/**
 * OpenStates roll calls with an empty identifier all got a NULL synthetic id,
 * so every vote on a bill was written onto one row (LA SB 154: Rep. Egan
 * "yes, yes, other" for a vote he did not cast). 2026-12-08.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  synthesizeRollCallId,
  openStatesVoteKey,
  isStapled,
  memberRowsFor,
  nameMapFromRows,
  optionToCode,
  voterResolver,
  voterOcdId,
} from "../scripts/lib/openstates-votes.mjs";

const BILL = { id: "bedb783f-6c17-4367-aaf7-15381d46479b" };
const HOUSE = { identifier: "", id: "ocd-vote/5fce496b", motion_text: "FINAL PASSAGE (#640)", start_date: "2025-05-27", organization: { classification: "lower" } };
const SENATE = { identifier: "", id: "ocd-vote/aa11", motion_text: "FINAL PASSAGE (#640)", start_date: "2025-05-27", organization: { classification: "upper" } };

describe("the roll-call key", () => {
  it("an empty identifier never makes a null id, and two votes never share one", () => {
    const h = synthesizeRollCallId(openStatesVoteKey(HOUSE, BILL));
    const s = synthesizeRollCallId(openStatesVoteKey(SENATE, BILL));
    expect(h).not.toBeNull();
    expect(s).not.toBeNull();
    expect(h).not.toBe(s);
    expect(h).toBeLessThan(0); // OpenStates ids stay negative
  });

  it("a real identifier keeps the key existing rows were written with", () => {
    expect(openStatesVoteKey({ identifier: "HB1-2026-03-01", id: "ocd-vote/x" }, BILL)).toBe("HB1-2026-03-01");
  });

  it("with neither id, the fallback still separates the chambers", () => {
    const a = openStatesVoteKey({ ...HOUSE, id: "" }, BILL);
    const b = openStatesVoteKey({ ...SENATE, id: "" }, BILL);
    expect(a).not.toBe(b);
    expect(a).not.toBe("");
  });
});

describe("rebuilding a stapled roll call", () => {
  const EGAN = "dba6e0f5-4f1b-438e-8107-16af4f8543ce";
  const raw = [
    { voter_name: "Egan", option: "other" },
    { voter_name: "Bacala", option: "yes" },
    { voter_name: "Nobody", option: "no" },
  ];
  const stapled = [
    { legislator_name: "Egan", legislator_id: EGAN, vote_text: "yes" },
    { legislator_name: "Egan", legislator_id: EGAN, vote_text: "yes" },
    { legislator_name: "Egan", legislator_id: EGAN, vote_text: "other" },
    { legislator_name: "Bacala", legislator_id: "f5061218", vote_text: "yes" },
  ];

  it("spots a roll call that counts a legislator twice or has more rows than voters", () => {
    expect(isStapled(raw, stapled)).toBe(true);
    expect(isStapled(raw, stapled.slice(2))).toBe(false);
  });

  it("one row per voter, the vote from the roll call's own list, identity kept", () => {
    const rows = memberRowsFor(raw, "bv1", nameMapFromRows(stapled));
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ bill_vote_id: "bv1", legislator_id: EGAN, vote_text: "other", vote_value: 0, legiscan_people_id: null });
    expect(rows[1]).toMatchObject({ legislator_id: "f5061218", vote_text: "yes", vote_value: 1 });
    expect(rows[2].legislator_id).toBeNull();
  });

  it("a name stored with two different people resolves to nobody", () => {
    const f = nameMapFromRows([
      { legislator_name: "Carter", legislator_id: "a" },
      { legislator_name: "Carter", legislator_id: "b" },
    ]);
    expect(f("Carter")).toBeNull();
  });

  it("vote codes match what the sync always wrote", () => {
    expect([optionToCode("yes"), optionToCode("no"), optionToCode("not voting"), optionToCode("absent"), optionToCode("other")]).toEqual([1, 2, 3, 4, 0]);
  });
});

describe("the sync uses the shared key", () => {
  const sync = readFileSync("scripts/sync-bill-votes-via-openstates.mjs", "utf8");
  it("never hashes v.identifier ?? … again", () => {
    expect(sync).not.toMatch(/synthesizeRollCallId\(v\.identifier \?\?/);
    expect(sync.match(/synthesizeRollCallId\(openStatesVoteKey\(v, bill\)\)/g)?.length).toBe(2);
  });
  it("keeps stored name links when it rewrites members, and matches by person id first", () => {
    expect(sync).toMatch(/kept: keptLink/);
    expect(sync).toMatch(/voterResolver\(\{ byOcd: legByOcd/);
    expect(sync).toMatch(/openstates_id/);
  });
});

describe("who cast a vote", () => {
  const EGAN = "dba6e0f5-4f1b-438e-8107-16af4f8543ce";
  const byOcd = new Map([["ocd-person/egan", EGAN], ["ocd-person/gone", "former-member"]]);
  const byName = new Map([["jane doe", "doe-id"]]);
  const resolve = voterResolver({ byOcd, byName, kept: (n: string) => (n === "Kept" ? "kept-id" : null) });

  it("OpenStates' person id wins, even for a surname-only name or a member who has left", () => {
    expect(resolve("Egan", { voter: { id: "ocd-person/egan" } })).toBe(EGAN);
    expect(resolve("Somebody", { voter_id: "ocd-person/gone" })).toBe("former-member");
  });
  it("then the full name, then Last, First, then a stored link", () => {
    expect(resolve("Jane Doe", {})).toBe("doe-id");
    expect(resolve("Doe, Jane", {})).toBe("doe-id");
    expect(resolve("Kept", {})).toBe("kept-id");
    expect(resolve("Nobody", { voter: { id: "ocd-person/unknown" } })).toBeNull();
  });
  it("only an ocd-person id counts as a person id", () => {
    expect(voterOcdId({ voter: { id: "ocd-person/x" } })).toBe("ocd-person/x");
    expect(voterOcdId({ voter: { id: "12345" } })).toBeNull();
    expect(voterOcdId({})).toBeNull();
  });
});

describe("the repair and the backfill cover the whole record", () => {
  const repair = readFileSync("scripts/repair-openstates-vote-members.mjs", "utf8");
  const legiscan = readFileSync("scripts/sync-bills-via-legiscan.mjs", "utf8");
  it("the repair fills a roll call with no members and re-links by person id", () => {
    expect(repair).toMatch(/why = "empty"/);
    expect(repair).toMatch(/why = "relinked"/);
    expect(repair).toMatch(/why = "orphaned copies"/);
    // Its own check paged without an order once and reported 490 doubles that were not there.
    expect(repair).toContain(`.not("legislator_id", "is", null).order("id")`);
  });
  it("the LegiScan backfill takes every pro or anti bill, dead ones too, and memberless roll calls", () => {
    const sel = legiscan.slice(legiscan.indexOf("} else if (VOTES_BACKFILL) {"), legiscan.indexOf("if (bills.length === 0)"));
    expect(sel).not.toMatch(/\.in\("status"/);
    expect(sel).toMatch(/withMembers/);
  });
});
