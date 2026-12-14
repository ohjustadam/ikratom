#!/usr/bin/env node
/**
 * sync-legiscan-datasets.mjs — bulk bill backfill from LegiScan DATASETS.
 *
 * The heal for incomplete/stale bill data. Instead of per-bill API calls
 * (quota-burning, and our old sync only REFRESHED known bills — never
 * discovered missing ones), this pulls an ENTIRE state-session as one ZIP
 * (getDatasetList → getDataset), unzips it (lib/zip-entries.mjs), and ingests every
 * KRATOM-relevant bill with its FULL action timeline — fixing both the
 * "missing bills" holes (OK KCPA etc.) and the "just introduced / no
 * tracker" gap (we had zero bill_actions rows because the LegiScan key was
 * empty and that was our only timeline source).
 *
 * Discovery + freshness + session hygiene in one pass:
 *   - DISCOVERS bills (inserts ones we never had), keyed by legiscan_bill_id
 *     (globally unique per session → multi-session safe, no migration).
 *   - Captures status (LEGISCAN_STATUS_MAP in lib/bill-status.mjs), last_action/last_action_at, session_id,
 *     source_url, committee, and the full history → bill_actions.
 *   - SESSION HYGIENE: active=true only for the state's CURRENT session or
 *     enacted laws; older non-enacted bills (e.g. CA AB 2365, 2023-24) →
 *     active=false. Fixes "dead bill shown active".
 *   - kratom_relevance defaults to 'neutral' on NEW bills (classify-bill-
 *     substance.mjs refines to anti/pro after); NEVER overwrites an existing
 *     bill's curated relevance/title/summary — only freshness fields.
 *
 * Run on the BOX (bulk download + unzip). LegiScan free tier 30k/mo.
 *   node --env-file=.env.local scripts/sync-legiscan-datasets.mjs --state CA --dry-run
 *   node --env-file=.env.local scripts/sync-legiscan-datasets.mjs --state OK --since 2019
 *   node --env-file=.env.local scripts/sync-legiscan-datasets.mjs --all --since 2023
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { isTerminalStatus, promoteStatus, statusFromLegiscanStatus, terminalStatusFromAction } from "./lib/bill-status.mjs";
import { existingTwin } from "./lib/bill-twins.mjs";
import { US_STATE_CODES } from "./lib/us-states.mjs";
import { zipEntries } from "./lib/zip-entries.mjs";

const KEY = process.env.LEGISCAN_API_KEY;
if (!KEY) { console.log("sync-legiscan-datasets: LEGISCAN_API_KEY empty — nothing to do."); process.exit(0); }

const args = process.argv.slice(2);
const arg = (f) => { const i = args.indexOf(f); const v = args[i + 1]; return i >= 0 && v && !v.startsWith("--") ? v : null; };
const num = (v, d) => { const n = parseInt(v ?? "", 10); return Number.isFinite(n) ? n : d; };
const STATE = arg("--state");
const ALL = args.includes("--all");
const SINCE = num(arg("--since"), 2023);       // earliest session year_end to ingest
const DRY = args.includes("--dry-run");
if (!STATE && !ALL) { console.error("Usage: --state XX | --all  [--since YYYY] [--dry-run]"); process.exit(1); }

const KW = /\b(kratom|mitragyn|mitragyna speciosa|7-?hydroxy|7-?oh\b|hydroxymitragynine)\b/i;
const ALL_STATES = US_STATE_CODES;

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const t0 = Date.now();
// Set when LegiScan suspends dataset access. The run stops there: every
// further download is another strike, and repeats lengthen the suspension up
// to permanent (2026-12-14: a few test runs got a one-day suspension).
let suspended = null;
const api = async (params) => {
  const r = await fetch(`https://api.legiscan.com/?key=${KEY}&${params}`, { signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error(`LegiScan ${r.status}`);
  const j = await r.json();
  if (j?.status === "ERROR") {
    const msg = String(j.alert?.message ?? "LegiScan answered ERROR");
    if (/suspend/i.test(msg)) suspended = msg;
    throw new Error(msg.slice(0, 160));
  }
  return j;
};

// LegiScan's rule: never download a dataset whose session_id + dataset_hash
// you already have. A session whose hash matches legislative_sessions
// .dataset_hash (migration 0355) is skipped, and every download is kept here
// so a dry run and the real run after it cost one download, not two.
const CACHE_DIR = join(tmpdir(), "ikratom-legiscan-datasets");
async function datasetZip(ses) {
  const file = ses.dataset_hash ? join(CACHE_DIR, `${ses.session_id}-${ses.dataset_hash}.b64`) : null;
  if (file && existsSync(file)) return readFileSync(file, "utf8");
  const ds = await api(`op=getDataset&id=${ses.session_id}&access_key=${ses.access_key}`);
  if (file) { mkdirSync(CACHE_DIR, { recursive: true }); writeFileSync(file, ds.dataset.zip); }
  return ds.dataset.zip;
}

// Unzip a base64 dataset → array of parsed bill objects.
function unzipBills(b64) {
  const bills = [];
  for (const { data } of zipEntries(Buffer.from(b64, "base64"), (n) => /\/bill\/[^/]+\.json$/i.test(n))) {
    try {
      const j = JSON.parse(data.toString("utf8"));
      if (j?.bill) bills.push(j.bill);
    } catch { /* one unreadable file never stops a state */ }
  }
  return bills;
}

