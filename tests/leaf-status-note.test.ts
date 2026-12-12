import { describe, expect, it } from "vitest";
import { effectiveLeafStatus, leafStatusNote } from "@/lib/leaf-status-note";

describe("leafStatusNote", () => {
  it("closes the leaf route where leaf is banned and points to medical help", () => {
    const n = leafStatusNote("Louisiana", "banned");
    expect(n.tone).toBe("stop");
    expect(n.leafRouteOpen).toBe(false);
    expect(n.headline).toBe("Kratom leaf is banned in Louisiana.");
    expect(n.body).toContain("Skip Route 1");
    expect(n.body).toContain("1-800-662-4357");
  });

  it.each([
    ["restricted", "caution"],
    ["incoming", "caution"],
    ["kcpa", "ok"],
    ["protected", "ok"],
    ["legal", "ok"],
  ] as const)("keeps the leaf route open for %s (%s)", (status, tone) => {
    const n = leafStatusNote("Texas", status);
    expect(n.tone).toBe(tone);
    expect(n.leafRouteOpen).toBe(true);
    expect(n.headline).toContain("Texas");
  });

  it("never calls leaf legal when the status is unknown", () => {
    for (const s of [null, undefined, "", "something-new"]) {
      const n = leafStatusNote("Guam", s);
      expect(n.tone).toBe("caution");
      expect(n.headline).not.toMatch(/legal/i);
    }
  });

  it("never tells a reader in a banned state to buy leaf", () => {
    expect(leafStatusNote("Kansas", "banned").body).not.toMatch(/before you buy/i);
  });
});

describe("effectiveLeafStatus", () => {
  it("prefers the admin's confirmed value over the derived one", () => {
    expect(effectiveLeafStatus({ admin_leaf_status: "banned", derived_leaf_status: "legal" })).toBe("banned");
    expect(effectiveLeafStatus({ admin_leaf_status: null, derived_leaf_status: "restricted" })).toBe("restricted");
    expect(effectiveLeafStatus({ admin_leaf_status: null, derived_leaf_status: null })).toBeNull();
  });
});
