#!/usr/bin/env node
/**
 * repair-successor-vote-links.mjs — take a predecessor's votes off the
 * successor who holds the same seat and surname.
 *
 * WHY (2026-12-08): the roll-call matcher tied a LegiScan person to "the same
 * surname in the same seat", and then saved that person id on our legislator.
 * A successor can share both: TX House 139 went from Jarvis Johnson to
 * Charlene Ward Johnson, OR Senate 2 from Art to Noah Robinson, CA Assembly 58
 * from Sabrina to Clarissa Cervantes. Their predecessors' votes showed on
 * their pages as their own. lib/legiscan-people.mjs now also needs the given
 * name to fit; this clears what was already stored.
 *
 * A vote is flagged when it was cast more than 30 days before the official's
 * term began AND its voter's first name does not fit the official's (neither
 * the same name nor initial). Either alone is normal: a term date can mark
 * only the latest term. A flagged vote is taken off only when LegiScan's own
 * record of that voter (getPerson: first, middle, nickname) does not fit the
 * official's name either, so William "Bill" Stanley keeps his votes. Where
 * every vote under a stored LegiScan id is taken off, the id is cleared from
 * the legislator too, so the sync stops re-linking it.
 *
 * Dry run by default. --apply writes a backup first (VOTE_BACKUP_DIR or
 * private/vote-backups).
 *
 *   node --env-file=.env.local scripts/repair-successor-vote-links.mjs [--apply]
 */
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { predatesTerm, firstNameFits } from "./lib/successor-votes.mjs";
import { givenNameFits } from "./lib/legiscan-people.mjs";
import { createLegiscanClient } from "./lib/legiscan-budget.mjs";

const APPLY = process.argv.includes("--apply");
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const legiscan = process.env.LEGISCAN_API_KEY ? createLegiscanClient(process.env.LEGISCAN_API_KEY, { maxCalls: 200 }) : null;
const personCache = new Map();
/** LegiScan's own record of a person (first, middle and nickname), or null. */
async function person(pid) {
  if (!legiscan || pid == null) return null;
  if (!personCache.has(pid)) {
    const p = await legiscan.call("getPerson", { id: pid }).then((d) => d.person ?? null).catch(() => null);
    personCache.set(pid, p);
  }
  return personCache.get(pid);
}

async function pageAll(build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

const legs = new Map((await pageAll(() => sb.from("legislators")
  .select("id, full_name, state, legiscan_people_id, term_start_date").order("id"))).map((l) => [l.id, l]));
const rows = await pageAll(() => sb.from("bill_vote_members")
  .select("id, legislator_id, legiscan_people_id, legislator_name, bill_votes!inner(vote_date)")
  .not("legislator_id", "is", null).order("id"));

const off = [];
const keptPid = new Set(); // "legId|pid" with at least one vote that stays
for (const r of rows) {
  const l = legs.get(r.legislator_id);
  if (!l) continue;
  const date = r.bill_votes?.vote_date ?? null;
  // The cheap tests flag it; LegiScan's record of the voter decides, since a
  // nickname or middle name (William "Bill" Stanley, James "Will" Morefield)
  // fails an initial check. A vote with no LegiScan person is left alone.
  let wrong = false;
  if (predatesTerm(date, l.term_start_date) && !firstNameFits(r.legislator_name, l.full_name)) {
    const p = await person(r.legiscan_people_id);
    wrong = Boolean(p) && !givenNameFits(p, l.full_name);
  }
  if (wrong) off.push({ r, l, date });
  else if (r.legiscan_people_id != null) keptPid.add(`${l.id}|${r.legiscan_people_id}`);
}
if (legiscan) console.log(`LegiScan person records read: ${legiscan.calls}`);
else console.log("LEGISCAN_API_KEY not set: nothing can be confirmed, so nothing is taken off.");

const byLeg = new Map();
for (const x of off) (byLeg.get(x.l.id) ?? byLeg.set(x.l.id, []).get(x.l.id)).push(x);
const clearPid = [];
for (const [id, xs] of byLeg) {
  const l = legs.get(id);
  const names = [...new Set(xs.map((x) => x.r.legislator_name))].join(", ");
  const dates = xs.map((x) => x.date).sort();
  const clears = l.legiscan_people_id != null && xs.some((x) => x.r.legiscan_people_id === l.legiscan_people_id) && !keptPid.has(`${id}|${l.legiscan_people_id}`);
  if (clears) clearPid.push(l);
  console.log(`  ${l.state} ${l.full_name} (term from ${l.term_start_date}): ${xs.length} vote(s) by ${names}, ${dates[0]}..${dates[dates.length - 1]}${clears ? ` · clears LegiScan id ${l.legiscan_people_id}` : ""}`);
}
console.log(`\n${off.length} vote(s) off ${byLeg.size} official(s); ${clearPid.length} stored LegiScan id(s) cleared.${APPLY ? "" : " Dry run: nothing written."}`);
if (!APPLY || off.length === 0) process.exit(0);

const dir = process.env.VOTE_BACKUP_DIR ?? "private/vote-backups";
fs.mkdirSync(dir, { recursive: true });
const backup = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}-successor-links.json`);
fs.writeFileSync(backup, JSON.stringify({
  at: new Date().toISOString(),
  members: off.map((x) => ({ id: x.r.id, legislator_id: x.l.id })),
  legislators: clearPid.map((l) => ({ id: l.id, legiscan_people_id: l.legiscan_people_id })),
}, null, 1));
console.log(`backup: ${backup}`);

const ids = off.map((x) => x.r.id);
for (let i = 0; i < ids.length; i += 100) {
  const { data, error } = await sb.from("bill_vote_members").update({ legislator_id: null }).in("id", ids.slice(i, i + 100)).select("id");
  if (error || data.length !== ids.slice(i, i + 100).length) throw new Error(`unlink: ${error?.message ?? `${data.length} rows`} (restore from ${backup})`);
}
for (const l of clearPid) {
  const { error } = await sb.from("legislators").update({ legiscan_people_id: null }).eq("id", l.id).eq("legiscan_people_id", l.legiscan_people_id);
  if (error) throw new Error(`clear ${l.id}: ${error.message} (restore from ${backup})`);
}
console.log(`done: ${ids.length} vote(s) unlinked, ${clearPid.length} id(s) cleared.`);
