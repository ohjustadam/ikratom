#!/usr/bin/env node
/**
 * check-data-invariants.mjs — count contradictions in production data, daily.
 *
 * READ-ONLY on the data: it never fixes a row. It reports, so a person (or a
 * focused fix) decides. The only write is its own scraper_runs row, whose
 * notes hold today's counts; a count higher than the last run's pages the
 * owner once, so a steady backlog never nags.
 *
 * The counters (scripts/lib/data-invariants.mjs):
 *   - bills marked dead/failed/vetoed whose last action says enacted, and the reverse
 *   - roll-call votes credited to an official whose term began 30+ days later
 *     (unless LegiScan says it is the same person)
 *   - active campaigns past their end date
 *   - alerts about another state's bill
 *   - states an admin marked legal/KCPA/protected whose derived leaf status says banned
 *   - officials whose district-numbered inbox names another district (VA Sen. Rouse, 2026-12-11)
 *   - bills stored twice in one session under two labels (NJ S 2271, 2026-12-11)
 *   - roll calls from a year outside their bill's session (MS HB 1121, 2026-12-19)
 *
 * Health check 2026-12-08: fixes had grown to 50-60% of merges, mostly data
 * accuracy. This makes the accuracy debt a number that is watched.
 *
 *   node --env-file=.env.local scripts/check-data-invariants.mjs            # count, log, page on a rise
 *   node --env-file=.env.local scripts/check-data-invariants.mjs --dry-run  # count and print only
 */
import { createClient } from "@supabase/supabase-js";
import { runWithLogging } from "./lib/scraper-run.mjs";
import { alertOwner } from "./lib/owner-alert.mjs";
import { TERMINAL_STATUSES } from "./lib/bill-status.mjs";
import {
  INVARIANTS, alertsOnWrongStateBill, billStatusContradictions, campaignsPastEnd, districtEmailMismatches, leafDerivedBannedAgainstAdmin, risenCounts, votesBeforeTerm, votesOutsideSession,
} from "./lib/data-invariants.mjs";
import { findTwinGroups, sessionsByState } from "./lib/bill-twins.mjs";

const SOURCE = "check_data_invariants";
const DRY = process.argv.includes("--dry-run");
const DAY = 86_400_000;

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) { console.error("check-data-invariants: Supabase env missing"); process.exit(1); }
const sb = createClient(url, key, { auth: { persistSession: false } });

/** PostgREST returns at most 1000 rows a request; page until a short page. */
async function fetchAll(build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}
const one = (v) => (Array.isArray(v) ? v[0] ?? null : v);

