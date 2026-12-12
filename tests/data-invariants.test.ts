import { describe, expect, it } from "vitest";
import {
  INVARIANTS, alertsOnWrongStateBill, billStatusContradictions, campaignsPastEnd, leafDerivedBannedAgainstAdmin, risenCounts, votesBeforeTerm,
} from "../scripts/lib/data-invariants.mjs";

describe("data invariants: bill status vs last action", () => {
  it("counts LA SB 154 (read Dead, took effect) and TN SB 0370 (read enacted, failed in committee)", () => {
    const { deadButEnacted, enactedButFailed } = billStatusContradictions([
      { status: "dead", last_action: "Effective date 8/1/2025." },
      { status: "enacted", last_action: "Failed in Senate Judiciary Committee" },
      { status: "enacted", last_action: "Signed by Governor" },
      { status: "dead", last_action: "Failed to pass" },
      { status: "introduced", last_action: "Signed by Governor" },
    ]);
    expect(deadButEnacted).toHaveLength(1);
    expect(enactedButFailed).toHaveLength(1);
  });
});

describe("data invariants: votes before the official's term", () => {
  const base = { vote_date: "2022-05-25", term_start_date: "2023-01-01" };
  it("counts a vote 30+ days before the term when LegiScan does not say it is the same person", () => {
    expect(votesBeforeTerm([{ ...base }])).toHaveLength(1);
    expect(votesBeforeTerm([{ ...base, vote_people_id: 1, legislator_people_id: 2 }])).toHaveLength(1);
  });
  it("lets a long-serving member's old votes stand when the LegiScan person matches", () => {
    expect(votesBeforeTerm([{ ...base, vote_people_id: 7, legislator_people_id: 7 }])).toHaveLength(0);
  });
  it("allows a 30-day grace and skips missing dates", () => {
    expect(votesBeforeTerm([{ vote_date: "2023-01-01", term_start_date: "2023-01-20" }])).toHaveLength(0);
    expect(votesBeforeTerm([{ vote_date: null, term_start_date: "2023-01-20" }])).toHaveLength(0);
  });
});

describe("data invariants: campaigns past their end", () => {
  const now = Date.parse("2026-12-12T00:00:00Z");
  it("counts an active, non-standing campaign whose end has passed", () => {
    expect(campaignsPastEnd([
      { active: true, ends_at: "2026-08-17T00:00:00Z" },
      { active: true, is_standing: true, ends_at: "2026-08-17T00:00:00Z" },
      { active: false, ends_at: "2026-08-17T00:00:00Z" },
      { active: true, ends_at: "2027-01-01T00:00:00Z" },
      { active: true, ends_at: null },
    ], now)).toHaveLength(1);
  });
});

describe("data invariants: alerts on another state's bill", () => {
  it("counts a state alert on a different state's bill, never federal or national ones", () => {
    expect(alertsOnWrongStateBill([
      { locality: "MS", bill_state: "SD" },
      { locality: "ms", bill_state: "MS" },
      { locality: "FED", bill_state: "OK" },
      { locality: "OK", bill_state: "US" },
      { locality: null, bill_state: "OK" },
    ])).toHaveLength(1);
  });
});

describe("data invariants: derived leaf status against the admin's", () => {
  it("counts IA/UT-style rows (admin legal or KCPA, derived banned), not IL's restricted or agreeing rows", () => {
    expect(leafDerivedBannedAgainstAdmin([
      { state: "IA", admin_leaf_status: "legal", derived_leaf_status: "banned" },
      { state: "UT", admin_leaf_status: "kcpa", derived_leaf_status: "banned" },
      { state: "IL", admin_leaf_status: "restricted", derived_leaf_status: "banned" },
      { state: "AL", admin_leaf_status: "banned", derived_leaf_status: "banned" },
      { state: "TX", admin_leaf_status: "kcpa", derived_leaf_status: "restricted" },
      { state: "OK", admin_leaf_status: "kcpa", derived_leaf_status: null },
    ]).map((r) => r.state)).toEqual(["IA", "UT"]);
  });
});

describe("data invariants: paging only on a rise", () => {
  it("names the counters that went up, and none on the first run", () => {
    expect(risenCounts({ a: 1, b: 2 }, { a: 1, b: 3, c: 1 })).toEqual(["b", "c"]);
    expect(risenCounts({ a: 2 }, { a: 1 })).toEqual([]);
    expect(risenCounts(null, { a: 5 })).toEqual([]);
  });
  it("describes every counter it pages about", () => {
    expect(Object.keys(INVARIANTS).sort()).toEqual([
      "alert_bill_wrong_state", "bill_dead_but_enacted", "bill_enacted_but_failed", "campaign_past_end", "leaf_derived_banned_vs_admin", "vote_before_term",
    ]);
  });
});