// LegiScan numbers are unspaced ("AB1088","HB1784"); the rest of the app +
// existing rows + campaign topic_keys use the SPACED form ("AB 1088"). Match
// that so we UPDATE existing rows instead of creating "AB1088" duplicates.
const normalizeBillNumber = (s) => {
  const t = String(s ?? "").replace(/\s+/g, "").toUpperCase();
  const m = t.match(/^([A-Z]+)(\d.*)$/);
  return m ? `${m[1]} ${m[2]}` : t;
};
const isKratom = (b) => KW.test(`${b.title ?? ""} ${b.description ?? ""} ${(b.subjects ?? []).map((s) => s.subject_name).join(" ")}`);
const latestHistory = (b) => (b.history ?? []).filter((h) => h.date).sort((a, c) => a.date.localeCompare(c.date)).slice(-1)[0] ?? null;

let totalBills = 0, inserted = 0, updated = 0, actionsUpserted = 0, deactivated = 0, errored = 0, skipped = 0, unchanged = 0;

async function ingestState(state) {
  const list = (await api(`op=getDatasetList&state=${state}`)).datasetlist ?? [];
  const sessions = list.filter((d) => (d.year_end ?? 0) >= SINCE).sort((a, b) => (b.year_end ?? 0) - (a.year_end ?? 0));
  if (!sessions.length) { console.log(`  ${state}: no sessions since ${SINCE}`); return; }
  const currentSessionId = sessions[0].session_id; // newest year_end = current
  // This state's rows, so a bill the OpenStates sweep filed under its own
  // session label ("222", "2025-2026") or spelling ("A 1203") is claimed, not
  // doubled. 57 of the 279 twin pairs merged on 2026-12-12 came from this run.
  const [{ data: stateRows }, { data: legSessions }] = await Promise.all([
    sb.from("bills").select("id, state, bill_number, session_id, active, status, legiscan_bill_id").eq("state", state).in("scope", ["state", "federal"]),
    sb.from("legislative_sessions").select("state, legiscan_session_id, session_name, year_start, year_end, special, dataset_hash").eq("state", state),
  ]);
  const ingestedHash = new Map((legSessions ?? []).map((r) => [Number(r.legiscan_session_id), r.dataset_hash]));
  console.log(`\n[${state}] ${sessions.length} session(s) since ${SINCE} (current=${currentSessionId})`);

  for (const ses of sessions) {
    if (ses.dataset_hash && ingestedHash.get(Number(ses.session_id)) === ses.dataset_hash) {
      console.log(`  session ${ses.session_id}: unchanged since it was last ingested, not downloaded`);
      unchanged++;
      continue;
    }
    let bills;
    try {
      bills = unzipBills(await datasetZip(ses));
    } catch (e) {
      console.log(`  ⚠ session ${ses.session_id}: ${e.message}`);
      errored++;
      if (suspended) return;
      continue;
    }
    const erroredBefore = errored;
    const kratom = bills.filter(isKratom);
    console.log(`  session ${ses.session_id} (${ses.session_name?.slice(0,30)}): ${bills.length} bills, ${kratom.length} kratom`);
    totalBills += bills.length;

    for (const b of kratom) {
      try {
        const last = latestHistory(b);
        // LegiScan's numeric code under-reports enactment (returns 4=Passed for
        // bills whose action says "became law"/"approved by governor"/"enacted").
        // Promote to the action-derived terminal state when the code is still
        // non-terminal, so this heal can't revert backfill-bill-status.mjs.
        const codeStatus = statusFromLegiscanStatus(b.status) ?? "introduced";
        const actionTerminal = terminalStatusFromAction(last?.action);
        const status = actionTerminal && !isTerminalStatus(codeStatus)
          ? actionTerminal
          : codeStatus;
        const isCurrent = ses.session_id === currentSessionId;
        const active = isCurrent || status === "enacted";
        const billNumber = normalizeBillNumber(b.bill_number);
        const sourceUrl = b.state_link || b.url || null;
        // `??` binds tighter than `?:`, so the old expression parsed as
        // `(name ?? pending_id) ? (name ?? null) : null` — the pending-id
        // branch was dead and a bare pending id yields no name anyway.
        const committee = b.committee?.name ?? null;

        // Match by legiscan_bill_id (canonical) → else claim an existing
        // OpenStates-created row (same state+number, no legiscan id yet) so we
        // UPDATE it rather than DUPLICATE. limit(1) avoids maybeSingle throwing.
        let existing = (await sb.from("bills").select("id, active, status").eq("legiscan_bill_id", b.bill_id).limit(1)).data?.[0] ?? null;
        if (!existing) {
          const twin = existingTwin({ state, bill_number: billNumber, session_id: String(ses.session_id) }, stateRows ?? [], legSessions ?? []);
          if (twin && twin.legiscan_bill_id == null) existing = twin;
        }
        if (!existing) {
          existing = (await sb.from("bills").select("id, active, status").eq("state", state).eq("bill_number", billNumber).is("legiscan_bill_id", null).limit(1)).data?.[0] ?? null;
        }
        // Cross-session collision: a (state, bill_number) row from a NEWER
        // session already exists (we process newest-first), and the schema's
        // bills_state_number_uniq forbids a second. Keep the newer one, skip
        // this older same-number bill (rare; logged so it's not silent).
        if (!existing) {
          const collide = (await sb.from("bills").select("id, session_id").eq("state", state).eq("bill_number", billNumber).limit(1)).data?.[0] ?? null;
          if (collide) { skipped++; console.log(`    ↷ skip ${billNumber} (number reused; kept newer session ${collide.session_id})`); continue; }
        }
        const freshness = {
          status, last_action: last?.action?.slice(0, 800) ?? null, last_action_at: last?.date ?? null,
          session_id: String(ses.session_id), source_url: sourceUrl, official_url: sourceUrl,
          legiscan_bill_id: b.bill_id, active, current_committee_name: committee, last_synced_at: new Date().toISOString(),
        };

        let billId = existing?.id;
        if (existing) {
          if (existing.active && !active) deactivated++;
          // Forward only: a dataset's code 1 must not undo committee progress
          // the row already shows (the NJ S 2271 flip, 2026-12-11).
          const patch = { ...freshness, status: promoteStatus(existing.status, status) };
          if (!DRY) await sb.from("bills").update(patch).eq("id", existing.id);
          updated++;
        } else {
          const row = { state, bill_number: billNumber, title: (b.title ?? "").slice(0, 500), summary: (b.description ?? "").slice(0, 4000), scope: "state", kratom_relevance: "neutral", relevance_confidence: 0, ...freshness };
          if (!DRY) {
            const { data: ins, error } = await sb.from("bills").insert(row).select("id").single();
            if (error) { console.log(`    ✗ insert ${billNumber}: ${error.message.slice(0,80)}`); errored++; continue; }
            billId = ins.id;
          }
          inserted++;
        }

        // Full timeline → bill_actions (the "no tracker" fix).
        if (billId && !DRY) {
          const actionRows = (b.history ?? []).filter((h) => h.date && h.action).map((h) => ({
            bill_id: billId, action_date: h.date, description: String(h.action).slice(0, 800),
            chamber: h.chamber === "S" ? "Senate" : h.chamber === "H" ? "House" : h.chamber ?? null,
            source: "legiscan_dataset", raw_json: h,
          }));
          if (actionRows.length) {
            const { data: ins2 } = await sb.from("bill_actions").upsert(actionRows, { onConflict: "bill_id,action_date,description", ignoreDuplicates: true }).select("id");
            actionsUpserted += ins2?.length ?? 0;
          }
        }
      } catch (e) { console.log(`    ✗ ${b.bill_number}: ${(e.message||"").slice(0,80)}`); errored++; }
    }
    // Record the hash only when every bill landed, so a failed bill is retried.
    if (!DRY && ses.dataset_hash && errored === erroredBefore) {
      const { data: marked } = await sb.from("legislative_sessions")
        .update({ dataset_hash: ses.dataset_hash, dataset_ingested_at: new Date().toISOString() })
        .eq("legiscan_session_id", ses.session_id).select("id");
      if (!marked?.length) console.log(`    (session ${ses.session_id} has no legislative_sessions row; only the local copy stops a re-download)`);
    }
    await new Promise((r) => setTimeout(r, 1200)); // gentle between sessions
  }
}

