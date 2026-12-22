/**
 * The nightly retention rules (public.prune_retention) must not delete history
 * another job still counts.
 *
 * legiscan-budget.mjs and egress-budget.mjs add up scraper_runs back to the
 * start of the month or billing cycle. A 30-day window would drop the 1st on
 * the 31st, the budget would read low, and the job would overspend.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const DIR = fileURLToPath(new URL("../supabase/migrations/", import.meta.url));
const LONGEST_MONTH_DAYS = 31;

/** The rule for scraper_runs in one definition of prune_retention(). */
export function runsRule(sql: string) {
  const s = sql.replace(/--.*$/gm, "");
  const body = s.match(/create temp table _prune_runs[\s\S]*?limit p_limit;/)?.[0] ?? "";
  return {
    days: Number(body.match(/interval '(\d+) days'/)?.[1] ?? 0),
    keepsNewestPerStatus: /distinct on \(source, status\)/.test(body),
    keepsDatabaseSizeHistory: /source <> 'egress_watchdog'/.test(body),
  };
}

/** The migration that defines the function last is the one in force. */
const current = readdirSync(DIR)
  .filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort()
  .map((f) => readFileSync(DIR + f, "utf8"))
  .filter((sql) => /create (or replace )?function public\.prune_retention/.test(sql))
  .at(-1)!;

describe("nightly retention of bot run records", () => {
  it("keeps a full month, so the monthly budgets count every run", () => {
    expect(runsRule(current).days).toBeGreaterThan(LONGEST_MONTH_DAYS);
  });

  it("keeps each source's newest row of every status, and the database size history", () => {
    expect(runsRule(current)).toMatchObject({ keepsNewestPerStatus: true, keepsDatabaseSizeHistory: true });
  });

  it("would catch a window that is too short", () => {
    expect(runsRule(current.replace("interval '35 days'", "interval '30 days'")).days).not.toBeGreaterThan(LONGEST_MONTH_DAYS);
  });

  it("stays callable by the server only", () => {
    expect(current).toMatch(/revoke all on function public\.prune_retention\(boolean, integer\) from public, anon, authenticated;/);
  });
});
