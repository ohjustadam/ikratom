import { describe, expect, it } from "vitest";
import {
  INVARIANTS, alertsOnWrongStateBill, billStatusContradictions, campaignsPastEnd, districtEmailMismatches, districtInboxNumber,
  leafDerivedBannedAgainstAdmin, risenCounts, votesBeforeTerm, votesOutsideSession,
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
      "alert_bill_wrong_state", "bill_dead_but_enacted", "bill_enacted_but_failed", "bill_twin_pairs", "campaign_past_end", "leaf_derived_banned_vs_admin",
      "legislator_email_wrong_district", "vote_before_term", "vote_outside_session",
    ]);
  });
});

describe("data invariants: roll calls from another year's bill", () => {
  const byState = new Map([
    ["MS", [{ legiscan_session_id: 2184, session_name: "2025 Regular Session", year_start: 2025, year_end: 2025, special: false }]],
    ["OK", [{ legiscan_session_id: 2219, session_name: "2026 Regular Session", year_start: 2026, year_end: 2026, special: false }]],
  ]);
  const bills = [
    { id: "ms", state: "MS", session_id: "2025", last_action_at: "2025-02-13" },
    { id: "ok", state: "OK", session_id: "2219", last_action_at: "2025-05-22" },
    { id: "none", state: "ZZ", session_id: null },
  ];
  it("flags MS HB 1121's 2024 votes on its 2025 row, and nothing it can't place", () => {
    const flagged = votesOutsideSession([
      { bill_id: "ms", vote_date: "2024-03-01" },
      { bill_id: "ms", vote_date: "2025-02-01" },
      { bill_id: "ms", vote_date: null },
      { bill_id: "none", vote_date: "2001-01-01" },
    ], bills, byState);
    expect(flagged.map((v) => v.vote_date)).toEqual(["2024-03-01"]);
  });
  it("allows Oklahoma's carried-over votes (SB 891), but not two years back", () => {
    expect(votesOutsideSession([{ bill_id: "ok", vote_date: "2025-03-01" }], bills, byState)).toHaveLength(0);
    expect(votesOutsideSession([{ bill_id: "ok", vote_date: "2024-03-01" }], bills, byState)).toHaveLength(1);
  });
});

describe("data invariants: a seat inbox that names another district", () => {
  it("flags VA Sen. Rouse's old District 7 inbox on his District 22 seat (PJ's letter bounced)", () => {
    const flagged = districtEmailMismatches([
      { email: "district07@senate.virginia.gov", district: "22" },
      { email: "senatorrouse@senate.virginia.gov", district: "22" },
      { email: "rep42@ohiohouse.gov", district: "42" },
      { email: "hse81@legis.la.gov", district: "81" },
      { email: "h76@iga.in.gov", district: "76" },
      { email: "sd12@ohiosenate.gov", district: "At-Large" },
    ]);
    expect(flagged.map((r) => r.email)).toEqual(["district07@senate.virginia.gov"]);
  });

  it("reads only official seat inboxes, never a person's own address", () => {
    expect(districtInboxNumber("district07@senate.virginia.gov")).toBe(7);
    expect(districtInboxNumber("sd12@ohiosenate.gov")).toBe(12);
    expect(districtInboxNumber("jas2nm@gmail.com")).toBeNull();
    expect(districtInboxNumber("rep42@gmail.com")).toBeNull();
    expect(districtInboxNumber("kmorris1@leg.state.vt.us")).toBeNull();
  });

  it("has a description for every counter the runner reports", () => {
    expect(INVARIANTS.legislator_email_wrong_district).toBeTruthy();
    expect(INVARIANTS.bill_twin_pairs).toBeTruthy();
  });
});
