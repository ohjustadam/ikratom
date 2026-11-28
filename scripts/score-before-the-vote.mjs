#!/usr/bin/env node
/**
 * score-before-the-vote.mjs — Before the Vote, part 3: the scoreboard.
 *
 * Two numbers, for the local kratom bans that passed:
 *   heard: members were told something about that place 3+ days before the vote;
 *   dated: members had the DATE 3+ days before (an approved meeting, or a
 *          heads-up with the vote date). Three days is enough to email the
 *          council, sign up to speak or show up.
 * The first reading (2026-11-28): most recent bans were heard about ahead of
 * time through news pushes, almost none with a date. Before the Vote exists to
 * move the second number.
 *
 * "Heard about" means something reached members that names the place, before
 * the vote:
 *   - a Before the Vote heads-up (local_vote_watches.notified_at);
 *   - an approved meeting for that place (its "new hearing" notice and
 *     reminders follow approval);
 *   - a news alert about that place pushed to members (policy_alerts.auto_pushed_at).
 *
 * Writes one scraper_runs row a day (source score_before_the_vote), so the
 * number and its trend show on /admin/automation with no deploy. Reads only.
 *
 * Run:
 *   node --env-file=.env.local scripts/score-before-the-vote.mjs [--dry-run] [--since 2026-05-01]
 */
import { createClient } from "@supabase/supabase-js";
import { scoreWarnings, coreKeys, stateSuffix } from "./lib/vote-watch.mjs";

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const sinceArg = (() => { const i = args.indexOf("--since"); return i >= 0 ? args[i + 1] : null; })();
const SINCE = /^\d{4}-\d{2}-\d{2}$/.test(sinceArg ?? "") ? sinceArg : "2026-05-01";
const RECENT_DAYS = 90;

const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SB_URL || !SB_KEY) { console.error("Missing Supabase env"); process.exit(1); }
const sb = createClient(SB_URL, SB_KEY, { auth: { persistSession: false } });
const t0 = Date.now();

const fail = async (what, e) => {
  console.error(`${what} failed: ${e.message}`);
  if (!DRY) await sb.from("scraper_runs").insert({ source: "score_before_the_vote", started_at: new Date(t0).toISOString(), finished_at: new Date().toISOString(), status: "error", error_message: `${what}: ${e.message}`.slice(0, 200) }).then(() => {}, () => {});
  process.exit(1);
};

const { data: bans, error: bErr } = await sb.from("local_vote_outcomes")
  .select("state, locality, vote_date").eq("outcome", "passed").gte("vote_date", SINCE).order("vote_date").limit(1000);
if (bErr) await fail("outcomes", bErr);

const notices = [];
const { data: watches } = await sb.from("local_vote_watches").select("state, place, notified_at, next_vote_date").not("notified_at", "is", null).limit(2000);
for (const w of watches ?? []) notices.push({ state: w.state, keys: coreKeys(w.place), at: w.notified_at, via: "heads-up", date: w.next_vote_date });

const { data: meetings, error: mErr } = await sb.from("municipal_meetings")
  .select("state, locality, meeting_at, moderation_reviewed_at, discovered_at").eq("moderation_status", "approved").not("locality", "is", null).limit(2000);
if (mErr) await fail("meetings", mErr);
for (const m of meetings ?? []) notices.push({ state: m.state, keys: coreKeys(m.locality), at: m.moderation_reviewed_at ?? m.discovered_at, via: "meeting", date: m.meeting_at });

const { data: alerts, error: aErr } = await sb.from("policy_alerts")
  .select("locality, specific_locality, auto_pushed_at").eq("moderation_status", "approved")
  .not("auto_pushed_at", "is", null).not("specific_locality", "is", null).gte("created_at", SINCE).limit(5000);
if (aErr) await fail("alerts", aErr);
for (const a of alerts ?? []) {
  const st = stateSuffix(a.specific_locality) ?? (/^[A-Z]{2}$/.test(a.locality ?? "") ? a.locality : null);
  notices.push({ state: st, keys: coreKeys(a.specific_locality), at: a.auto_pushed_at, via: "news push" });
}

const all = scoreWarnings(bans ?? [], notices);
const recentCut = new Date(Date.now() - RECENT_DAYS * 86_400_000).toISOString().slice(0, 10);
const recent = scoreWarnings((bans ?? []).filter((b) => b.vote_date >= recentCut), notices);

const line = (s) => `had the date ${s.dated} of ${s.total} (${s.datedPct}%) · heard it was coming ${s.heard} of ${s.total} (${s.heardPct}%)`;
console.log(`Before the Vote — local bans that passed, members told 3+ days ahead`);
console.log(`  since ${SINCE}: ${line(all)}`);
console.log(`  last ${RECENT_DAYS} days: ${line(recent)}`);
for (const r of all.rows.slice(-15)) {
  const heard = r.leadDays == null ? "nothing before the vote" : `heard ${r.leadDays}d ahead (${r.via})`;
  const dated = r.datedLeadDays == null ? "no date" : `date ${r.datedLeadDays}d ahead`;
  console.log(`  ${r.dated ? "✓" : r.heard ? "~" : "·"} ${r.vote_date} ${r.locality}${r.state ? `, ${r.state}` : ""}: ${heard}; ${dated}`);
}

if (!DRY) {
  await sb.from("scraper_runs").insert({
    source: "score_before_the_vote",
    started_at: new Date(t0).toISOString(),
    finished_at: new Date().toISOString(),
    status: "success",
    rows_added: all.dated,
    rows_updated: all.total,
    notes: `Local bans, members told 3+ days before the vote. Since ${SINCE}: ${line(all)}. Last ${RECENT_DAYS} days: ${line(recent)}.`,
  }).then(() => {}, () => {});
}
process.exit(0);
