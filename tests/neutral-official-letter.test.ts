/**
 * Owner, 2026-12-21: the draft for a single official is uniform with the
 * campaign letters and neutral, unless the member's own profile says they
 * prefer the leaf, extracts or 7-OH. Then it says that, and nothing more.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LETTER_SCOPE } from "../scripts/lib/letter-scope.mjs";
import { findSynthAsKratom } from "../src/lib/kratom-conflation";
import { buildDefaultLetter, type LetterContext } from "../src/modules/compose/default-letter";
import { isKratomFocus, KRATOM_FOCUS, productPosition } from "../src/modules/compose/product-position";

const OFFICIAL = { full_name: "Pat Example", role: "state_senate", state: "OK" };
const WHO = { fullName: "Sam Sample", city: "Tulsa", state: "OK" };
const CONTEXTS: LetterContext[] = [
  { kind: "legislator" }, { kind: "local" }, { kind: "stakeholder" }, { kind: "bill", billNumber: "HB 1", billTitle: "Kratom" },
  ...(["oppose", "support", "improve", "neutral"] as const).map((stance) => ({ kind: "bill" as const, billNumber: "HB 1", stance })),
];
const FOCUS = [null, ...KRATOM_FOCUS];
const STANCE = [null, "neutral", "pro", "anti"];
const letter = (context: LetterContext, prefs = {}) => buildDefaultLetter({ official: OFFICIAL, sender: { ...WHO, ...prefs }, context });

describe("with nothing on the profile, the letter is neutral", () => {
  it.each(CONTEXTS)("%j", (context) => {
    const { subject, body } = letter(context);
    const scope = context.kind === "local" ? LETTER_SCOPE.ordinance : LETTER_SCOPE.policy;
    expect(body).toContain(scope);
    // Outside the shared paragraph it names no product and argues for none.
    const rest = `${subject}\n${body.replace(scope, "")}`;
    expect(rest).not.toMatch(/7-OH|hydroxy|leaf|extract|synthetic|\bban\b|adult access|responsible/i);
    expect(body).not.toMatch(/[A-Z]{5,}|—/);
  });
  it("the council button adds no product of its own", () => {
    const button = readFileSync("src/modules/compose/EmailCouncilButton.tsx", "utf8");
    expect(/ask=\{`([^`]+)`\}/.exec(button)![1]).not.toMatch(/leaf|7-OH|extract|synthetic/i);
  });
  it("an explicit 'neutral' or an unknown value adds nothing", () => {
    expect(productPosition({ sevenOhStance: "neutral" })).toBeNull();
    expect(productPosition({ sevenOhStance: "x", kratomFocus: "x" })).toBeNull();
    expect(productPosition()).toBeNull();
  });
});

describe("a preference on the profile shapes the letter", () => {
  it("says what they chose", () => {
    expect(productPosition({ kratomFocus: "leaf" })).toMatch(/^Plain kratom leaf matters most/);
    expect(productPosition({ kratomFocus: "extract" })).toMatch(/^Extracts made from the kratom leaf matter most/);
    expect(productPosition({ kratomFocus: "seven_oh" })).toMatch(/7-OH products to stay available/);
    expect(productPosition({ sevenOhStance: "pro" })).toMatch(/7-OH products to stay available/);
    expect(productPosition({ sevenOhStance: "anti" })).toMatch(/support restricting concentrated 7-OH.*don't reach the plain leaf\.$/);
  });
  it("their direct answer on 7-OH beats the guess from what matters most", () => {
    expect(productPosition({ kratomFocus: "seven_oh", sevenOhStance: "neutral" })).toBeNull();
    expect(productPosition({ kratomFocus: "seven_oh", sevenOhStance: "anti" })).not.toMatch(/stay available/);
  });
  it("someone who wants extracts kept never asks for limits that would catch them", () => {
    expect(productPosition({ kratomFocus: "extract", sevenOhStance: "anti" })).toMatch(/don't reach the plain leaf or extracts made from it\.$/);
  });
  it("every combination reads cleanly, calls no 7-OH product kratom, and never says what they use", () => {
    for (const kratomFocus of FOCUS) for (const sevenOhStance of STANCE) for (const context of CONTEXTS) {
      const { body } = letter(context, { kratomFocus, sevenOhStance });
      const said = productPosition({ kratomFocus, sevenOhStance });
      if (said) expect(body).toContain(`\n\n${said}\n\nMy ask: `);
      expect(findSynthAsKratom(body), body).toEqual([]);
      expect(body).not.toMatch(/\bI (?:use|take|drink)\b|consumer|undefined|null|\n{3}/);
      expect(body.split(/\s+/).length).toBeLessThan(190);
    }
  });
});

describe("the profile question reaches the letter", () => {
  it("form, saved values, database check and letter agree on the same three answers", () => {
    const form = readFileSync("src/modules/auth/components/ProfileForm.tsx", "utf8");
    const sql = readFileSync("supabase/migrations/0364_profile_kratom_focus.sql", "utf8");
    const allowed = /kratom_focus in \(([^)]*)\)/.exec(sql)![1].match(/\w+/g);
    expect(allowed).toEqual([...KRATOM_FOCUS]);
    for (const v of KRATOM_FOCUS) expect(form).toContain(`value: "${v}"`);
    expect(isKratomFocus("")).toBe(false);
  });
  it("both the plain draft and Draft with AI read it", () => {
    const actions = readFileSync("src/modules/compose/actions.ts", "utf8");
    expect(actions.match(/seven_oh_stance, kratom_focus"/g)).toHaveLength(2);
    expect(actions).toContain("POSITION: ${productPosition(sender)");
  });
  it("Draft with AI is told never to make up facts about the member", () => {
    // Without this rule it gave a member who shared nothing a warehouse job and
    // five years of use (checked against the live model, 2026-12-21).
    const actions = readFileSync("src/modules/compose/actions.ts", "utf8").replace(/\s+/g, " ");
    expect(actions).toContain("Use only the facts in the input. Never invent use or non-use of kratom");
    expect(actions).toContain("1. ${PRODUCT_RULE}"); // its words: neutral-alert-letter.test.ts
  });
});
