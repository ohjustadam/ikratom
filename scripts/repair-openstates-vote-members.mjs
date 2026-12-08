#!/usr/bin/env node
/**
 * repair-openstates-vote-members.mjs — undo the stapled OpenStates roll calls.
 *
 * Until 2026-12-08 every OpenStates vote with an empty identifier was stored
 * with a NULL synthetic roll-call id (lib/openstates-votes.mjs explains why).
 * On a bill with several votes, all their members were written onto ONE row:
 * LA SB 154's House final passage showed Rep. Egan voting "yes, yes, other"
 * when its own vote list says he did not vote. Members read those rows on
 * every legislator page.
 *
 * For each OpenStates roll call this:
 *   1. gives it the synthetic id the fixed sync would compute (from its own
 *      stored vote, raw_json), so the next sync run updates it instead of
 *      adding a duplicate;
 *   2. rebuilds its members from its own vote list when they are stapled
 *      (more member rows than voters, or one legislator counted twice), when
 *      it has none (they were stapled onto a sibling: LA SB 154's Senate
 *      passage and both House amendment votes), or when matching by
 *      OpenStates person id places more voters than the stored rows. Identity:
 *      the person id, then the full name, then the name the stored rows
 *      already linked (lib/openstates-votes.mjs voterResolver).
 *
 * Everything comes from the vote lists already stored, so no OpenStates call
 * is spent (its 250/day was used up when this ran on 2026-12-08).
 *
 * Dry run by default. --apply writes a backup of every row it changes first.
 *
 *   node --env-file=.env.local scripts/repair-openstates-vote-members.mjs
 *   node --env-file=.env.local scripts/repair-openstates-vote-members.mjs --apply
 */
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { synthesizeRollCallId, openStatesVoteKey, isStapled, memberRowsFor, nameMapFromRows, voterResolver } from "./lib/openstates-votes.mjs";

const APPLY = process.argv.includes("--apply");
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

async function pageAll(build) {
  const out = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await build().range(from, from + 499);
    if (error) throw new Error(error.message);
    out.push(...data);
    if (data.length < 500) return out;
  }
}

const votes = await pageAll(() => sb.from("bill_votes")
  .select("id, bill_id, legiscan_roll_call_id, raw_json, created_at, bills(state, bill_number)")
  .eq("source", "openstates").order("created_at"));
console.log(`OpenStates roll calls: ${votes.length}${APPLY ? "" : " (dry run)"}`);

const members = votes.length === 0 ? [] : await pageAll(() => sb.from("bill_vote_members")
  .select("id, bill_vote_id, legislator_id, legiscan_people_id, legislator_name, vote_text, vote_value, created_at")
  .in("bill_vote_id", votes.map((v) => v.id)).is("legiscan_people_id", null).order("id"));
const byVote = new Map();
for (const m of members) (byVote.get(m.bill_vote_id) ?? byVote.set(m.bill_vote_id, []).get(m.bill_vote_id)).push(m);

// The state's legislators the way the sync matches them: OpenStates person id
// (former members included), then full name (members in office).
const legsByState = new Map();
async function stateLegs(state) {
  if (!legsByState.has(state)) {
    const legs = await pageAll(() => sb.from("legislators").select("id, full_name, active, openstates_id").eq("state", state).in("level", ["state", "federal"]).order("id"));
    const byOcd = new Map();
    const byName = new Map();
    for (const l of legs) {
      if (l.openstates_id) byOcd.set(l.openstates_id, l.id);
      if (l.active) byName.set(String(l.full_name ?? "").trim().toLowerCase(), l.id);
    }
    legsByState.set(state, { byOcd, byName });
  }
  return legsByState.get(state);
}
const linkedCount = (rows) => rows.filter((r) => r.legislator_id).length;

