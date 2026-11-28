#!/usr/bin/env node
/**
 * watch-policy-orgs.mjs — weekly: is each group we track still out there,
 * and which of its pages do we watch?
 *
 * Owner, 2026-11-03: "keeping an eye on all the anti kratom groups is vital".
 * policy_orgs had 75 groups and not one monitor_url or last_seen_at. Each run
 * reads every active group's page with an honest user agent:
 *   - monitor_url, when empty, becomes the group's news / updates / press page
 *     if its homepage links one, else the homepage itself;
 *   - last_seen_at is stamped on every 2xx answer;
 *   - a group unseen for 60+ days is flagged needs_review (gone, renamed or
 *     blocking us), never deleted.
 * Telemetry: scraper_runs source policy_orgs_watch.
 *
 *   node --env-file=.env.local scripts/watch-policy-orgs.mjs [--apply]
 */
import { createClient } from "@supabase/supabase-js";
import { newsPage } from "./lib/org-watch.mjs";

const APPLY = process.argv.includes("--apply");
const UA = "iKratom-RosterCensus/1.0 (+https://www.ikratom.org; support@ikratom.org)";
// Owner rules: never Ballotpedia, never Nevada's legislature; Reddit can't be read from here.
const OFF_LIMITS = /(^|\.)(ballotpedia\.org|state\.nv\.us|nv\.gov|reddit\.com)$/i;
const STALE_DAYS = 60;
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const t0 = new Date().toISOString();

const { data: orgs, error } = await sb.from("policy_orgs")
  .select("id, slug, website, monitor_url, last_seen_at, needs_review").eq("active", true);
if (error) { console.error(error.message); process.exit(1); }

let seen = 0, unseen = 0, found = 0, flagged = 0, skipped = 0;
async function watch(o) {
  const target = o.monitor_url || o.website;
  let host = "";
  try { host = new URL(target).hostname; } catch { skipped++; return; }
  if (OFF_LIMITS.test(host)) { skipped++; return; }
  const patch = {};
  try {
    const r = await fetch(target, { headers: { "user-agent": UA }, redirect: "follow", signal: AbortSignal.timeout(20000) });
    if (r.ok) {
      seen++;
      patch.last_seen_at = new Date().toISOString();
      if (!o.monitor_url) {
        const page = newsPage(await r.text(), r.url || target);
        patch.monitor_url = page ?? (r.url || target);
        if (page) found++;
      }
    } else unseen++;
  } catch { unseen++; }
  const lastSeen = patch.last_seen_at ?? o.last_seen_at;
  if (!patch.last_seen_at && (!lastSeen || Date.now() - Date.parse(lastSeen) > STALE_DAYS * 864e5) && o.last_seen_at && !o.needs_review) {
    patch.needs_review = true;
    flagged++;
  }
  if (!Object.keys(patch).length) return;
  if (!APPLY) { console.log(`  ${o.slug}: ${JSON.stringify(patch)}`); return; }
  await sb.from("policy_orgs").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", o.id);
}
const list = orgs ?? [];
for (let i = 0; i < list.length; i += 6) await Promise.all(list.slice(i, i + 6).map(watch));

const notes = `groups ${list.length} · seen ${seen} · unreachable ${unseen} · skipped ${skipped} · news pages found ${found} · flagged unseen ${STALE_DAYS}d+ ${flagged}`;
console.log(`policy-orgs watch: ${notes}${APPLY ? "" : " [dry-run]"}`);
if (APPLY) {
  try {
    await sb.from("scraper_runs").insert({ source: "policy_orgs_watch", started_at: t0, finished_at: new Date().toISOString(), status: seen ? "success" : "fail", rows_updated: seen, notes });
  } catch { /* best-effort */ }
}
