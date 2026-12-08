import { describe, expect, it } from "vitest";
import { readSavedFilters } from "@/lib/session-filters";

const defaults = { scope: "all", mine: "all", query: "" };
const allowed = { scope: ["all", "federal"], mine: ["all", "todo", "done"] } as const;

describe("readSavedFilters (campaign filters survive Back, PJ round 5 bug 1)", () => {
  it("restores a saved 'Not sent yet' filter", () => {
    const raw = JSON.stringify({ scope: "federal", mine: "todo", query: "ban" });
    expect(readSavedFilters(raw, defaults, allowed)).toEqual({ scope: "federal", mine: "todo", query: "ban" });
  });

  it("a new visit (nothing saved) starts from the defaults", () => {
    expect(readSavedFilters(null, defaults, allowed)).toEqual(defaults);
  });

  it("drops values outside the allowed list and keeps the rest", () => {
    const raw = JSON.stringify({ scope: "everything", mine: "done" });
    expect(readSavedFilters(raw, defaults, allowed)).toEqual({ scope: "all", mine: "done", query: "" });
  });

  it("ignores junk storage instead of throwing", () => {
    expect(readSavedFilters("{not json", defaults, allowed)).toEqual(defaults);
    expect(readSavedFilters("[1,2]", defaults, allowed)).toEqual(defaults);
    expect(readSavedFilters(JSON.stringify({ query: 42 }), defaults, allowed)).toEqual(defaults);
  });

  it("ignores keys it does not know and over-long text", () => {
    const raw = JSON.stringify({ admin: "yes", query: "x".repeat(500) });
    expect(readSavedFilters(raw, defaults, allowed)).toEqual(defaults);
  });
});
