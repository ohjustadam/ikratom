/**
 * PJ, 2026-12-19: "email tone preset, can't figure out what this does or where
 * it applies". Saved wording now goes into a letter from a button above it.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { addToLetter, fillForGroup, fillForOfficial, leftoverFields, wordingText } from "@/modules/email-presets/wording";

const letter = "Dear {{recipient_title}} {{recipient_last_name}},\n\nPlease vote no.\n\nSincerely,\nPat Doe\nKeene, NH";

describe("putting saved wording in a letter", () => {
  it("goes above the sign-off, and leaves the rest of the letter alone", () => {
    expect(addToLetter(letter, "I run a small shop.")).toBe(
      "Dear {{recipient_title}} {{recipient_last_name}},\n\nPlease vote no.\n\nI run a small shop.\n\nSincerely,\nPat Doe\nKeene, NH",
    );
    expect(addToLetter("Dear Rep. Roe,\n\nPlease vote no.\n\nThank you for your time.\n\nSincerely,\nPat", "X")).toBe(
      "Dear Rep. Roe,\n\nPlease vote no.\n\nX\n\nThank you for your time.\n\nSincerely,\nPat",
    );
  });
  it("goes at the end when there is no sign-off, and fills an empty letter", () => {
    expect(addToLetter("Please vote no.\n", "X")).toBe("Please vote no.\n\nX");
    expect(addToLetter("  \n", "X")).toBe("X");
    const early = `Thank you.\n${"A line.\n".repeat(12)}The end.`;
    expect(addToLetter(early, "X").endsWith("The end.\n\nX")).toBe(true);
  });
  it("joins the words and their sign-off", () => {
    expect(wordingText({ body: " Hello. ", signature: " Pat " })).toBe("Hello.\n\nPat");
    expect(wordingText({ body: "Hello.", signature: null })).toBe("Hello.");
  });
});

describe("filling in who it goes to", () => {
  const dear = "Dear {{recipient_title}} {{recipient_last_name}},";
  it("uses the official's own title, never a guessed one", () => {
    expect(fillForOfficial(dear, { full_name: "Jeff Landry", role: "governor", state: "LA" })).toBe("Dear Governor Landry,");
    expect(fillForOfficial(dear, { full_name: "Ann Roe", role: null, title: "Mayor", state: "OK" })).toBe("Dear Mayor Roe,");
    expect(fillForOfficial(dear, { full_name: "Ann Roe", role: null, title: null, state: "OK" })).toBe("Dear Ann Roe,");
  });
  it("addresses a group as a group", () => {
    expect(fillForGroup(dear, "Members of the Town Board")).toBe("Dear Members of the Town Board,");
  });
  it("names any field nobody can fill in", () => {
    expect(leftoverFields("About {{my_dog}} and {{my_dog}}")).toEqual(["{{my_dog}}"]);
  });
});

describe("it is in every letter editor, and nothing promises a tone", () => {
  const read = (f: string) => readFileSync(f, "utf8");
  it("each editor has the button", () => {
    for (const f of ["src/modules/campaigns/components/CampaignAction.tsx", "src/modules/compose/ComposeModal.tsx", "src/modules/compose/GroupComposeModal.tsx"]) {
      expect(read(f), f).toMatch(/<SavedWordingPicker /);
    }
  });
  it("the name and the settings that did nothing are gone", () => {
    for (const f of ["src/app/account/page.tsx", "src/app/submit/page.tsx", "src/components/MobileNav.tsx", "src/app/account/email-presets/page.tsx", "src/app/account/email-presets/EmailPresetsPanel.tsx", "src/modules/tutorials/guides.ts"]) {
      expect(read(f), f).not.toMatch(/tone preset|Make default|Use as default/i);
    }
  });
  it("safe mode keeps the member's home out of it, like the campaign letter", () => {
    expect(read("src/modules/email-presets/actions.ts")).toMatch(/hideHome \? adaptForHiddenHome\(text\) : text/);
  });
});
