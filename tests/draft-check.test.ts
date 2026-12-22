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
  it("knows somebody else's use from the writer's own", () => {
    const brother = ["My brother takes kratom and I worry he will lose it if it is banned."];
    // A real draft the first version threw out by mistake.
    expect(inventsAboutMember("I am a resident of Tulsa and a family member of someone who uses kratom. My brother takes kratom and I worry he will lose access if it is banned.", brother)).toBe(false);
    expect(inventsAboutMember("I use kratom, and so does my brother.", brother)).toBe(true);
    const nurse = ["I am a nurse and I see patients who are afraid to talk about kratom with their doctors."];
    expect(inventsAboutMember("I am a nurse and I see patients who use kratom every day.", nurse)).toBe(false);
    expect(inventsAboutMember("As a nurse, I have used kratom myself.", nurse)).toBe(true);
    // "from me" once read as the shop owner's own use.
    const shop = ["A lot of my regulars buy kratom leaf from me. My regulars say kratom helps my customers too."];
    expect(inventsAboutMember("I use kratom myself.", shop)).toBe(true);
  });
  it.each([
    "Been using it since 2019.", "Kratom gave me my life back.", "I started drinking kratom tea after a back injury.", "It works for me. Kratom is how I get through a shift, and I've relied on it.",
  ])("lets a member's own use through when their story says it: %s", (story) => {
    expect(inventsAboutMember("I am a constituent who has used kratom, and I rely on it.", [story])).toBe(false);
  });
  it("still catches a made-up number of years when only use was shared", () => {
    expect(inventsAboutMember("I have used it for ten years.", ["I use kratom tea."])).toBe(true);
  });
  it("strips invisible characters and odd hyphens", () => {
    expect(tidyDraft("krat\u200Bom 7\u2011OH\u202Fnow")).toBe("kratom 7-OH now");
  });
  it("is wired in, and an empty profile never reaches the model", () => {
    const src = readFileSync("src/modules/compose/actions.ts", "utf8");
    expect(src).toContain("invents: (text) => inventsAboutMember(text, told)");
    expect(src).toMatch(/const told = \[p\?\.kratom_story, p\?\.lose_if_banned/);
    const skip = src.indexOf("if (personal.length === 0) return");
    expect(skip).toBeGreaterThan(0);
    expect(skip).toBeLessThan(src.indexOf("completeStructured<"));
  });
});
