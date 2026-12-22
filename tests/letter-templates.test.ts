import { describe, expect, it } from "vitest";
import { LETTER_SCOPE } from "../scripts/lib/letter-scope.mjs";
import {
  LETTER_TEMPLATES, PLACEHOLDER_PROMPTS, fillTemplate, missingRequired, placeholdersIn, templatesFor,
} from "@/modules/compose/letter-templates";

describe("letter templates", () => {
  it("every placeholder a template uses has a prompt (so the fill-in step can ask for it)", () => {
    for (const t of LETTER_TEMPLATES) {
      for (const p of placeholdersIn(t.subject, t.body).filter((n) => n !== "bill_suffix")) {
        expect(PLACEHOLDER_PROMPTS[p], `${t.id} uses {{${p}}} with no prompt`).toBeTruthy();
      }
    }
  });

  it("every template keeps the platform's message rules", () => {
    for (const t of LETTER_TEMPLATES) {
      // The leaf and 7-OH are different products; every letter says so and picks no side
      // (neutral-alert-letter.test.ts).
      expect(t.body, t.id).toMatch(/7-OH/);
      // "Treats them as one thing" in the shared paragraph is about ordinances.
      const own = (Object.values(LETTER_SCOPE) as string[]).reduce((s, p) => s.replace(p, ""), t.body);
      expect(own.toLowerCase(), t.id).not.toMatch(/\bcure|\btreat(s|ment)?\b|street/);
    }
  });

  it("reports only REQUIRED blanks as missing; the optional story never blocks", () => {
    const names = placeholdersIn("{{my_name}} {{my_city}} {{my_story}}");
    expect(missingRequired(names, { my_name: "Sam" })).toEqual(["my_city"]);
    expect(missingRequired(names, { my_name: "Sam", my_city: "Albany" })).toEqual([]);
  });

  it("fills values and collapses an empty optional paragraph cleanly", () => {
    const out = fillTemplate("Hi {{my_name}},\n\n{{my_story}}\n\nThanks", { my_name: "Sam", my_story: "" });
    expect(out).toBe("Hi Sam,\n\nThanks");
  });

  it("offers local templates on meeting pages and legislator templates on bill pages", () => {
    expect(templatesFor("local").map((t) => t.id)).toContain("hearing_regulate_not_ban");
    expect(templatesFor("bill").map((t) => t.id)).toContain("kcpa_support");
    expect(templatesFor("bill").map((t) => t.id)).not.toContain("hearing_regulate_not_ban");
  });
});
