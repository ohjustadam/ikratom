/**
 * Enacted kratom bills never got their LegiScan id because "S.B. 58" was
 * compared with LegiScan's "SB58" (and "SB25-072" with "SB072"). 2026-12-08.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { billNumberKey } from "../scripts/lib/bill-number.mjs";

describe("billNumberKey", () => {
  it("one form for the ways states and LegiScan write a number", () => {
    expect(billNumberKey("S.B. 58")).toBe("SB58");
    expect(billNumberKey("SB58")).toBe("SB58");
    expect(billNumberKey("SB 25-072")).toBe("SB72");
    expect(billNumberKey("SB072")).toBe("SB72");
    expect(billNumberKey("A 9156B")).toBe("A9156");
    expect(billNumberKey("A09156")).toBe("A9156");
    expect(billNumberKey("HB0012")).toBe("HB12");
    expect(billNumberKey("H.B. 332")).toBe("HB332");
    expect(billNumberKey("LD 1546")).toBe("LD1546");
  });
  it("different bills stay different", () => {
    expect(billNumberKey("HB 12")).not.toBe(billNumberKey("SB 12"));
    expect(billNumberKey("HB 12")).not.toBe(billNumberKey("HB 120"));
    expect(billNumberKey("HJR 1")).not.toBe(billNumberKey("HB 1"));
  });
  it("the all-years search compares in that form", () => {
    const src = readFileSync("scripts/sync-bills-via-legiscan.mjs", "utf8");
    expect(src).toMatch(/billNumberKey\(r\.bill_number\) === key/);
  });
});
