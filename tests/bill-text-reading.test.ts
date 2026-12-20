/**
 * PJ, 2026-12-19: KS HB 2765 adds 7-OH to Schedule I 19,056 characters in, and
 * our reader stopped at 14,000, so the page said the bill never mentions it.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { billTextForReading, isWholeText, kratomMentions, untagIfNotKratom } from "../scripts/lib/bill-text-reading.mjs";

const filler = (n: number) => "Acetylfentanyl 9821. ".repeat(Math.ceil(n / 21)).slice(0, n);
const deep = filler(19_056) + "(47)(32) 7-hydroxymitragynine (7-OH) (33) Hydroxypethidine 9627 " + filler(50_000);

describe("billTextForReading", () => {
  it("keeps a passage that names 7-OH however deep it is", () => {
    for (const cap of [4_000, 12_000, 14_000]) {
      const out = billTextForReading(deep, cap);
      expect(out, String(cap)).toContain("(47)(32) 7-hydroxymitragynine (7-OH) (33) Hydroxypethidine 9627");
      expect(out.length, String(cap)).toBeLessThanOrEqual(cap);
      expect(out.startsWith(deep.slice(0, 1_500))).toBe(true);
    }
  });
  it("returns a short bill unchanged, and says so when the rest never names kratom", () => {
    expect(billTextForReading("An act about kratom.", 4_000)).toBe("An act about kratom.");
    expect(billTextForReading(filler(30_000), 4_000)).toMatch(/none of which name kratom/);
  });
  it("stays under the cap when a long bill names kratom on every page", () => {
    const busy = (filler(700) + " kratom products ").repeat(120);
    const out = billTextForReading(busy, 14_000);
    expect(out.length).toBeLessThanOrEqual(14_000);
    expect(out).toMatch(/more mentions/);
  });
});

describe("untagIfNotKratom", () => {
  const b = (over = {}) => ({
    title: "Unfair Real Estate Service Agreement Act", kratom_relevance: "pro", relevance_confidence: 0.85,
    summary_ai: "This bill would protect kratom buyers.", bill_text_versions: [{ text: filler(2_000) }], ...over,
  });
  it("untags a bill whose whole text never names kratom, and drops the summary that claimed it", () => {
    expect(untagIfNotKratom(b())).toMatchObject({ kratom_relevance: "neutral", targets_natural_leaf: false, summary_ai: null, advocacy_callout: null });
    expect(untagIfNotKratom(b({ summary_ai: "This bill covers real estate agreements." }))).not.toHaveProperty("summary_ai");
  });
  it("leaves everything it can't be sure of", () => {
    expect(untagIfNotKratom(b({ title: "Kratom; legal age 21" }))).toBeNull();
    expect(untagIfNotKratom(b({ bill_text_versions: [] }))).toBeNull();
    expect(untagIfNotKratom(b({ bill_text_versions: [{ text: filler(60_000) }] }))).toBeNull(); // cut off by the fetcher
    expect(untagIfNotKratom(b({ bill_text_versions: [{ text: filler(2_000) }, { text: filler(900) + " mitragynine " }] }))).toBeNull();
    expect(untagIfNotKratom(b({ relevance_confidence: 1 }))).toBeNull(); // a person set it
    expect(untagIfNotKratom(b({ kratom_relevance: "neutral" }))).toBeNull();
  });
});

describe("helpers", () => {
  it("counts every spelling and knows a cut-off text", () => {
    expect(kratomMentions("Mitragyna speciosa (kratom), mitragynine, 7-OH, 7 OH, 7-hydroxymitragynine")).toBe(7);
    expect(kratomMentions("Section 17-OHIO, 4-OH-DMT")).toBe(0);
    expect(isWholeText(filler(60_000))).toBe(false);
    expect(isWholeText(filler(61_000))).toBe(true);
  });
});

it("all three readers use it, and the weaker one no longer overwrites the better reading", () => {
  const read = (f: string) => readFileSync(`scripts/${f}.mjs`, "utf8");
  for (const f of ["classify-bill-substance", "enrich-bill-journey", "enrich-bills-deep"]) expect(read(f), f).toMatch(/billTextForReading\(/);
  expect(read("enrich-bill-journey")).toMatch(/if \(!readBy && ST/);
});
