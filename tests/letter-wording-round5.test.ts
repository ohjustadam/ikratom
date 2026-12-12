/**
 * PJ round 5 (2026-12-06), letter wording:
 *   bug 6: Personalize wrote that kratom "covers natural leaf, mitragynine,
 *          7-OH, pseudoindoxyl, and synthetic or semi-synthetic analogues";
 *   bug 7: safe mode wrote "before the ban" into every letter.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { findSynthAsKratom, dropSynthAsKratom } from "../src/lib/kratom-conflation";
import { dropBanTiming, findUseAdmissions } from "../src/lib/use-admission";

// The sentence PJ found in his draft.
const PJ_LINE =
  "Kratom covers natural leaf, mitragynine, 7-OH (7-hydroxymitragynine), pseudoindoxyl, and synthetic or semi-synthetic analogues.";

describe("findSynthAsKratom (bug 6)", () => {
  it("catches PJ's sentence, however it is punctuated", () => {
    expect(findSynthAsKratom(PJ_LINE)).toEqual([PJ_LINE]);
    expect(findSynthAsKratom('Under the order, kratom "covers natural leaf, mitragynine, 7-OH..., pseudoindoxyl, and synthetic or semi-synthetic analogues".')).toHaveLength(1);
  });

  it("catches other lines that count concentrates or 7-OH products as kratom", () => {
    for (const s of [
      "Kratom products such as 7-OH tablets are sold in gas stations.",
      "Kratom includes concentrated 7-OH extracts.",
      "Kratom includes semi-synthetic 7-OH products.",
      "Kratom encompasses everything from leaf powder to 7-OH shots.",
    ]) expect(findSynthAsKratom(s), s).toHaveLength(1);
  });

  it("leaves contrasts, laws' scope, chemistry and members' own stories alone", () => {
    for (const s of [
      "Kratom is not synthetic 7-OH.",
      "Natural kratom, unlike synthetic analogues, is a leaf.",
      "The KCPA covers kratom and bans synthetic analogues.",
      "The kratom ban covers synthetic analogues.",
      "The order covers concentrated 7-OH, not kratom.",
      "Kratom covers the leaf but the bill bans synthetic analogues.",
      "Kratom contains mitragynine and trace 7-OH.",
      "Kratom got me off synthetic opioids, including fentanyl.",
      "Kratom gave me my life back, including getting off synthetic opioids.",
      "Kratom helps me concentrate, including at work.",
      "Kratom means a lot to me after years on synthetic pain medication.",
      "I support banning synthetic 7-OH while protecting kratom.",
    ]) expect(findSynthAsKratom(s), s).toEqual([]);
  });

  it("drops only the offending sentence, and never the campaign's own", () => {
    const letter = `Dear Sen. Doe,\nPlease keep kratom legal. ${PJ_LINE} Thank you.`;
    expect(dropSynthAsKratom(letter)).toBe("Dear Sen. Doe,\nPlease keep kratom legal. Thank you.");
    expect(dropSynthAsKratom(letter, letter)).toBe(letter);
  });
});

describe("dropBanTiming (bug 7)", () => {
  it("writes plain past tense without naming the ban", () => {
    expect(dropBanTiming("I used kratom for four years before the ban.")).toBe("I used kratom for four years.");
    expect(dropBanTiming("I used kratom for four years before the ban, and it helped.")).toBe("I used kratom for four years, and it helped.");
    expect(dropBanTiming("Before the ban, I used kratom daily.")).toBe("I used kratom daily.");
    expect(dropBanTiming("I relied on kratom until Louisiana banned it.")).toBe("I relied on kratom.");
    expect(dropBanTiming("I used kratom until kratom was banned in Louisiana.")).toBe("I used kratom.");
    expect(dropBanTiming("I used kratom before Mississippi's ban.")).toBe("I used kratom.");
  });

  it("keeps the template's own lines about the ban, and other mentions of it", () => {
    expect(dropBanTiming("Since the ban took effect, shops closed.")).toBe("Since the ban took effect, shops closed.");
    const tpl = "Life before the ban was better.";
    expect(dropBanTiming(tpl, tpl)).toBe(tpl);
  });

  it("still never reads as present use", () => {
    expect(findUseAdmissions(dropBanTiming("I used kratom for four years before the ban."))).toEqual([]);
  });
});

describe("wired where letters are written and checked", () => {
  const personalize = readFileSync("src/modules/campaigns/actions-personalize.ts", "utf8");
  const screen = readFileSync("src/modules/campaigns/screen-content.ts", "utf8");
  const blocks = readFileSync("src/modules/campaigns/letter-blocks.ts", "utf8");

  it("Personalize is told, and its output is cleaned, before the member sees it", () => {
    expect(personalize).toMatch(/NEVER write that kratom includes, covers or means/);
    expect(personalize).toMatch(/dropSynthAsKratom\(personalized, input\.campaignBody\)/);
    expect(personalize).not.toMatch(/Years used kratom before the ban/);
  });

  it("the server letter screen refuses the line with no AI, and doesn't log it as abuse", () => {
    expect(screen).toMatch(/findSynthAsKratom\(text\)/);
    expect(screen).toMatch(/category: "synthetics_as_kratom"/);
    expect(blocks).toMatch(/screen\.category !== "synthetics_as_kratom"/);
  });
});
