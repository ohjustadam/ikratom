/**
 * One bill stored as two rows. LegiScan files NJ "CJ's Law" S 2271 under its
 * session id "2250", the OpenStates sweep under the 222nd Legislature, "222".
 * The LegiScan row moved on 2026-12-10 while the other still read "in
 * committee" (PJ round 6). These cases are the real rows.
 */
import { describe, it, expect } from "vitest";
import {
  findTwinGroups,
  planTwinMerge,
  existingTwin,
  progressPatch,
  sessionsByState,
} from "../scripts/lib/bill-twins.mjs";

const NJ = [
  { state: "NJ", legiscan_session_id: 2250, session_name: "2026-2027 Regular Session", year_start: 2026, year_end: 2027, special: false },
  { state: "NJ", legiscan_session_id: 2125, session_name: "2024-2025 Regular Session", year_start: 2024, year_end: 2025, special: false },
];
const title = "\"CJ's Law\"; Criminalizes manufacture and distribution of substances containing kratom";
const lsRow = {
  id: "b6fab9a4", state: "NJ", bill_number: "S 2271", session_id: "2250", scope: "state", status: "introduced",
  legiscan_bill_id: 2077364, last_action_at: "2026-12-10", title,
};
const osRow = {
  id: "19fcb156", state: "NJ", bill_number: "S2271", session_id: "222", scope: "state", status: "committee",
  legiscan_bill_id: null, last_action_at: "2026-10-15", title,
};

describe("findTwinGroups", () => {
  it("pairs a LegiScan id label with an OpenStates assembly label for the same bill", () => {
    const groups = findTwinGroups([lsRow, osRow], sessionsByState(NJ));
    expect(groups).toHaveLength(1);
    expect(groups[0].key).toBe("NJ::S2271::2250");
  });

  it("keeps a reused number from another session apart", () => {
    const old = { ...osRow, id: "old", session_id: "2125", last_action_at: "2024-03-01" };
    expect(findTwinGroups([lsRow, old], sessionsByState(NJ))).toHaveLength(0);
  });

  it("skips local rows", () => {
    expect(findTwinGroups([{ ...lsRow, scope: "municipal" }, { ...osRow, scope: "municipal" }], sessionsByState(NJ))).toHaveLength(0);
  });
});

describe("planTwinMerge", () => {
  it("keeps the LegiScan row and folds in the OpenStates one", () => {
    const p = planTwinMerge({ rows: [osRow, lsRow] });
    expect(p.keep?.id).toBe("b6fab9a4");
    expect(p.drop?.id).toBe("19fcb156");
  });

  it("holds a pair whose titles differ (a special session restarts numbers)", () => {
    expect(planTwinMerge({ rows: [lsRow, { ...osRow, title: "Relates to the sale of kratom" }] }).hold).toBe("titles differ");
  });

  it("holds a pair where both rows carry a LegiScan id", () => {
    expect(planTwinMerge({ rows: [lsRow, { ...osRow, legiscan_bill_id: 1 }] }).hold).toMatch(/both rows/);
  });

  it("holds a pair that disagrees about a final outcome", () => {
    expect(planTwinMerge({ rows: [{ ...lsRow, status: "dead" }, osRow] }).hold).toMatch(/final status/);
  });
});

describe("existingTwin (the sweep stops making twins)", () => {
  it("routes the OpenStates reading to the bill's LegiScan row", () => {
    expect(existingTwin({ ...osRow, id: undefined }, [lsRow], NJ)?.id).toBe("b6fab9a4");
  });

  it("leaves an exact label match to the upsert", () => {
    expect(existingTwin({ ...osRow, id: undefined }, [lsRow, osRow], NJ)).toBeNull();
  });

  it("does not route a bill from another session", () => {
    const old = { ...osRow, id: undefined, session_id: "2024-2025", last_action_at: "2024-03-01" };
    expect(existingTwin(old, [lsRow], NJ)).toBeNull();
  });
});

describe("progressPatch", () => {
  it("lends newer progress only", () => {
    expect(progressPatch(lsRow, osRow)).toBeNull();
    const newer = { ...osRow, last_action: "Passed Senate", last_action_at: "2026-12-15", status: "passed_chamber", last_synced_at: "x" };
    expect(progressPatch(lsRow, newer)).toEqual({ last_action: "Passed Senate", last_action_at: "2026-12-15", last_synced_at: "x", status: "passed_chamber" });
  });

  it("never replaces a final outcome with a non-final one", () => {
    const enacted = { ...lsRow, status: "enacted", last_action_at: "2026-06-01" };
    const p = progressPatch(enacted, { ...osRow, last_action_at: "2026-07-01", status: "committee" });
    expect(p?.status).toBeUndefined();
    expect(p?.last_action_at).toBe("2026-07-01");
  });
});
