#!/usr/bin/env node
/**
 * Fold twin bill rows (one bill stored under two session labels) into one.
 *
 * Read scripts/lib/bill-twins.mjs for why twins exist and which pairs are safe.
 * Dry run by default: prints every twin group, the planned merges and the held
 * pairs with the reason. --apply writes a JSON backup of both rows and every row
 * that points at them, then calls merge_bill_twin(keep, drop) (migration 0350)
 * for each pair, one transaction per pair.
 *
 *   node --env-file=.env.local scripts/merge-bill-twins.mjs
 *   node --env-file=.env.local scripts/merge-bill-twins.mjs --only NJ:S2271,NJ:A1203 --apply --backup-dir ../private/bill-twin-backups
 *   node --env-file=.env.local scripts/merge-bill-twins.mjs --state NJ --apply
 *
 * Held pairs (both rows from LegiScan, titles that differ, a final status the
 * rows disagree on) are listed for a person and never merged here.
 */

import { createClient } from "@supabase/supabase-js";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { normBillNumber } from "./lib/bill-session.mjs";
import { findTwinGroups, planTwinMerge, sessionsByState } from "./lib/bill-twins.mjs";

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const APPLY = flag("--apply");
const ONLY = new Set((opt("--only") ?? "").split(",").map((s) => s.trim()).filter(Boolean).map((s) => {
  const [st, num] = s.split(":");
  return `${st.toUpperCase()}::${normBillNumber(num)}`;
}));
const STATE = opt("--state")?.toUpperCase() ?? null;
const BACKUP_DIR = opt("--backup-dir") ?? join("private", "bill-twin-backups");

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

async function all(table, cols, scope = (q) => q) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await scope(sb.from(table).select(cols)).order("id").range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out;
}

const REFS = ["campaigns", "news_items", "policy_alerts", "call_sessions", "campaign_shares", "bill_subscriptions",
  "bill_research_alignment", "bill_cluster_members", "bill_sponsors", "bill_stakeholders", "bill_actions", "bill_votes"];

/** Both rows and everything pointing at them, so a merge can be undone by hand. */
async function snapshot(ids) {
  const out = { bills: (await sb.from("bills").select("*").in("id", ids)).data ?? [] };
  for (const t of REFS) {
    const { data, error } = await sb.from(t).select("*").in("bill_id", ids);
    if (error) throw new Error(`backup ${t}: ${error.message}`);
    out[t] = data ?? [];
  }
  const voteIds = out.bill_votes.map((v) => v.id);
  out.bill_vote_members = voteIds.length ? await all("bill_vote_members", "*", (q) => q.in("bill_vote_id", voteIds)) : [];
  return out;
}

const bills = await all("bills", "id, state, bill_number, session_id, scope, status, active, legiscan_bill_id, last_action_at, title",
  (q) => (STATE ? q.eq("state", STATE) : q).in("scope", ["state", "federal"]));
const groups = findTwinGroups(bills, sessionsByState(await all("legislative_sessions", "id, state, legiscan_session_id, session_name, year_start, year_end, special")))
  .filter((g) => !ONLY.size || ONLY.has(g.key.split("::").slice(0, 2).join("::")));

const plans = groups.map((g) => ({ key: g.key, ...planTwinMerge(g) }));
const merges = plans.filter((p) => p.keep);
const held = plans.filter((p) => p.hold);
console.log(`${groups.length} twin group(s): ${merges.length} safe to merge, ${held.length} held.`);
const reasons = {};
for (const h of held) reasons[h.hold] = (reasons[h.hold] ?? 0) + 1;
for (const [r, n] of Object.entries(reasons)) console.log(`  held — ${r}: ${n}`);
for (const h of held.slice(0, 40)) console.log(`    ${h.key}  (${h.hold})`);

if (!APPLY) {
  for (const m of merges.slice(0, 20)) console.log(`  would merge ${m.key}: keep ${m.keep.id} (${m.keep.session_id}, ${m.keep.status}) ← drop ${m.drop.id} (${m.drop.session_id}, ${m.drop.status})`);
  console.log("Dry run. Re-run with --apply to merge.");
  process.exit(0);
}

mkdirSync(BACKUP_DIR, { recursive: true });
const file = join(BACKUP_DIR, `bill-twins-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
const backup = [];
let merged = 0, failed = 0;
for (const m of merges) {
  try {
    backup.push({ key: m.key, keep: m.keep.id, drop: m.drop.id, rows: await snapshot([m.keep.id, m.drop.id]) });
    writeFileSync(file, JSON.stringify(backup));
    const { data, error } = await sb.rpc("merge_bill_twin", { p_keep: m.keep.id, p_drop: m.drop.id });
    if (error) throw new Error(error.message);
    merged++;
    const moved = Object.entries(data ?? {}).filter(([k, v]) => typeof v === "number" && v > 0).map(([k, v]) => `${k} ${v}`).join(", ");
    console.log(`  ✓ ${m.key}${moved ? ` — moved ${moved}` : ""}`);
  } catch (e) {
    failed++;
    console.log(`  ✗ ${m.key}: ${e.message}`);
  }
}
console.log(`Merged ${merged}, failed ${failed}. Backup: ${file}`);
process.exit(failed ? 1 : 0);
