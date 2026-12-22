/**
 * The news reader's archive fallback (2026-12-06): when a publisher's bot wall
 * refuses us, read the Internet Archive's EXISTING copy. Never ask the archive
 * to fetch for us, and never disguise the reader.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { snapshotFromAvailability, findSnapshot } from "../scripts/lib/wayback.mjs";

const URL_ = "https://www.hhs.gov/press-room/x.html";

describe("snapshotFromAvailability", () => {
  it("builds the raw-capture URL for a 200 snapshot", () => {
    const json = { archived_snapshots: { closest: { available: true, status: "200", timestamp: "20261205172444", url: "http://web.archive.org/web/20261205172444/x" } } };
    expect(snapshotFromAvailability(json, URL_)).toEqual({
      timestamp: "20261205172444",
      rawUrl: `https://web.archive.org/web/20261205172444id_/${URL_}`,
    });
  });

  it.each([
    [{}],
    [{ archived_snapshots: {} }],
    [{ archived_snapshots: { closest: { available: true, status: "403", timestamp: "20261205172444" } } }],
    [{ archived_snapshots: { closest: { available: false, status: "200", timestamp: "20261205172444" } } }],
    [{ archived_snapshots: { closest: { available: true, status: "200", timestamp: "../evil" } } }],
  ])("no usable snapshot → null (%j)", (json) => {
    expect(snapshotFromAvailability(json, URL_)).toBeNull();
  });

  it("never throws on a network failure", async () => {
    const boom = async () => { throw new Error("ECONNRESET"); };
    expect(await findSnapshot(URL_, { fetchImpl: boom as unknown as typeof fetch })).toBeNull();
  });
});

describe("the reader stays honest", () => {
  const lib = readFileSync("scripts/lib/wayback.mjs", "utf8");
  const reader = readFileSync("scripts/extract-news-content.mjs", "utf8");

  it("only reads existing snapshots: no Save Page Now", () => {
    expect(lib).not.toMatch(/web\.archive\.org\/save/);
  });

  it("identifies itself as iKratom, not as a browser", () => {
    expect(lib).toMatch(/compatible; iKratom-reader/);
    expect(lib + reader).not.toMatch(/Chrome\/\d|Safari\/\d|Firefox\/\d/);
  });

  it("the archive copy is tried only when the publisher gave nothing readable", () => {
    expect(reader).toMatch(/if \(got\.paragraphs\.length === 0 && \(blocked \|\| !html \|\| fetchErr\)\)/);
  });
});
