/**
 * The one US state table (scripts/lib/us-states.mjs). Until 2026-12-12 it had
 * 21 name-table copies and 29 code-list copies that disagreed on DC.
 */
import { describe, it, expect } from "vitest";
import { STATE_CODE_BY_NAME, STATE_LABELS, STATE_NAMES, US_STATE_CODES, mentionedStates } from "../scripts/lib/us-states.mjs";
import { STATE_NAMES as SITE_NAMES, STATE_OFFICIAL_NAMES, US_STATE_CODES as SITE_CODES } from "@/lib/state-names";
import { US_STATE_CODES as PROFILE_CODES, parseStateAnswer } from "@/lib/us-states";
import { hasStateEvidence } from "../scripts/lib/officials-extract.mjs";

describe("one US state table", () => {
  it("has the 50 states and DC, once each", () => {
    expect(US_STATE_CODES).toHaveLength(51);
    expect(new Set(US_STATE_CODES).size).toBe(51);
    expect(US_STATE_CODES).toContain("DC");
    for (const c of US_STATE_CODES) expect(c).toMatch(/^[A-Z]{2}$/);
  });

  it("names DC officially in scripts and as D.C. on the site", () => {
    expect(STATE_NAMES.DC).toBe("District of Columbia");
    expect(STATE_OFFICIAL_NAMES.DC).toBe("District of Columbia");
    expect(STATE_LABELS.DC).toBe("D.C.");
    expect(SITE_NAMES.DC).toBe("D.C.");
    expect(SITE_NAMES.WV).toBe("West Virginia");
  });

  it("maps every official name back to its code", () => {
    for (const c of US_STATE_CODES) expect(STATE_CODE_BY_NAME[STATE_NAMES[c]]).toBe(c);
    expect(STATE_CODE_BY_NAME["District of Columbia"]).toBe("DC");
  });

  it("the site, the profile form and the scripts read the same list", () => {
    expect(SITE_CODES).toBe(US_STATE_CODES);
    expect(PROFILE_CODES).toBe(US_STATE_CODES);
    expect(parseStateAnswer("dc")).toEqual({ state: "DC" });
  });

  it("can't be changed by a caller", () => {
    expect(Object.isFrozen(STATE_NAMES)).toBe(true);
    expect(Object.isFrozen(US_STATE_CODES)).toBe(true);
  });
});

describe("state matching on the shared table", () => {
  it("reads West Virginia as WV only, and Kansas City as no state", () => {
    expect([...mentionedStates("West Virginia lawmakers")]).toEqual(["WV"]);
    expect([...mentionedStates("West Virginia and Virginia")].sort()).toEqual(["VA", "WV"]);
    expect([...mentionedStates("in Kansas, Arkansas")].sort()).toEqual(["AR", "KS"]);
    expect([...mentionedStates("Kansas City council")]).toEqual([]);
  });

  it("Bruce, MS: a page that never names a state is not evidence for Mississippi", () => {
    // cityofbruce.net is Bruce, SOUTH DAKOTA (2026-10-21, seven wrong officials).
    expect(hasStateEvidence({ geo: { corroborated: true, confidence: "low", locality: "MS" }, url: "https://cityofbruce.net/council", state: "MS", cityName: "Bruce" })).toBe(false);
    expect(hasStateEvidence({ geo: null, url: "https://ci.bruce.ms.us/officials", state: "MS", cityName: "Bruce" })).toBe(true);
    expect(hasStateEvidence({ geo: { corroborated: true, confidence: "high", locality: "SD" }, url: "https://cityofbruce.net/", state: "SD", cityName: "Bruce" })).toBe(true);
  });
});