async function count() {
  const bills = await fetchAll(() => sb.from("bills")
    .select("id, state, bill_number, status, last_action")
    .in("status", [...TERMINAL_STATUSES]).order("id"));
  const { deadButEnacted, enactedButFailed } = billStatusContradictions(bills);

  // Only officials whose term began after the earliest vote can hold a vote
  // from before their term, so only their rows leave the database.
  const { data: first, error: e1 } = await sb.from("bill_votes").select("vote_date")
    .not("vote_date", "is", null).order("vote_date").limit(1);
  if (e1) throw new Error(e1.message);
  let early = [];
  if (first?.[0]?.vote_date) {
    const cutoff = new Date(Date.parse(first[0].vote_date) + 30 * DAY).toISOString().slice(0, 10);
    const members = await fetchAll(() => sb.from("bill_vote_members")
      .select("id, legislator_name, legiscan_people_id, bill_votes!inner(vote_date), legislators!inner(full_name, state, term_start_date, legiscan_people_id)")
      .gt("legislators.term_start_date", cutoff).order("id"));
    early = votesBeforeTerm(members.map((m) => ({
      id: m.id,
      name: one(m.legislators)?.full_name ?? m.legislator_name,
      state: one(m.legislators)?.state,
      vote_date: one(m.bill_votes)?.vote_date,
      term_start_date: one(m.legislators)?.term_start_date,
      vote_people_id: m.legiscan_people_id,
      legislator_people_id: one(m.legislators)?.legiscan_people_id,
    })));
  }

  const { data: campaigns, error: e2 } = await sb.from("campaigns")
    .select("id, slug, state, active, is_standing, ends_at")
    .eq("active", true).lt("ends_at", new Date().toISOString());
  if (e2) throw new Error(e2.message);
  const pastEnd = campaignsPastEnd(campaigns ?? []);

  // A rejected alert is never shown, so it doesn't count.
  const alerts = await fetchAll(() => sb.from("policy_alerts")
    .select("id, title, locality, moderation_status, bills!inner(state, bill_number)")
    .not("bill_id", "is", null).neq("moderation_status", "rejected").order("id"));
  const wrongState = alertsOnWrongStateBill(alerts.map((a) => ({
    id: a.id, title: a.title, locality: a.locality, bill_state: one(a.bills)?.state, bill_number: one(a.bills)?.bill_number,
  })));

  const { data: states, error: e3 } = await sb.from("state_status").select("state, admin_leaf_status, derived_leaf_status");
  if (e3) throw new Error(e3.message);
  const leafVsAdmin = leafDerivedBannedAgainstAdmin(states ?? []);

  // Only addresses with a number before the @ can name a district.
  const numbered = await fetchAll(() => sb.from("legislators")
    .select("id, full_name, state, district, email").eq("active", true)
    .filter("email", "imatch", "^[a-z._-]*[0-9]{1,3}@").order("id"));
  const wrongInbox = districtEmailMismatches(numbered);

  const stateBills = await fetchAll(() => sb.from("bills")
    .select("id, state, bill_number, session_id, scope, last_action_at").in("scope", ["state", "federal"]).order("id"));
  const sessions = await fetchAll(() => sb.from("legislative_sessions")
    .select("id, state, legiscan_session_id, session_name, year_start, year_end, special").order("id"));
  const twins = findTwinGroups(stateBills, sessionsByState(sessions));
  const rollCalls = await fetchAll(() => sb.from("bill_votes").select("id, bill_id, vote_date").order("id"));
  const strayVotes = votesOutsideSession(rollCalls, stateBills, sessionsByState(sessions));
  const billById = new Map(stateBills.map((b) => [b.id, b]));

  const counts = {
    bill_dead_but_enacted: deadButEnacted.length,
    bill_enacted_but_failed: enactedButFailed.length,
    vote_before_term: early.length,
    campaign_past_end: pastEnd.length,
    alert_bill_wrong_state: wrongState.length,
    leaf_derived_banned_vs_admin: leafVsAdmin.length,
    legislator_email_wrong_district: wrongInbox.length,
    bill_twin_pairs: twins.length,
    vote_outside_session: strayVotes.length,
  };
  const bill = (b) => `${b.state} ${b.bill_number} (${b.status}: ${String(b.last_action ?? "").slice(0, 60)})`;
  const samples = {
    bill_dead_but_enacted: deadButEnacted.slice(0, 5).map(bill),
    bill_enacted_but_failed: enactedButFailed.slice(0, 5).map(bill),
    vote_before_term: early.slice(0, 5).map((v) => `${v.name} ${v.state ?? ""}: vote ${v.vote_date}, term from ${v.term_start_date}`),
    campaign_past_end: pastEnd.slice(0, 5).map((c) => `${c.slug} (ended ${String(c.ends_at).slice(0, 10)})`),
    alert_bill_wrong_state: wrongState.slice(0, 5).map((a) => `${a.locality} alert on ${a.bill_state} ${a.bill_number}: ${String(a.title ?? "").slice(0, 60)}`),
    leaf_derived_banned_vs_admin: leafVsAdmin.slice(0, 10).map((r) => `${r.state}: admin ${r.admin_leaf_status}, derived banned`),
    legislator_email_wrong_district: wrongInbox.slice(0, 10).map((l) => `${l.full_name} ${l.state}-${l.district}: ${l.email}`),
    vote_outside_session: [...new Set(strayVotes.map((v) => `${billById.get(v.bill_id).state} ${billById.get(v.bill_id).bill_number} (${billById.get(v.bill_id).session_id}): vote ${String(v.vote_date).slice(0, 4)}`))].slice(0, 8),
    bill_twin_pairs: twins.slice(0, 5).map((g) => `${g.rows[0].state} ${g.rows[0].bill_number}: session labels ${g.rows.map((r) => r.session_id).join(" / ")}`),
  };
  return { counts, samples };
}

async function previousCounts() {
  const { data } = await sb.from("scraper_runs").select("notes")
    .eq("source", SOURCE).in("status", ["success", "empty"]).not("finished_at", "is", null)
    .order("started_at", { ascending: false }).limit(1);
  try { return JSON.parse(data?.[0]?.notes ?? "null")?.counts ?? null; } catch { return null; }
}

function report({ counts, samples }, risen = []) {
  const lines = [];
  for (const [k, n] of Object.entries(counts)) {
    lines.push(`${risen.includes(k) ? "▲ " : ""}${n}  ${INVARIANTS[k]}`);
    for (const s of samples[k] ?? []) lines.push(`      ${s}`);
  }
  return lines.join("\n");
}

if (DRY) {
  const result = await count();
  console.log(`check-data-invariants [dry run]\n${report(result)}`);
} else {
  const prev = await previousCounts();
  await runWithLogging({ source: SOURCE, supabase: sb }, async () => {
    const result = await count();
    const risen = risenCounts(prev, result.counts);
    const text = report(result, risen);
    console.log(`check-data-invariants\n${text}`);
    if (risen.length) {
      const r = await alertOwner({
        title: `Data contradictions rose: ${risen.map((k) => `${k} ${prev?.[k] ?? 0}->${result.counts[k]}`).join(", ")}`,
        body: `Read-only daily check (scripts/check-data-invariants.mjs). Nothing was changed.\n\n${text}`,
        priority: "normal",
        tags: ["mag"],
        sb,
      });
      console.log(`  paged the owner: ${JSON.stringify(r)}`);
    }
    const total = Object.values(result.counts).reduce((a, b) => a + b, 0);
    // The next run parses these notes for its baseline, so they must stay
    // whole JSON: drop the samples rather than cut the string.
    let notes = JSON.stringify({ counts: result.counts, risen, samples: result.samples });
    if (notes.length > 4000) notes = JSON.stringify({ counts: result.counts, risen });
    return { rowsAdded: total, notes };
  });
}
