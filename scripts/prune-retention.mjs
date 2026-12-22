/**
 * Nightly retention for the tables that only keep a history (B20 follow-up,
 * owner approved 2026-10-28; shorter and wider since the 2026-12-22 cleanup).
 * The rules live in SQL, in public.prune_retention() (migration 0367):
 *   * state_briefings: keep the active row + the 3 newest inactive per state;
 *     never drop a hand-written addendum the active row doesn't also carry.
 *   * scraper_runs: keep 35 days, plus each source's newest row per status
 *     and every egress_watchdog row (the history of database size). Never go
 *     below 31 days: the LegiScan and egress budgets count runs back to the
 *     start of the month or billing cycle.
 *   * ai_jobs and campaign_auto_approve_decisions: keep 90 days.
 * letter_screen_blocks keeps 90 days too (0314): it names a member, so it doesn't
 * stay longer than it takes to see a pattern.
 * rate_limits drops windows older than 2 days (2026-11-18): they are expired
 * for every caller, so the row carries nothing.
 * At most --limit rows per table per night, so a backlog drains gradually.
 *
 * Usage:
 *   node --env-file=.env.local scripts/prune-retention.mjs --dry-run
 *   node --env-file=.env.local scripts/prune-retention.mjs [--limit 5000]
 */
import { createClient } from "@supabase/supabase-js";

const DRY_RUN = process.argv.includes("--dry-run");
const limitArg = process.argv.indexOf("--limit");
const LIMIT = limitArg > -1 ? Number(process.argv[limitArg + 1]) : 5000;
if (!Number.isInteger(LIMIT) || LIMIT < 1 || LIMIT > 50000) {
  console.error("--limit must be an integer between 1 and 50000");
  process.exit(2);
}

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const t0 = new Date();
const { data, error } = await sb.rpc("prune_retention", { p_apply: !DRY_RUN, p_limit: LIMIT });
const row = data?.[0] ?? { briefings: 0, scraper_runs: 0, ai_jobs: 0, decisions: 0 };
const verb = DRY_RUN ? "would delete" : "deleted";
const blockCutoff = new Date(t0.getTime() - 90 * 86_400_000).toISOString();
const oldBlocks = DRY_RUN
  ? sb.from("letter_screen_blocks").select("id", { count: "exact", head: true }).lt("created_at", blockCutoff)
  : sb.from("letter_screen_blocks").delete({ count: "exact" }).lt("created_at", blockCutoff);
const { count: blocks, error: blocksError } = await oldBlocks;
if (blocksError) console.error(`✗ letter_screen_blocks: ${blocksError.message}`);
// rate_limits keeps one row per key forever, and keys are per member and per
// action, so the table grows with every member (2026-11-18: 6,033 of 6,213
// rows were stale). check_rate_limit() caps a window at 86,400 s and resets an
// expired row anyway, and a held drain lease is seconds old, so a window older
// than 2 days carries no state: deleting it changes no answer.
const windowCutoff = new Date(t0.getTime() - 2 * 86_400_000).toISOString();
const oldWindows = DRY_RUN
  ? sb.from("rate_limits").select("key", { count: "exact", head: true }).lt("window_start", windowCutoff)
  : sb.from("rate_limits").delete({ count: "exact" }).lt("window_start", windowCutoff);
const { count: windows, error: windowsError } = await oldWindows;
if (windowsError) console.error(`✗ rate_limits: ${windowsError.message}`);
const summary = `${verb} ${row.briefings} old state briefings, ${row.scraper_runs} scraper_runs older than 35 days, ${row.ai_jobs} AI-call records and ${row.decisions} auto-approval records older than 90 days, ${blocks ?? 0} letter-block records, ${windows ?? 0} expired rate-limit windows`;
console.log(error ? `✗ prune_retention: ${error.message}` : `✓ ${summary}${DRY_RUN ? " (dry run)" : ""}`);

if (!DRY_RUN) {
  // A backlog at the per-night cap is not an error, but say so: it drains
  // next run, and a cap hit every night means the limit is too low.
  const pruned = [row.briefings, row.scraper_runs, row.ai_jobs, row.decisions];
  const capped = pruned.some((n) => n >= LIMIT);
  try {
    await sb.from("scraper_runs").insert({
      source: "prune_retention",
      started_at: t0.toISOString(),
      finished_at: new Date().toISOString(),
      status: error ? "error" : capped ? "partial" : "success",
      rows_updated: error ? 0 : pruned.reduce((a, n) => a + n, 0) + (blocks ?? 0) + (windows ?? 0),
      error_message: error ? error.message.slice(0, 500) : null,
      notes: error ? null : `${summary}${capped ? ` (hit --limit ${LIMIT}; rest next run)` : ""}`,
    });
  } catch { /* best-effort */ }
}
// exitCode, not process.exit(): exiting while the client's sockets close
// trips a libuv assertion on Windows.
process.exitCode = error ? 1 : 0;