const keyed = new Map(); // bill_id|rcId → vote id, to refuse a key two rows would share
const plan = [];
for (const v of votes) {
  const raw = v.raw_json ?? {};
  const rawVotes = Array.isArray(raw.votes) ? raw.votes : [];
  const rcId = synthesizeRollCallId(openStatesVoteKey(raw, { id: v.bill_id }));
  const k = `${v.bill_id}|${rcId}`;
  const clash = keyed.get(k);
  if (!clash) keyed.set(k, v.id);
  const rows = byVote.get(v.id) ?? [];
  const setKey = v.legiscan_roll_call_id == null && rcId != null && !clash;
  // Rebuild from the roll call's own vote list when its rows are stapled,
  // when it has none (its members were stapled onto a sibling), or when the
  // person-id match places more voters than the stored rows do.
  let rebuilt = null;
  let why = "";
  if (rawVotes.length > 0) {
    const { byOcd, byName } = await stateLegs(v.bills?.state);
    const candidate = memberRowsFor(rawVotes, v.id, voterResolver({ byOcd, byName, kept: nameMapFromRows(rows) }));
    if (isStapled(rawVotes, rows)) why = "stapled";
    else if (rows.length === 0) why = "empty";
    else if (linkedCount(candidate) > linkedCount(rows)) why = "relinked";
    if (why) rebuilt = candidate;
  } else if (rows.length > 0) {
    // No vote list of its own, yet it holds members: they can only be copies
    // stapled on from its siblings (AZ HB 2415: 90 rows that are the 30 + 60
    // of its two passage votes). They go; the siblings keep the real ones.
    why = "orphaned copies";
    rebuilt = [];
  }
  if (!rebuilt && !setKey) continue;
  plan.push({ v, rcId, setKey, clash, rows, rebuilt });
  const label = `${v.bills?.state ?? "?"} ${v.bills?.bill_number ?? "?"} ${String(raw.motion_text ?? "").slice(0, 40)} (${raw.start_date ?? "?"})`;
  console.log(`  ${v.id.slice(0, 8)} ${label}: ${setKey ? `id ${rcId}` : clash ? `id CLASHES with ${clash.slice(0, 8)}, left null` : "id ok"}${rebuilt ? ` · ${why}: members ${rows.length} (${linkedCount(rows)} placed) → ${rebuilt.length} (${linkedCount(rebuilt)} placed)` : ""}`);
}

const rebuiltPlans = plan.filter((p) => p.rebuilt);
console.log(`\n${plan.filter((p) => p.setKey).length} roll call(s) get their id, ${rebuiltPlans.length} get their members rebuilt.`);
if (!APPLY) { console.log("Dry run: nothing written. Re-run with --apply."); process.exit(0); }
if (plan.length === 0) process.exit(0);

const dir = process.env.VOTE_BACKUP_DIR ?? "private/vote-backups";
fs.mkdirSync(dir, { recursive: true });
const backup = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}-openstates-votes.json`);
fs.writeFileSync(backup, JSON.stringify({
  at: new Date().toISOString(),
  votes: plan.map((p) => ({ id: p.v.id, legiscan_roll_call_id: p.v.legiscan_roll_call_id })),
  members: rebuiltPlans.flatMap((p) => p.rows),
}, null, 1));
console.log(`backup: ${backup}`);

for (const p of plan) {
  if (p.rebuilt) {
    const { error: dErr } = await sb.from("bill_vote_members").delete().eq("bill_vote_id", p.v.id).is("legiscan_people_id", null);
    if (dErr) throw new Error(`delete ${p.v.id}: ${dErr.message}`);
    if (p.rebuilt.length) {
      const { data: ins, error: iErr } = await sb.from("bill_vote_members").insert(p.rebuilt).select("id");
      if (iErr || ins?.length !== p.rebuilt.length) throw new Error(`insert ${p.v.id}: ${iErr?.message ?? `${ins?.length} of ${p.rebuilt.length} rows`} (restore from ${backup})`);
    }
  }
  if (p.setKey) {
    const { data: up, error: uErr } = await sb.from("bill_votes").update({ legiscan_roll_call_id: p.rcId }).eq("id", p.v.id).select("id");
    if (uErr || up?.length !== 1) throw new Error(`key ${p.v.id}: ${uErr?.message ?? "no row"}`);
  }
}

// Prove it: no OpenStates roll call still counts a legislator twice.
const after = await pageAll(() => sb.from("bill_vote_members").select("bill_vote_id, legislator_id")
  .in("bill_vote_id", rebuiltPlans.map((p) => p.v.id)).not("legislator_id", "is", null).order("id"));
const seen = new Set();
let doubled = 0;
for (const m of after) { const k = `${m.bill_vote_id}|${m.legislator_id}`; if (seen.has(k)) doubled++; seen.add(k); }
console.log(`after: ${doubled} doubled legislator vote(s) left, ${after.length} placed member votes on the rebuilt roll calls.`);
process.exit(doubled ? 1 : 0);
