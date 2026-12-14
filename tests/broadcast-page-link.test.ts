/**
 * broadcast-whats-new --page (2026-12-14): a notification can point straight at
 * a site page (the 7-OH guide at /7-oh). The link reaches every member's phone,
 * so it must be an internal path, and it must respect the announcements opt-out.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = readFileSync(join(process.cwd(), "scripts", "broadcast-whats-new.mjs"), "utf8");
const m = src.match(/export const PAGE_RE = \/(.+)\/;/);
const PAGE_RE = new RegExp(m?.[1] ?? "(?!)");

describe("broadcast --page link", () => {
  it("declares the page-path check", () => {
    expect(m).not.toBeNull();
  });

  it("accepts internal pages", () => {
    for (const p of ["/7-oh", "/briefings/7-oh-dea-october-2026", "/wins"]) expect(PAGE_RE.test(p)).toBe(true);
  });

  it("refuses anything that could leave the site or climb out of it", () => {
    for (const p of ["//evil.example", "https://evil.example", "/../admin", "/7-oh?x=1", "7-oh", "/", "/Caps"]) {
      expect(PAGE_RE.test(p)).toBe(false);
    }
  });

  it("goes out as an announcement, so members who turned those off are skipped", () => {
    expect(src).toMatch(/const notifKind = BRIEFING \? "briefing" : "whats_new";/);
  });

  it("never runs from a workflow", () => {
    expect(src).toMatch(/MANUAL ONLY/);
  });
});
