/**
 * PJ, 2026-12-08: searching "peter egan" found him, but tapping the result
 * showed "Something broke". Search linked /legislators/LA#<id>; the page got
 * "LA" as the id and Postgres threw on the non-uuid.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { readLegislatorRouteId, stateListHref } from "../src/lib/legislator-route-id";

const ID = "dba6e0f5-4f1b-438e-8107-16af4f8543ce";

describe("readLegislatorRouteId", () => {
  it("a uuid is a legislator id", () => {
    expect(readLegislatorRouteId(ID)).toEqual({ kind: "id", id: ID });
    expect(readLegislatorRouteId(ID.toUpperCase())).toEqual({ kind: "id", id: ID });
  });

  it("an old state-code link goes to that state's list", () => {
    expect(readLegislatorRouteId("LA")).toEqual({ kind: "state", state: "LA" });
    expect(readLegislatorRouteId("la")).toEqual({ kind: "state", state: "LA" });
    expect(stateListHref("LA")).toBe("/legislators?state=LA");
  });

  it.each(["", "LAX", "not-an-id", "%E0%A4%A", "dba6e0f5-4f1b-438e-8107", "../admin"])(
    "anything else is not-found, never a throw (%j)",
    (raw) => {
      expect(readLegislatorRouteId(raw)).toEqual({ kind: "none" });
    },
  );
});

describe("the pages and the search use it", () => {
  const search = readFileSync("src/lib/site-search.ts", "utf8");
  const detail = readFileSync("src/app/legislators/[id]/page.tsx", "utf8");
  const briefing = readFileSync("src/app/legislators/[id]/briefing/page.tsx", "utf8");

  it("search links a legislator by id, not by state", () => {
    expect(search).toContain("href: `/legislators/${l.id}`");
    expect(search).not.toMatch(/\/legislators\/\$\{l\.state\}/);
  });

  it("both legislator pages check the segment before any lookup", () => {
    for (const src of [detail, briefing]) {
      const guard = src.indexOf("readLegislatorRouteId(raw)");
      const lookup = Math.min(
        ...["getLegislatorPublicSnapshot(id)", "getBriefingPublic(id)"].map((s) => {
          const i = src.indexOf(s);
          return i < 0 ? Infinity : i;
        }),
      );
      expect(guard).toBeGreaterThan(-1);
      expect(guard).toBeLessThan(lookup);
      expect(src.match(/readLegislatorRouteId\(raw\)/g)?.length).toBe(2); // metadata + page
    }
  });
});

describe("scores print their scale", () => {
  it("risk, openness and pressure say /100 where members read them", () => {
    expect(readFileSync("src/components/ThreatScorePair.tsx", "utf8")).toContain("risk {threat}/100 · openness {vulnerability}/100");
    expect(readFileSync("src/app/legislators/[id]/MemberGates.tsx", "utf8")).toContain("Pressure {data.pressureIndex}/100");
  });
});
