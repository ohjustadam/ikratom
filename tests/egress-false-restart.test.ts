/**
 * egress-false-restart.test.ts — a rounding dip is not a database restart.
 *
 * Between 2026-11-30 and 2026-12-18 the watchdog read 200%+ seven times and
 * paged the owner "about to be RESTRICTED" five times while real use was
 * 8-50%. Each time the daily and hourly jobs read the meter less than a minute
 * apart: the stored reading is whole MB, rounded up, and the exact counter a
 * minute later sat a fraction of a MB below it, so the old `v >= prev ? v -
 * prev : v` counted the instance's whole lifetime counter as this month.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { counterDelta, pagedThresholds } from "../scripts/lib/egress-budget.mjs";

describe("counterDelta", () => {
  it("counts normal growth", () => {
    expect(counterDelta(72_652, 72_678)).toBe(26);
  });

  it("treats a sub-MB dip against a rounded reading as zero (the 12-18 page)", () => {
    // stored 72713 MB (rounded up), exact counter 54 s later 72712.9 MB
    expect(counterDelta(72_713e6, 72_712.9e6)).toBe(0);
  });

  it("still counts a real restart, which takes the counter near zero", () => {
    expect(counterDelta(72_713, 40)).toBe(40);
  });

  it("ignores a missing previous reading", () => {
    expect(counterDelta(0, 500)).toBe(0);
    expect(counterDelta(null, 500)).toBe(0);
  });

  it("the 12-18 sequence sums to the day's traffic, not the lifetime counter", () => {
    const readings = [72_652e6, 72_678e6, 72_713e6, 72_712.9e6];
    let sum = 0;
    for (let i = 1; i < readings.length; i++) sum += counterDelta(readings[i - 1], readings[i]);
    expect(sum).toBe(61e6);
  });
});

describe("pagedThresholds", () => {
  const rows = [
    { notes: "MTD ~2.51GB/5GB (50.1%) · db 0.405/0.5GB (81%) pg 389.8MB paged@50% · top 24h: x" },
    { notes: "MTD ~11.55GB/5GB (231.1%) · db 0.388/0.5GB (78%) pg 373.1MB paged@90% · top 24h: x" },
    { notes: "MTD ~11.66GB/5GB (233.1%) · db 0.392/0.5GB (78%) paged@75% · top 24h: x" },
    { notes: "MTD ~0.40GB/5GB (8.0%) · db 0.395/0.5GB (79%) dbpaged@75%" },
  ];

  it("a page from a row that read more than now does not use up its threshold", () => {
    const used = pagedThresholds(rows, 0.52);
    expect(used.has("50")).toBe(true);
    expect(used.has("75")).toBe(false);
    expect(used.has("90")).toBe(false);
  });

  it("the database page marker is not an egress page", () => {
    expect(pagedThresholds([rows[3]], 0.08).size).toBe(0);
  });

  it("honours every real page once use really is that high", () => {
    const used = pagedThresholds(rows, 2.4);
    expect([...used].sort()).toEqual(["50", "75", "90"]);
  });
});

describe("check-egress-usage wiring", () => {
  const src = fs.readFileSync("scripts/check-egress-usage.mjs", "utf8");
  it("uses the shared helpers, not a private reset rule", () => {
    expect(src).toMatch(/counterDelta\(prev, v\)/);
    expect(src).toMatch(/pagedThresholds\(prior, pct\)/);
    expect(src).not.toMatch(/v >= prev \? v - prev : v/);
  });
});
