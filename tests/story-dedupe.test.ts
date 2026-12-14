/**
 * story-dedupe — one story from many outlets must notify once. Headlines are
 * the real ones Louisiana members were pushed (Sep–Oct 2026).
 */
import { describe, it, expect } from "vitest";
import { headlineWords, sameStory, dedupeStories, sameStoryHeadline, headlineKey } from "../scripts/lib/story-dedupe.mjs";
import { mentionedStates } from "../scripts/lib/us-states.mjs";

const w = (t: string) => headlineWords(t);

describe("sameStory", () => {
  it("collapses the same event from different outlets", () => {
    expect(sameStory(
      w("Louisiana adds kratom substances to state’s schedule I list"),
      w("Louisiana adds kratom substances to state's schedule I list"),
    )).toBe(true);
    expect(sameStory(
      w("Two Ole Miss students found dead; kratom discovered at both scenes. Here's what we know"),
      w("Ole Miss deaths: 2 Ole Miss students dead after weekend hosting LSU football; packaged kratom found"),
    )).toBe(true);
  });

  it("keeps different stories apart", () => {
    expect(sameStory(
      w("Synthetic opioids being sold as kratom following Ole Miss student deaths, experts say"),
      w("Louisiana adds kratom substances to state’s schedule I list"),
    )).toBe(false);
  });

  it("never matches on a headline too short to judge", () => {
    expect(sameStory(w("Kratom news"), w("Kratom news today"))).toBe(false);
  });
});

describe("dedupeStories", () => {
  it("keeps the first of each story and drops exact link repeats", () => {
    const kept = dedupeStories([
      { title: "Louisiana adds kratom substances to state’s schedule I list", link: "a" },
      { title: "Louisiana adds kratom substances to state's schedule I list", link: "b" },
      { title: "Something else entirely about hearings", link: "a" },
      { title: "Oklahoma committee hears kratom testimony from veterans", link: "c" },
    ]);
    expect(kept.map((k: { link: string }) => k.link)).toEqual(["a", "c"]);
  });
});

describe("other-state guard input", () => {
  it("sees a Utah headline as not about Louisiana", () => {
    const named = mentionedStates("Officials issue warning after 4 Utah deaths linked to ‘cat’s claw,’ kratom products");
    expect(named.has("UT")).toBe(true);
    expect(named.has("LA")).toBe(false);
  });
});

// The publish gate's stricter test (scripts/classify-news-policy.mjs). Real
// headlines from the intel feed, 2026-12: one wire story ran as 15 alerts.
describe("sameStoryHeadline", () => {
  it("merges the wire copies of one story", () => {
    const full = "Trump officials issue a ban on synthetic kratom but spare plant favored by supplement users";
    expect(sameStoryHeadline(full, "Trump officials issue a ban on synthetic kratom - WBTV")).toBe(true);
    expect(sameStoryHeadline(full, "Trump officials ban synthetic kratom but spare plant favored by supplement industry")).toBe(true);
    expect(sameStoryHeadline("Town of Amsterdam bans kratom sales", "Town of Amsterdam bans kratom sales")).toBe(true);
    expect(sameStoryHeadline(
      "Counties are banning kratom across upstate New York — and it's not over",
      "Counties are banning kratom across upstate New York",
    )).toBe(true);
  });

  it("keeps template headlines about different places apart", () => {
    expect(sameStoryHeadline(
      "Jackson County leaders to discuss ban on kratom products",
      "Clay County leaders to discuss ban on kratom products",
    )).toBe(false);
    expect(sameStoryHeadline(
      "Warren County supervisors vote to ban kratom, nitrous oxide",
      "Wayne County supervisors vote to ban kratom, nitrous oxide",
    )).toBe(false);
  });

  it("never matches a headline that names nothing specific", () => {
    expect(sameStoryHeadline("City council considers kratom ban", "City council considers kratom ban")).toBe(false);
  });

  it("keeps different stories that share policy words apart", () => {
    expect(sameStoryHeadline(
      "Restrictions on kratom, hemp take effect in Philadelphia",
      "DEA’s 7-OH Restrictions Take Effect Today. Here’s What They Cover",
    )).toBe(false);
  });

  it("strips the outlet suffix but keeps a hyphenated word", () => {
    expect(headlineKey("Trump officials issue a ban on synthetic kratom - WBTV")).toBe("trump officials issue a ban on synthetic kratom");
    expect(headlineKey("State moves on 7-OH ban")).toBe("state moves on 7-oh ban");
  });
});
