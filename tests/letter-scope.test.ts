/**
 * PJ, 2026-12-19: the "family of products" paragraph was in nearly every letter
 * draft. The letters live in two places (the database templates and the script
 * that backs them up), so this holds both to the same plain words.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { LETTER_SCOPE } from "../scripts/lib/letter-scope.mjs";
import { findSynthAsKratom } from "../src/lib/kratom-conflation";

const script = readFileSync("scripts/auto-campaign-from-alert.mjs", "utf8");
const migration = readFileSync("supabase/migrations/0362_letters_plain_scope_paragraph.sql", "utf8").replace(/\r\n/g, "\n");
// Every swap in the migration: [old text, new text].
const quoted = [...migration.matchAll(/\$t\$([\s\S]*?)\$t\$/g)].map((m) => m[1]);
const swaps = quoted.flatMap((t, i) => (i % 2 ? [] : [[t, quoted[i + 1]] as const]));

describe("the which-products paragraph", () => {
  it("is short, plain, and different for each kind of letter", () => {
    const all = Object.values(LETTER_SCOPE) as string[];
    expect(all).toHaveLength(4);
    expect(new Set(all).size).toBe(all.length);
    for (const p of all) {
      expect(p.split(/\s+/).length, p).toBeLessThanOrEqual(50);
      expect(p).not.toMatch(/pseudoindoxyl|analog|semi-synthetic|pharmacolog|alkaloid|—/i);
    }
  });
  it("never counts 7-OH products as kratom, by our own letter check", () => {
    for (const p of Object.values(LETTER_SCOPE) as string[]) expect(findSynthAsKratom(p), p).toEqual([]);
  });
  it("takes no side on whether anything should be legal (owner, 2026-05-14)", () => {
    for (const p of Object.values(LETTER_SCOPE) as string[]) {
      expect(p).not.toMatch(/\b(?:ban|banned|legal|illegal|oppose|support|dangerous|safe|should|protect)\b/i);
    }
  });
});

describe("both homes of the letters carry it", () => {
  it("the script uses the shared words and holds no copy of the old list", () => {
    for (const k of Object.keys(LETTER_SCOPE)) expect(script).toContain(`\${LETTER_SCOPE.${k}}`);
    expect(script).not.toMatch(/pseudoindoxyl|family of products/);
  });
  it("the migration swaps all seven templates to the same words", () => {
    expect(swaps).toHaveLength(7);
    const words = Object.values(LETTER_SCOPE) as string[];
    for (const [old, next] of swaps) {
      expect(old).toMatch(/pseudoindoxyl/);
      expect(words.some((p) => next.includes(p)), next).toBe(true);
      expect(next).not.toMatch(/pseudoindoxyl|—/);
      expect(findSynthAsKratom(next)).toEqual([]);
    }
  });
});
