import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  liveStatus,
  showInBar,
  safeEmbedUrl,
  sortCommittee,
  partyLetter,
  telHref,
  formatEventTime,
  DEFAULT_LIVE_HOURS,
} from "@/lib/live-events";
import { buildCsp } from "@/lib/csp";

const H = 3_600_000;
const start = Date.parse("2026-12-15T15:30:00Z"); // 10:30 a.m. ET

describe("liveStatus", () => {
  it("is upcoming before the start, live during, replay after the posted end", () => {
    const e = { starts_at: "2026-12-15T15:30:00Z", ends_at: "2026-12-15T18:00:00Z" };
    expect(liveStatus(e, start - 1)).toBe("upcoming");
    expect(liveStatus(e, start)).toBe("live");
    expect(liveStatus(e, start + 2 * H)).toBe("live");
    expect(liveStatus(e, start + 3 * H)).toBe("replay");
  });

  it("treats a hearing with no posted end as live for the default window", () => {
    const e = { starts_at: "2026-12-15T15:30:00Z", ends_at: null };
    expect(liveStatus(e, start + (DEFAULT_LIVE_HOURS - 0.1) * H)).toBe("live");
    expect(liveStatus(e, start + (DEFAULT_LIVE_HOURS + 0.1) * H)).toBe("replay");
  });

  it("never calls a bad date live", () => {
    expect(liveStatus({ starts_at: "not a date", ends_at: null }, start)).toBe("upcoming");
  });
});

describe("showInBar", () => {
  const e = { starts_at: "2026-12-15T15:30:00Z", ends_at: "2026-12-15T18:00:00Z", feature_until: "2026-12-18T05:00:00Z" };
  it("starts a day ahead and runs to feature_until", () => {
    expect(showInBar(e, start - 25 * H)).toBe(false);
    expect(showInBar(e, start - 23 * H)).toBe(true);
    expect(showInBar(e, start + 1 * H)).toBe(true);
    expect(showInBar(e, Date.parse("2026-12-17T12:00:00Z"))).toBe(true);
    expect(showInBar(e, Date.parse("2026-12-18T06:00:00Z"))).toBe(false);
  });
  it("without feature_until, stops when the hearing ends", () => {
    const f = { ...e, feature_until: null };
    expect(showInBar(f, start + 2 * H)).toBe(true);
    expect(showInBar(f, start + 3 * H)).toBe(false);
  });
  it("a feature_until earlier than the end never cuts a live hearing short", () => {
    const f = { ...e, feature_until: "2026-12-15T16:00:00Z" };
    expect(showInBar(f, start + 2 * H)).toBe(true);
  });
});

describe("safeEmbedUrl", () => {
  it("accepts the official players", () => {
    const isvp = "https://www.senate.gov/isvp/?auto_play=false&comm=judiciary&filename=judiciary121526&stt=0";
    expect(safeEmbedUrl(isvp)).toContain("www.senate.gov/isvp/");
    expect(safeEmbedUrl("https://www.youtube.com/embed/dQw4w9WgXcQ")).not.toBeNull();
    expect(safeEmbedUrl("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ")).not.toBeNull();
    expect(safeEmbedUrl("https://player.vimeo.com/video/123456789")).not.toBeNull();
  });
  it("refuses anything else", () => {
    for (const bad of [
      null,
      "",
      "not a url",
      "http://www.senate.gov/isvp/?comm=judiciary",
      "https://www.senate.gov/other/page",
      "https://evil.example/isvp/",
      "https://www.senate.gov.evil.example/isvp/",
      "https://user:pw@www.senate.gov/isvp/",
      "https://www.senate.gov:8443/isvp/",
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "javascript:alert(1)",
    ]) {
      expect(safeEmbedUrl(bad), String(bad)).toBeNull();
    }
  });
  it("every allowlisted host is also in the CSP frame-src", () => {
    const csp = buildCsp({ supabaseHost: "x.supabase.co", scriptEval: "'wasm-unsafe-eval'" });
    const frame = csp.split("; ").find((d) => d.startsWith("frame-src ")) ?? "";
    for (const host of ["www.senate.gov", "www.youtube.com", "www.youtube-nocookie.com", "player.vimeo.com"]) {
      expect(frame, host).toContain(`https://${host}`);
    }
  });
});

describe("committee helpers", () => {
  it("orders chair, ranking member, then by name", () => {
    const rows = [
      { full_name: "Zed", committee_role: "member" },
      { full_name: "Amy", committee_role: "member" },
      { full_name: "Dick", committee_role: "ranking_member" },
      { full_name: "Chuck", committee_role: "chair" },
    ];
    expect(sortCommittee(rows).map((r) => r.full_name)).toEqual(["Chuck", "Dick", "Amy", "Zed"]);
  });
  it("party letters and phone links", () => {
    expect(partyLetter("Republican")).toBe("R");
    expect(partyLetter("Democratic")).toBe("D");
    expect(partyLetter("Independent")).toBe("I");
    expect(partyLetter(null)).toBe("");
    expect(telHref("202-224-3744")).toBe("tel:2022243744");
    expect(telHref("ext 12")).toBeNull();
    expect(telHref(null)).toBeNull();
  });
  it("times read in Eastern", () => {
    expect(formatEventTime("2026-12-15T15:30:00Z")).toMatch(/Dec 15.*10:30\s?AM ET$/);
  });
});

describe("the live bar stays out of the cookie path", () => {
  it("reads through the cookieless anon client only", () => {
    const src = readFileSync("src/lib/live-events-data.ts", "utf8");
    expect(src).toContain("createAnonClient");
    expect(src).not.toMatch(/supabase\/server|cookies\(/);
  });
});
