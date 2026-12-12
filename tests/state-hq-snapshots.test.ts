import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { chunk, motionKind, tallyKratomVotes, voteDirection, VOTE_ID_CHUNK } from "../src/lib/vote-tally";

/**
 * State HQ (2026-10-13): the officials directory read up to ~250 KB uncached on
 * every render, and its vote query put a whole state's ids (419 for New
 * Hampshire) into one URL. These pin the fix and its wiring.
 */
describe("chunk", () => {
  it("keeps every id, in order, at most VOTE_ID_CHUNK per request", () => {
    const ids = Array.from({ length: 419 }, (_, i) => `id-${i}`); // New Hampshire
    const parts = chunk(ids, VOTE_ID_CHUNK);
    expect(parts).toHaveLength(5);
    expect(parts.every((p) => p.length <= VOTE_ID_CHUNK)).toBe(true);
    expect(parts.flat()).toEqual(ids);
  });
  it("handles empty and exact multiples", () => {
    expect(chunk([], 100)).toEqual([]);
    expect(chunk([1, 2, 3, 4], 2)).toEqual([[1, 2], [3, 4]]);
    expect(() => chunk([1], 0)).toThrow();
  });
  it("stays under a URL size PostgREST accepts", () => {
    expect(VOTE_ID_CHUNK * 37).toBeLessThan(8000); // 36-char uuid + comma
  });
});

describe("tallyKratomVotes", () => {
  const row = (legislator_id: string | null, vote_value: number, rel: string | null, asArray = false, motion = "Third Reading Final Passage") => ({
    legislator_id,
    vote_value,
    bill_votes: asArray ? [{ motion, bills: [{ kratom_relevance: rel }] }] : { motion, bills: { kratom_relevance: rel } },
  });
  it("counts votes on the bill: yes on anti or no on pro restricts, the reverse protects", () => {
    const t = tallyKratomVotes([row("a", 1, "anti"), row("a", 2, "pro", true), row("a", 1, "pro"), row("a", 2, "anti")]);
    expect(t.a).toEqual({ total: 4, restrict: 2, protect: 2 });
  });
  it("a yes on an amendment to a ban is not a vote to restrict (LA SB 154, Rep. Egan)", () => {
    const t = tallyKratomVotes([
      row("egan", 1, "anti", false, "AMENDMENT # 3496 BY EGAN, MOTION TO ADOPT"),
      row("egan", 1, "anti", true, "hallstrom am# adopted"),
      row("egan", 1, "anti", false, "(H) Appropriations--to table"),
      row("egan", 4, "anti", false, "FINAL PASSAGE (#640)"),
    ]);
    expect(t.egan).toEqual({ total: 4, restrict: 0, protect: 0 });
  });
  it("skips rows without a legislator or a bill", () => {
    const t = tallyKratomVotes([row(null, 1, "anti"), { legislator_id: "b", vote_value: 1, bill_votes: null }]);
    expect(t).toEqual({});
  });
});

describe("motionKind / voteDirection", () => {
  it.each([
    ["FINAL PASSAGE (#640)", "bill"],
    ["Senate passed as amended", "bill"],
    ["Do Pass Amended", "bill"],
    ["Motion to concur in House amendments", "bill"],
    ["Vote: Adoption of the resolution", "bill"],
    ["AMENDMENT # 3496 BY EGAN, MOTION TO ADOPT", "amendment"],
    ["hallstrom am# adopted", "amendment"],
    ["CO-AUTHORS", "procedural"],
    ["(H) Appropriations--to table", "procedural"],
    ["", "unclear"],
    [null, "unclear"],
  ])("%s is a %s vote", (motion, kind) => {
    expect(motionKind(motion)).toBe(kind);
  });
  it("only a vote on the bill has a direction; absences are missed", () => {
    expect(voteDirection("FINAL PASSAGE", 1, "anti")).toBe("restrict");
    expect(voteDirection("FINAL PASSAGE", 2, "anti")).toBe("protect");
    expect(voteDirection("Third reading", 1, "pro")).toBe("protect");
    expect(voteDirection("Third reading", 2, "pro")).toBe("restrict");
    expect(voteDirection("AMENDMENT # 3476 BY AMEDEE", 1, "anti")).toBe("none");
    expect(voteDirection("FINAL PASSAGE", 1, "neutral")).toBe("none");
    expect(voteDirection("FINAL PASSAGE", 4, "anti")).toBe("missed");
  });
});

describe("wiring", () => {
  // The hub loaders and the getStateHub snapshot wiring were split out of page.tsx
  // (size guard), so the wiring is read across the page and its hub files.
  const read = (p: string) => readFileSync(new URL(`../src/app/states/[code]/${p}`, import.meta.url), "utf8");
  const page = ["page.tsx", "state-hub-fast.ts", "state-hub-legislative.ts"].map(read).join("\n");
  const officials = readFileSync(new URL("../src/app/states/[code]/StateOfficials.tsx", import.meta.url), "utf8");
  const data = readFileSync(new URL("../src/app/states/[code]/state-officials-data.ts", import.meta.url), "utf8");

  it("the hub reads both parts through publicSnapshot", () => {
    expect(page).toMatch(/publicSnapshot\("state-hub", "v1", codeUpper, 900,/);
    expect(page).toMatch(/publicSnapshot\("state-hub-legislative", "v1", codeUpper, 6 \* 3600,/);
  });

  it("each loader throws on its core query (so a failing Supabase serves the last good copy)", () => {
    expect(page).toMatch(/if \(bills\.error\) throw/);
    expect(page).toMatch(/if \(stateLegs\.error\) throw/);
    expect(data).toMatch(/if \(error\) throw/);
  });

  it("the officials component no longer queries Supabase itself", () => {
    expect(officials).not.toMatch(/\.from\(|\.rpc\(|createAnonClient/);
    expect(officials).toMatch(/getStateOfficials\(state\)\.catch\(/);
  });

  it("votes are fetched in chunks and cached", () => {
    expect(data).toMatch(/chunk\(officials\.map\(\(o\) => o\.id\), VOTE_ID_CHUNK\)/);
    expect(data).toMatch(/publicSnapshot\("state-officials", "v2", state, 6 \* 3600,/);
  });
});
