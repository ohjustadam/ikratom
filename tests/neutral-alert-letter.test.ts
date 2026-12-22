/**
 * Owner, 2026-12-22: the plain letter on an alert page is neutral like the
 * letter to one official, and so are the ready-made letters and the words we
 * suggest saying. Leaf, extracts and 7-OH get a side only from the member's
 * own profile.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LETTER_SCOPE } from "../scripts/lib/letter-scope.mjs";
import { findSynthAsKratom } from "../src/lib/kratom-conflation";
import { buildActionPlan } from "../src/lib/legislator-action-plan";
import { alertTopic, buildAlertLetter } from "../src/modules/alerts/alert-letter";
import { STARTER_TEMPLATE } from "../src/modules/coalitions/resources";
import { inventsInLetter } from "../src/modules/compose/letter-facts";
import { fillTemplate, LETTER_TEMPLATES } from "../src/modules/compose/letter-templates";
import { KRATOM_FOCUS, PRODUCT_RULE, productPosition } from "../src/modules/compose/product-position";

const WHO = { full_name: "Sam Sample", city: "Tulsa", state: "OK" };
const TITLE = "Idaho lawmakers to propose new rules";
const KINDS = ["bill_event", "bop_hearing", "ag_action", "fda_action", "dea_action", "court_ruling", "news_break", "intel_tip", "city_ordinance", "rule_filed", "something_new", null];
const TONES = ["formal", "personal", "urgent"] as const;
const PREFS = [null, ...KRATOM_FOCUS].flatMap((kratomFocus) => [null, "neutral", "pro", "anti"].map((sevenOhStance) => ({ kratomFocus, sevenOhStance })));

// Words that pick a side. The shared paragraph and the member's own position are taken out first.
const SIDE = /natural[- ]leaf|the leaf|plain leaf|extract|synthetic|7-OH|dangerous|responsible adults|exempt|carve-?out|oppos|\bban\b/i;
const without = (text: string, ...parts: (string | null)[]) => parts.reduce<string>((t, p) => (p ? t.replace(p, "") : t), text);

describe("the plain alert letter", () => {
  it.each(KINDS)("takes no side with nothing on the profile (%s)", (kind) => {
    for (const tone of TONES) {
      const { subject, body } = buildAlertLetter({ title: TITLE, kind }, WHO, tone);
      const scope = (Object.values(LETTER_SCOPE) as string[]).find((s) => body.includes(s));
      expect(scope, `${kind} has no which-products paragraph`).toBeTruthy();
      expect(`${subject}\n${without(body, scope!)}`).not.toMatch(SIDE);
      expect(body).toContain(`"${TITLE}". I live in Tulsa, OK.`);
      expect(inventsInLetter(`${subject}\n${body}`, { told: [], source: TITLE })).toBe(false);
    }
  });
  it("is worded for who decides", () => {
    const body = (kind: string) => buildAlertLetter({ title: TITLE, kind }, WHO, "personal").body;
    expect(body("dea_action")).toContain(LETTER_SCOPE.enforcement);
    expect(body("bop_hearing")).toContain(LETTER_SCOPE.rule);
    expect(body("city_ordinance")).toContain(LETTER_SCOPE.ordinance);
    expect(body("bill_event")).toContain(LETTER_SCOPE.policy);
  });
  it("says what the member's profile says, once, and reads cleanly either way", () => {
    for (const kind of KINDS) for (const prefs of PREFS) {
      const { body } = buildAlertLetter({ title: TITLE, kind }, { ...WHO, ...prefs }, "personal");
      const said = productPosition(prefs);
      if (said) expect(body.split(`\n\n${said}\n\nMy ask: `)).toHaveLength(2);
      else expect(body).not.toMatch(/matters? most to me|I'd like|I support/);
      expect(findSynthAsKratom(body), body).toEqual([]);
      expect(body).not.toMatch(/undefined|null|\n{3}|—/);
    }
  });
  it("reads cleanly with no name or place", () => {
    const { body } = buildAlertLetter({ title: TITLE }, {}, "personal");
    expect(body).toContain(`"${TITLE}".\n\n`);
    expect(body).toMatch(/\n\nA concerned advocate$/);
  });
  it("drops our own siren from the title, and nothing else", () => {
    expect(alertTopic("🚨 NV · NV State Board of Pharmacy: December 2026 Agenda")).toBe("NV State Board of Pharmacy: December 2026 Agenda");
    for (const t of ["7-OH kratom products are now Schedule I drugs", "N.J. legislators push a ban", "LDH adds substances"]) expect(alertTopic(t)).toBe(t);
  });
});

describe("the AI drafts share one rule about products", () => {
  it.each(["src/modules/alerts/rebuttal-actions.ts", "src/modules/compose/actions.ts"])("%s", (file) => {
    const code = readFileSync(file, "utf8");
    expect(code).toContain("  1. ${PRODUCT_RULE}");
    expect(code).toContain("POSITION: ${");
    expect(code).toContain("seven_oh_stance, kratom_focus\"");
    expect(code).not.toMatch(/carve-out|natural[- ]leaf/i);
  });
  it("and the rule is to stay neutral unless the member has a side", () => {
    expect(PRODUCT_RULE.replace(/\s+/g, " ")).toContain("Otherwise stay neutral: don't say or hint that leaf, extracts or 7-OH should be allowed");
  });
});

describe("ready-made letters", () => {
  const VALUES = { my_name: "Sam Sample", my_city: "Tulsa", my_state: "OK", body_name: "City Council", meeting_date: "January 6", official_greeting: "Members of the City Council", bill_suffix: "" };
  it.each(LETTER_TEMPLATES.map((t) => [t.id, t] as const))("%s takes no side on products", (_id, t) => {
    const plain = fillTemplate(t.body, VALUES);
    expect(plain).not.toMatch(/natural[- ]leaf|synthetic|legal for adults|dangerous|limits on|act(?:ing)? (?:against|on) concentrated/i);
    expect(plain).not.toMatch(/\{\{|\n{3}/);
    expect(findSynthAsKratom(plain)).toEqual([]);
  });
  it("carry the member's own position when they have one", () => {
    const my_position = productPosition({ kratomFocus: "leaf" })!;
    const asking = LETTER_TEMPLATES.filter((t) => t.id !== "thank_you");
    for (const t of asking) expect(fillTemplate(t.body, { ...VALUES, my_position }), t.id).toContain(`\n\n${my_position}\n\n`);
    // The composer has to hand it over, or it never reaches the letter.
    expect(readFileSync("src/modules/compose/GroupComposeModal.tsx", "utf8")).toContain("my_position: sender.position");
    expect(readFileSync("src/modules/compose/actions.ts", "utf8")).toContain("position: productPosition(sender) }");
  });
  it("a group's starter text leaves the side to the group", () => {
    expect(without(STARTER_TEMPLATE.body, LETTER_SCOPE.policy)).not.toMatch(SIDE);
  });
});

describe("what we suggest saying to an official", () => {
  it.each(["champion", "sympathetic", "neutral", "hostile", "unknown"] as const)("%s", (stance) => {
    const said = buildActionPlan(stance, {} as Parameters<typeof buildActionPlan>[1]).talking_points.join("\n");
    expect(said).not.toMatch(/real concern|exempt|natural[- ]leaf|synthetic/i);
  });
});
