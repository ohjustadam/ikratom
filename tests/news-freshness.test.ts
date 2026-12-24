import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { STALE_NEWS_DAYS, freshNewsFilter, freshNewsFloor, isStaleNews, newsAgeDays, readableNewsFilter } from "../scripts/lib/news-freshness.mjs";

const NOW = Date.parse("2026-11-03T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();

describe("news freshness gate", () => {
  it("passes a story from this week", () => {
    expect(isStaleNews(daysAgo(2), NOW)).toBe(false);
    expect(isStaleNews(daysAgo(STALE_NEWS_DAYS), NOW)).toBe(false);
  });
  it("stops a June story reaching the November ticker", () => {
    expect(isStaleNews("2026-06-23T10:00:00Z", NOW)).toBe(true);
    expect(isStaleNews(daysAgo(STALE_NEWS_DAYS + 1), NOW)).toBe(true);
  });
  it("never calls an undated story stale", () => {
    expect(isStaleNews(null, NOW)).toBe(false);
    expect(isStaleNews("not a date", NOW)).toBe(false);
    expect(newsAgeDays(undefined, NOW)).toBeNull();
  });
  it("puts the default query floor exactly at the window", () => {
    expect(freshNewsFloor(NOW)).toBe(daysAgo(STALE_NEWS_DAYS));
  });
});

// The classifier waits until a story is read. On 2026-12-24 the reader still
// asked for classified stories only, so each waited for the other.
describe("the reader opens what the classifier is waiting for", () => {
  const src = (f: string) => readFileSync(path.join(process.cwd(), "scripts", f), "utf8");

  it("the reader's window holds all of the classifier's", () => {
    const now = Date.parse("2026-12-24T18:00:00Z");
    expect(readableNewsFilter(now).split(",")).toEqual(expect.arrayContaining(freshNewsFilter(now).split(",")));
  });

  it("both scripts use the shared filters, and the reader never requires a classified story", () => {
    const reader = src("extract-news-content.mjs");
    expect(reader).toContain(".or(readableNewsFilter())");
    expect(reader).not.toMatch(/\.not\("policy_classified_at"/);
    expect(src("classify-news-policy.mjs")).toContain("q.or(freshNewsFilter())");
  });

  it("a member push waits until the story is classified", () => {
    expect(src("push-state-news.mjs")).toMatch(/\.not\("policy_classified_at", "is", null\)/);
  });
});