const states = ALL ? ALL_STATES : [STATE.toUpperCase()];
for (const s of states) {
  if (suspended) break;
  try { await ingestState(s); } catch (e) { console.log(`[${s}] FAILED: ${e.message}`); errored++; }
}
if (suspended) console.log(`\nSTOPPED: LegiScan suspended dataset downloads for this key. Run nothing until it lifts.\n  ${suspended}`);

console.log(`\nDone${DRY ? " [DRY]" : ""}. states=${states.length} scanned=${totalBills} | kratom: inserted=${inserted} updated=${updated} actions+=${actionsUpserted} deactivated=${deactivated} skipped=${skipped} unchanged=${unchanged} errored=${errored}`);
if (!DRY) {
  try {
    await sb.from("scraper_runs").insert({
      source: "legiscan_datasets", started_at: new Date(t0).toISOString(), finished_at: new Date().toISOString(),
      status: suspended || (errored > 0 && inserted + updated === 0) ? "fail" : "success",
      rows_added: inserted, rows_updated: updated,
      notes: `states=${states.length} inserted=${inserted} updated=${updated} actions=${actionsUpserted} deactivated=${deactivated} unchanged=${unchanged} errored=${errored} since=${SINCE}${suspended ? " SUSPENDED" : ""}`,
    });
  } catch { /* best-effort */ }
}
process.exit(suspended ? 1 : 0);
