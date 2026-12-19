/**
 * The session shown on a bill (scripts/lib/session-label.mjs). bills.session_id
 * is the syncs' key: LegiScan's own number on many rows, so a 2024 Oklahoma bill
 * read "2055" (2026-12-19). These are the real label shapes in the table.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { sessionText } from "../scripts/lib/session-label.mjs";
import { matchSession } from "../scripts/lib/review-dates.mjs";

const row = (id: number, name: string, year_start: number, year_end = year_start, special = false) =>
  ({ legiscan_session_id: id, session_name: name, year_start, year_end, special });

const OK = [row(2055, "2024 Regular Session", 2024), row(2145, "2024 Fourth Special Session", 2024, 2024, true), row(2165, "2025 Regular Session", 2025)];
const LA = [row(2025, "2023 Regular Session", 2023), row(2180, "2025 Regular Session", 2025)];
const NJ = [row(2125, "2024-2025 Regular Session", 2024, 2025), row(2250, "2026-2027 Regular Session", 2026, 2027)];
const IL = [row(2020, "103rd General Assembly", 2023, 2024), row(1644, "101st General Assembly", 2019, 2020)];
const TX = [
  row(2160, "89th Legislature Regular Session", 2025, 2026),
  row(2221, "89th Legislature 1st Special Session", 2025, 2025, true),
  row(2223, "89th Legislature 2nd Special Session", 2025, 2025, true),
];
const UT = [row(2137, "2025 General Session", 2025), row(2228, "2025 1st Special Session", 2025, 2025, true), row(2238, "2025 2nd Special Session", 2025, 2025, true)];
const text = (bill: Record<string, unknown>, rows: unknown[] | null = null) =>
  sessionText({ scope: "state", ...bill }, rows as Array<Record<string, unknown>> | null);

describe("sessionText", () => {
  it("turns LegiScan's number into the year it stands for (OK HB 3574)", () => {
    expect(text({ state: "OK", session_id: "2055", last_action_at: "2024-02-06" }, OK)).toBe("2024 session");
  });
  it("gives a two-year session both years, whichever source named it", () => {
    expect(text({ state: "NJ", session_id: "2250", last_action_at: "2026-01-13" }, NJ)).toBe("2026-2027 session");
    expect(text({ state: "NJ", session_id: "222", last_action_at: "2026-01-13" }, NJ)).toBe("2026-2027 session");
    expect(text({ state: "IL", session_id: "101st", last_action_at: "2019-02-15" }, IL)).toBe("2019-2020 session");
  });
  it("reads a label that is both a year and someone else's number by the last action", () => {
    // LegiScan's 2025 is Louisiana's 2023 session; both kinds of row exist.
    expect(text({ state: "LA", session_id: "2025", last_action_at: "2025-06-04" }, LA)).toBe("2025 session");
    expect(text({ state: "LA", session_id: "2025", last_action_at: "2023-05-11" }, LA)).toBe("2023 session");
  });
  it("names a special session only when the label does", () => {
    expect(text({ state: "TX", session_id: "891", last_action_at: "2025-08-07" }, TX)).toBe("2025 special session");
    expect(text({ state: "UT", session_id: "2025S1", last_action_at: "2025-10-14" }, UT)).toBe("2025 special session");
    expect(text({ state: "OK", session_id: "2145", last_action_at: "2024-05-01" }, OK)).toBe("2024 special session");
    expect(text({ state: "ZZ", session_id: "2024", last_action_at: "2024-05-01" }, [OK[1]])).toBe("2024 session");
  });
  it("spells out a Congress", () => {
    expect(text({ state: "US", scope: "federal", session_id: "119", last_action_at: "2026-03-19" })).toBe("119th Congress, 2025-2026");
    expect(text({ state: "US", scope: "federal", session_id: "112" })).toBe("112th Congress, 2011-2012");
  });
  it("never shows a bare number it can't place", () => {
    expect(text({ state: "OK", session_id: "2055", last_action_at: "2024-02-06" })).toBe("2024 session");
    expect(text({ state: "OK", session_id: "2055" })).toBeNull();
    expect(text({ state: "OK", session_id: null })).toBeNull();
  });
  it("uses the years written in a label when there is no session row", () => {
    expect(text({ state: "PA", session_id: "2017_18", last_action_at: "2018-03-01" })).toBe("2017-2018 session");
    expect(text({ state: "AL", session_id: "al-2016", last_action_at: "2016-05-10" })).toBe("2016 session");
  });
  it("gives a city or county rule no session", () => {
    expect(text({ state: "MA", scope: "municipal", session_id: "2026", last_action_at: "2026-10-10" })).toBeNull();
    expect(text({ state: "TX", scope: "county", session_id: "editorial-seed", last_action_at: "2020-01-01" })).toBeNull();
  });
});

describe("matchSession with a special-session label", () => {
  it("picks the numbered special session, not the regular one", () => {
    expect(matchSession({ session_id: "892", last_action_at: "2025-08-18" }, TX)?.legiscan_session_id).toBe(2223);
    expect(matchSession({ session_id: "89R", last_action_at: "2025-04-01" }, TX)?.legiscan_session_id).toBe(2160);
  });
});

describe("the bill pages", () => {
  const pages = ["src/app/bills/BillsBrowser.tsx", "src/app/bills/[id]/sections/BillHeader.tsx", "src/app/bills/[id]/dossier/page.tsx"];
  it.each(pages)("%s never prints the raw session_id", (file) => {
    expect(readFileSync(file, "utf8")).not.toMatch(/\{\s*(?:b|bill)\.session_id\b/);
  });
});
