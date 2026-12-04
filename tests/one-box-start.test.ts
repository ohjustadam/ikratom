/**
 * The installed app's start screen (/start, owner ask 2026-12-04): one box
 * that searches or shares a link, the live feed under it, and the manifest
 * that opens the app there.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { readOneBox, searchHref, SEARCH_MAX } from "@/lib/one-box";
import { ageLabel, orderForLiveFeed } from "@/modules/pulse/live-feed";
import type { Alert } from "@/modules/pulse/snapshot";
import manifest from "@/app/manifest";

const src = (p: string) => readFileSync(p, "utf8");

describe("readOneBox: a link or a search", () => {
  it.each([
    ["https://example.com/story", "https://example.com/story"],
    ["  http://news.example.org/a?b=1  ", "http://news.example.org/a?b=1"],
    ["kratomnews.org/story-1", "https://kratomnews.org/story-1"],
    ["www.example.com", "https://www.example.com"],
    ["Big kratom ruling https://example.com/x.", "https://example.com/x"],
    ["(see https://example.com/y)", "https://example.com/y"],
  ])("%j is a link", (raw, url) => {
    expect(readOneBox(raw)).toEqual({ kind: "link", url });
  });

  it.each([
    ["Oklahoma", "Oklahoma"],
    ["7-OH", "7-OH"],
    ["HB.1784", "HB.1784"],
    ["U.S. ban", "U.S. ban"],
    ["kratom   ban  ohio", "kratom ban ohio"],
    ["e.g", "e.g"],
  ])("%j is a search", (raw, query) => {
    expect(readOneBox(raw)).toEqual({ kind: "search", query });
  });

  it("empty and whitespace are empty", () => {
    expect(readOneBox("")).toEqual({ kind: "empty" });
    expect(readOneBox("   \n ")).toEqual({ kind: "empty" });
  });

  it("a search is cut to what /search reads, and its link is encoded", () => {
    const r = readOneBox("a".repeat(200));
    expect(r.kind === "search" && r.query.length).toBe(SEARCH_MAX);
    expect(searchHref("SB 891 & HB 1784")).toBe("/search?q=SB%20891%20%26%20HB%201784");
  });
});

const alert = (id: string, severity: string, created_at: string): Alert => ({
  id, kind: "news_break", severity, title: id, body: null, locality: "OK", source_url: null,
  campaign_id: null, occurs_at: null, expires_at: null, created_at, bill_id: null,
});

describe("live feed", () => {
  it("critical alerts lead, then newest first, cut to the limit", () => {
    const out = orderForLiveFeed(
      [
        alert("watch-new", "watch", "2026-12-04T10:00:00Z"),
        alert("crit-old", "critical", "2026-11-25T10:00:00Z"),
        alert("alert-mid", "alert", "2026-12-02T10:00:00Z"),
        alert("crit-new", "critical", "2026-12-03T10:00:00Z"),
      ],
      3,
    );
    expect(out.map((a) => a.id)).toEqual(["crit-new", "crit-old", "watch-new"]);
  });

  it("labels age plainly, then a date on the Eastern calendar", () => {
    const now = Date.parse("2026-12-04T12:00:00Z");
    expect(ageLabel("2026-12-04T11:30:00Z", now)).toBe("just now");
    expect(ageLabel("2026-12-04T09:00:00Z", now)).toBe("3h ago");
    expect(ageLabel("2026-12-02T12:00:00Z", now)).toBe("2d ago");
    // 02:00 UTC on Nov 20 is still Nov 19 in New York.
    expect(ageLabel("2026-11-20T02:00:00Z", now)).toBe("Nov 19");
    expect(ageLabel("not a date", now)).toBe("");
  });
});

describe("the installed app opens on /start", () => {
  it("start_url is /start and the app id never changes", () => {
    const m = manifest();
    expect(m.start_url).toMatch(/^\/start(\?|$)/);
    expect(m.id).toBe("/?ikratom-pwa");
  });

  it("/start is per-request, kept out of search engines, and refreshes on return", () => {
    const page = src("src/app/start/page.tsx");
    expect(page).toMatch(/export const dynamic = "force-dynamic"/);
    expect(page).toMatch(/robots:\s*\{\s*index:\s*false/);
    expect(page).toMatch(/<OneBox \/>/);
    expect(page).toMatch(/<LiveFeed \/>/);
    expect(page).toMatch(/<RefreshOnReturn/);
  });

  it("the feed shares Pulse's cached snapshot instead of its own query", () => {
    expect(src("src/modules/pulse/LiveFeed.tsx")).toMatch(/getPulseSnapshot\(null\)/);
    expect(src("src/app/pulse/page.tsx")).toMatch(/from "@\/modules\/pulse\/snapshot"/);
    expect(src("src/modules/pulse/snapshot.ts")).toMatch(/\["pulse-snapshot"\]/);
  });
});

describe("one share flow, and nothing is shared without a tap", () => {
  it("both boxes use useLinkShare, and only the hook calls the actions", () => {
    for (const f of ["SmartLinkBox.tsx", "OneBox.tsx"]) {
      const s = src(`src/components/link-box/${f}`);
      expect(s, f).toMatch(/useLinkShare\(\)/);
      expect(s, f).not.toMatch(/\bshareLink\(|\bcheckLink\(/);
    }
  });

  it("OneBox shares only from its submit handler, never on load", () => {
    const s = src("src/components/link-box/OneBox.tsx");
    expect(s).not.toMatch(/useEffect/);
    const share = s.indexOf("s.share(");
    expect(share).toBeGreaterThan(s.indexOf("async function onSubmit"));
    expect(s.indexOf("s.share(", share + 1)).toBe(-1);
  });
});
