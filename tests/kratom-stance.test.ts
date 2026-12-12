import { describe, expect, it } from "vitest";
import { STANCE_VALUES, TRACKED_RELEVANCE, isStance, isTrackedRelevance, normalizeStance } from "@/lib/kratom-stance";
import { STUB_BILL_MARK, isUnverifiedStub } from "@/lib/bill-guards";
import { STUB_MARK } from "../scripts/verify-stub-bills.mjs";

describe("one kratom-stance rule", () => {
  it("holds pro, anti and neutral, and counts only the two that take a side", () => {
    expect([...STANCE_VALUES].sort()).toEqual(["anti", "neutral", "pro"]);
    expect([...TRACKED_RELEVANCE].sort()).toEqual(["anti", "pro"]);
    expect(TRACKED_RELEVANCE.every((s) => STANCE_VALUES.includes(s))).toBe(true);
    expect(Object.isFrozen(STANCE_VALUES) && Object.isFrozen(TRACKED_RELEVANCE)).toBe(true);
  });
  it("keeps neutral bills (mention kratom, take no side) out of the counts", () => {
    expect(isTrackedRelevance("neutral")).toBe(false);
    expect(isTrackedRelevance("anti")).toBe(true);
    expect(isStance("neutral")).toBe(true);
    expect(isStance("unknown")).toBe(false);
    expect(isStance(null)).toBe(false);
  });
  it("normalizes model output and falls back on anything else", () => {
    expect(normalizeStance(" Anti ", null)).toBe("anti");
    expect(normalizeStance("ally", "neutral")).toBe("neutral");
    expect(normalizeStance(undefined, null)).toBeNull();
  });
});

describe("one stub-bill mark", () => {
  it("is the same string the extractor writes, the verifier looks for and the site hides", () => {
    expect(STUB_MARK).toBe(STUB_BILL_MARK);
    expect(isUnverifiedStub(`[OK] HB 1 — ${STUB_BILL_MARK}`)).toBe(true);
  });
});
