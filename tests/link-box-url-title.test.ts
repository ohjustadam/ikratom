/**
 * The link box reads a headline from the address when the page gives none.
 * 2026-11-28: an MSN story arrived as "A link shared from msn.com", was tagged
 * with the sharer's home state, and an AI reviewer approved it on a search hit
 * about a different story.
 */
import { describe, it, expect } from "vitest";
import { titleFromUrl, statesInText } from "@/lib/link-box";

describe("titleFromUrl", () => {
  it("reads MSN's slug and drops its article id segment", () => {
    expect(titleFromUrl("https://www.msn.com/en-us/news/other/cause-of-death-for-ole-miss-students-found-dead-with-illegal-kratom-pills-revealed-in-court/ar-AA2dYDGT"))
      .toBe("Cause of death for ole miss students found dead with illegal kratom pills revealed in court");
  });

  it("drops a file extension and a trailing numeric id", () => {
    expect(titleFromUrl("https://paper.example/2026/11/28/kratom-ban-passes-city-council-20261128.html"))
      .toBe("Kratom ban passes city council");
  });

  it("returns null when no segment reads as a headline", () => {
    expect(titleFromUrl("https://example.com/news/12345")).toBeNull();
    expect(titleFromUrl("https://example.com/a-b")).toBeNull();
    expect(titleFromUrl("not a url")).toBeNull();
    expect(titleFromUrl(null)).toBeNull();
  });
});

describe("state from the AI summary", () => {
  it("finds the state the story names, not the sharer's", () => {
    expect(statesInText("A Mississippi federal court revealed the causes of death for two students")).toEqual(["MS"]);
  });
});
