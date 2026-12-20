// A copy of bill rows and everything that points at them, written before a
// script merges or rewrites them, so the change can be undone by hand.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** private/ is gitignored: these files can hold members' subscriptions. */
export const BILL_BACKUP_DIR = join("private", "bill-twin-backups");

const REFS = ["campaigns", "news_items", "policy_alerts", "call_sessions", "campaign_shares", "bill_subscriptions",
  "bill_research_alignment", "bill_cluster_members", "bill_sponsors", "bill_stakeholders", "bill_actions", "bill_votes"];

async function allRows(sb, table, column, ids) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from(table).select("*").in(column, ids).order("id").range(from, from + 999);
    if (error) throw new Error(`backup ${table}: ${error.message}`);
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

/** The rows of `bills` with these ids, and every row that names them. */
export async function snapshotBills(sb, ids) {
  const { data, error } = await sb.from("bills").select("*").in("id", ids);
  if (error) throw new Error(`backup bills: ${error.message}`);
  if (data.length !== ids.length) throw new Error(`backup bills: ${data.length} of ${ids.length} rows found`);
  const out = { bills: data };
  for (const t of REFS) out[t] = await allRows(sb, t, "bill_id", ids);
  const voteIds = out.bill_votes.map((v) => v.id);
  out.bill_vote_members = voteIds.length ? await allRows(sb, "bill_vote_members", "bill_vote_id", voteIds) : [];
  return out;
}

/** A growing backup file: add() rewrites it, so a crash loses nothing done so far. */
export function backupFile(name, dir = BILL_BACKUP_DIR) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${name}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  const entries = [];
  return { file, add(entry) { entries.push(entry); writeFileSync(file, JSON.stringify(entries)); } };
}
