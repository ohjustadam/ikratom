import { describe, expect, it } from "vitest";
import { parseDirectory, directoryTotals, cleanLocality, leadRow } from "../scripts/lib/ban-directory.mjs";

// Shaped like globalkratom.org/bans on 2026-11-22: records embedded as
// "State|Place":{…} with nested objects and escaped quotes.
const PAGE = `<strong data-local-total="">327</strong> across <strong data-local-states="">21</strong>
<script>var d={"Washington|Gold Bar":{"stage":"Adopted (commencement date unverified)","adopted":"2026-09-01","note":"Ord \\"798\\" {text}","sources":[{"title":"Ord 798","url":"https://cityofgoldbar.us/ord-798.pdf"}]},
"Washington|Grant County (unincorporated areas)":{"stage":"Adopted","adopted":"2026-09-08","sources":[]},
"Montana|Blackfeet Reservation which includes Browning (main community)":{"stage":"Previously listed"},
"Illinois|Village of Bradley":{"stage":"Previously listed","sources":[{"url":"not a url"}]},
"Narnia|Cair":{"stage":"Adopted"}};</script>`;

describe("opponent ban directory as leads", () => {
  it("parses each record, nested braces and escaped quotes included", () => {
    const e = parseDirectory(PAGE);
    expect(e.map((x) => `${x.state}|${x.locality}|${x.scope}`)).toEqual([
      "WA|Gold Bar|municipal", "WA|Grant County|county", "IL|Bradley|municipal",
    ]);
    expect(e[0]).toMatchObject({ adopted: "2026-09-01", sources: ["https://cityofgoldbar.us/ord-798.pdf"] });
    expect(e[2].sources).toEqual([]);
  });

  it("skips tribal communities and unknown states", () => {
    const e = parseDirectory(PAGE);
    expect(e.some((x) => /Browning|Cair/.test(x.locality))).toBe(false);
  });

  it("reads the headline totals", () => {
    expect(directoryTotals(PAGE)).toEqual({ places: 327, states: 21 });
    expect(directoryTotals("<p>nothing</p>")).toEqual({ places: null, states: null });
  });

  it("a lead is queued, never published, and says where it came from", () => {
    const row = leadRow(parseDirectory(PAGE)[0], "2026-11-28");
    expect(row).toMatchObject({ state: "WA", locality: "Gold Bar", sweep_status: "queued" });
    expect(row.sweep_note).toMatch(/^lead: Global Kratom Policy Review.*Not verified by us\.$/);
    expect(row).not.toHaveProperty("legal_status");
  });

  it("cleans place names", () => {
    expect(cleanLocality("San Buenaventura (Ventura)")).toBe("Ventura");
    expect(cleanLocality("City of  Salem")).toBe("Salem");
  });
});

describe("watching the groups we track", async () => {
  const { newsPage } = await import("../scripts/lib/org-watch.mjs");
  it("finds the group's own news page on its own site", () => {
    const html = `<a href="https://twitter.com/x/news">x</a><a href="/about">About</a><a href="/news-and-updates/">News</a>`;
    expect(newsPage(html, "https://www.endkratomaddiction.org/")).toBe("https://www.endkratomaddiction.org/news-and-updates/");
  });
  it("ignores other sites and non-news pages", () => {
    expect(newsPage(`<a href="https://other.org/news">n</a><a href="/newsletter-signup">s</a>`, "https://example.org/")).toBeNull();
    expect(newsPage("", "not a url")).toBeNull();
  });
});
