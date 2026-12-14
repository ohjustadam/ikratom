/**
 * Reading local officials off a page an admin pasted (2026-12-12).
 * Pinned: the page-to-text step keeps mailto addresses, a name only counts
 * when every word of it is on the page, an address only sticks to the person
 * it names (Burleigh County listed its new commissioner beside bccschwab@,
 * the old one's), and a long page is cut around the roster, not the menu.
 * No network, no AI.
 */
import { describe, it, expect, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/ai/public-lane", () => ({ publicJson: async () => null }));
import { emailFitsPerson, nameOnPage, pageToText, rosterWindow } from "../src/lib/local-reps-from-page";

describe("pageToText", () => {
  it("drops scripts and tags, keeps one block per line, and collects mailto addresses", () => {
    const html = `<html><script>var x="Jane Roe";</script><ul><li>Kay Lacoe &amp; staff</li><li><a href="mailto:BCCLacoe@nd.gov">Email</a></li></ul></html>`;
    const { text, emails } = pageToText(html);
    expect(text).toBe("Kay Lacoe & staff\nEmail");
    expect(emails).toEqual(["bcclacoe@nd.gov"]);
  });
});

describe("nameOnPage", () => {
  const page = "Board of Commissioners\nBrian Bitner, Chair\nWayne Munson\nGeorge E. Haynes, Jr.";
  it("needs every real word of the name", () => {
    expect(nameOnPage("Brian Bitner", page)).toBe(true);
    expect(nameOnPage("George Haynes Jr.", page)).toBe(true);
    expect(nameOnPage("Brian Smith", page)).toBe(false);
    expect(nameOnPage("Bitner", page)).toBe(false); // one word can't be checked
  });
});

describe("emailFitsPerson", () => {
  it("keeps the person's own address or a seat address, drops someone else's", () => {
    expect(emailFitsPerson("bcclacoe@nd.gov", "Kay Lacoe")).toBe(true);
    expect(emailFitsPerson("jlewis@parsonsfield.org", "Jen Lewis")).toBe(true);
    expect(emailFitsPerson("chair@dupagecounty.gov", "Deborah Conroy")).toBe(true);
    expect(emailFitsPerson("district3@city.gov", "Marcus King")).toBe(true);
    expect(emailFitsPerson("bccschwab@nd.gov", "Mark Splonskowski")).toBe(false);
  });
});

describe("rosterWindow", () => {
  it("returns a short page whole and cuts a long one around the roster", () => {
    expect(rosterWindow("short page", 100)).toBe("short page");
    const long = "menu ".repeat(2000) + "Council Member Jane Roe, District 2" + " footer".repeat(2000);
    const w = rosterWindow(long, 3000);
    expect(w.length).toBe(3000);
    expect(w).toContain("Council Member Jane Roe");
  });
});
