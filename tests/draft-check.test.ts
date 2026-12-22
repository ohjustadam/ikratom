import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { inventsAboutMember, tidyDraft } from "../src/modules/compose/draft-check";

const SHOP = ["I run a small shop in Tulsa and my regulars buy extract shots."];

describe("an AI draft can't make things up about the member", () => {
  // Every line here came from the live model on 2026-12-21, for made-up members who said no such thing.
  it.each([
    "I am a resident of Tulsa and a constituent who uses kratom leaf for many years.",
    "a constituent of yours who has used plain kratom leaf for several years",
    "I first tried it after a long shift at the warehouse",
    "I am a resident of Tulsa and a long\u2011time consumer of kratom leaf.",
    "I am a resident of Tulsa and a consumer of kratom leaf.",
    "The leaf has been a reliable part of my daily routine",
    "While I have not personally used kratom, I understand",
  ])("%s", (line) => {
    expect(inventsAboutMember(line, SHOP)).toBe(true);
    expect(inventsAboutMember(line, [])).toBe(true);
  });
  it("keeps a draft that sticks to what they told us", () => {
    const honest = "I am a resident of Tulsa and run a small shop where many of my regulars purchase kratom extract shots. I respectfully ask that these products remain legal. Could you share your position?";
    expect(inventsAboutMember(honest, SHOP)).toBe(false);
    const theirs = ["6 years using kratom", "I started taking kratom after my surgery."];
    expect(inventsAboutMember("I have used kratom for six years.", theirs)).toBe(false);
  });
  it("still catches a made-up number of years when only use was shared", () => {
    expect(inventsAboutMember("I have used it for ten years.", ["I use kratom tea."])).toBe(true);
  });
  it("strips invisible characters and odd hyphens", () => {
    expect(tidyDraft("krat\u200Bom 7\u2011OH\u202Fnow")).toBe("kratom 7-OH now");
  });
  it("is wired in, and an empty profile never reaches the model", () => {
    const src = readFileSync("src/modules/compose/actions.ts", "utf8");
    expect(src).toContain("inventsAboutMember(`${subject}\\n${body}`, told)");
    expect(src).toMatch(/const told = \[p\?\.kratom_story, p\?\.lose_if_banned/);
    const skip = src.indexOf("if (personal.length === 0) return");
    expect(skip).toBeGreaterThan(0);
    expect(skip).toBeLessThan(src.indexOf("completeStructured<"));
  });
});
