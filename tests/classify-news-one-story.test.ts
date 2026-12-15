/**
 * classify-news-policy — one story, one alert.
 *
 * The database refuses a second approved alert only when headline AND state
 * match, and the state followed the outlet: one DEA order reached us through TV
 * stations in seven states and was published 15 times, tagged MD, WA, NC, FL,
 * CO, GA and IL (2026-12-07..12). The script is a cron entry point (top-level
 * await, live database), so these are source-level checks that the two guards
 * stay wired, in the right order.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const src = readFileSync(path.join(process.cwd(), "scripts/classify-news-policy.mjs"), "utf8");

describe("classify-news-policy one-story gate", () => {
  it("uses the strict same-story test, not the digest's loose one", () => {
    expect(src).toMatch(/import \{ sameStoryHeadline \} from "\.\/lib\/story-dedupe\.mjs"/);
    expect(src).not.toMatch(/\bsameStory\(/);
  });

  it("loads recent published and waiting alerts before the loop", () => {
    const load = src.indexOf("const recentAlerts = await loadRecentAlerts()");
    const loop = src.indexOf("for (const item of items)");
    expect(load).toBeGreaterThan(-1);
    expect(load).toBeLessThan(loop);
    expect(src).toMatch(/\.in\("moderation_status", \["approved", "pending"\]\)/);
  });

  it("checks for a twin before it inserts, and only inserts when there is none", () => {
    const check = src.indexOf("const sameHeadline = findSameStory(recentAlerts, item.title)");
    const insert = src.indexOf('sb.from("policy_alerts").insert(');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(insert);
    const between = src.slice(check, insert);
    expect(between).toMatch(/if \(twin\) \{[\s\S]*alertId = twin\.id;[\s\S]*\} else \{/);
  });

  it("asks the AI about a rewritten copy only when the headline test finds nothing", () => {
    expect(src).toMatch(/import \{ SAME_EVENT_SYSTEM, sameEventCandidates, buildSameEventPrompt, pickSameEvent \} from "\.\/lib\/same-event\.mjs"/);
    expect(src).toMatch(/const twin = sameHeadline \?\? await findSameEvent\(recentAlerts, item, result\);/);
    // A failed call must publish the item as before, never stop the run.
    const fn = src.slice(src.indexOf("async function findSameEvent("), src.indexOf("const recentAlerts = await loadRecentAlerts()"));
    expect(fn).toMatch(/catch \(e\) \{[\s\S]*return null;/);
  });

  it("remembers each new alert so a later copy in the same run links to it", () => {
    expect(src).toMatch(/recentAlerts\.push\(\{ id: alert\.id/);
  });

  it("tags a DEA or FDA action national, whatever state the outlet is in", () => {
    expect(src).toMatch(/const FEDERAL_KINDS = new Set\(\["fda_action", "dea_action"\]\)/);
    const rule = src.slice(src.indexOf("if (FEDERAL_KINDS.has(result.kind)"));
    expect(rule).toMatch(/^if \(FEDERAL_KINDS\.has\(result\.kind\) && locality !== "FED"\) \{[\s\S]*?locality = "FED";[\s\S]*?localityOk = true;/);
    // The rule must run before the publish decision reads the locality.
    expect(src.indexOf("if (FEDERAL_KINDS.has(result.kind)")).toBeLessThan(src.indexOf("let moderationStatus ="));
  });
});
