#!/usr/bin/env node
/**
 * Read upcoming agendas of the places in `agenda_sources` (CivicPlus Agenda
 * Center, CivicClerk, PrimeGov) and file meetings with a kratom item on the docket.
 *
 * Structured clerk records and keyword matching only, no model: rows go in as
 * `open_agenda_scan`, which auto-approve-meetings may publish. A mention that is
 * not clearly a docket item (old minutes, a letter, an attachment) is filed below
 * the publish floor, for a person. When a clerk prints no hour the row is
 * "time TBA" and check-meeting-times.mjs fills it in later.
 *
 * An item the agenda itself puts off ("Table until next meeting") is not filed:
 * the owner gets one note and members are not told to turn up (lib/put-off.mjs).
 *
 * With --sites it walks towns' own websites instead (vendor "website"): every day
 * where kratom has come up in the last 120 days, once a week elsewhere. Those rows
 * go in as `town_site_scan`, and the document must name the place, the day and the
 * body before one may be published (agendaDoubt).
 *
 *   node --env-file=.env.local scripts/scan-open-agendas.mjs --dry-run
 *   node --env-file=.env.local scripts/scan-open-agendas.mjs --sites --dry-run --limit 20
 *   node --env-file=.env.local scripts/scan-open-agendas.mjs --place "Richfield, MN" --days 60
 */
import { createClient } from "@supabase/supabase-js";
import { sparks } from "./lib/hot-places-db.mjs";
import { buildMeetingRow, kratomItems, scanIsBroken, scanStatus } from "./lib/legistar-events.mjs";
import { fileMeeting, holdMeeting } from "./lib/meeting-file.mjs";
import { alreadyFollowed, findsNote, isNewFind } from "./lib/new-finds.mjs";
import { openReader, placeKey } from "./lib/open-agendas.mjs";
import { alertOwner } from "./lib/owner-alert.mjs";
import { putOffNote } from "./lib/put-off.mjs";

const args = process.argv.slice(2);
const arg = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };
const num = (f, d) => { const n = Number(arg(f)); return Number.isFinite(n) && n > 0 ? n : d; };
const DRY = args.includes("--dry-run"), PLACE = arg("--place"), SITES = args.includes("--sites");
const DAYS = num("--days", 45), MAX_MINUTES = num("--max-minutes", 30), MAX_EVENTS = num("--max-events", 30), LANES = SITES ? 32 : 8, GIVE_UP = 14;
const VIA = SITES ? "town_site_scan" : "open_agenda_scan", SITE_MS = 240_000, WEEK_MS = 6.5 * 86_400_000;
/** Below the publish floor on purpose: a mention, not a docket item. */
const CONF_MENTION = 0.6;

if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) { console.error("Missing Supabase env"); process.exit(1); }
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now(), overBudget = () => Date.now() - t0 > MAX_MINUTES * 60_000;

let sources = [];
for (let i = 0; ; i += 1000) {
  let q = sb.from("agenda_sources").select("id, state, locality, vendor, client, fail_count, last_ok_at, last_kratom_on").eq("status", "live").order("last_ok_at", { ascending: true, nullsFirst: true }).order("id").range(i, i + 999);
  q = SITES ? q.eq("vendor", "website") : q.neq("vendor", "website");
  if (PLACE) q = q.eq("locality", PLACE);
  const { data, error } = await q;
  if (error) { console.error(`agenda_sources: ${error.message}`); process.exit(1); }
  sources.push(...data);
  if (data.length < 1000) break;
}
if (SITES && sources.length && !PLACE) {
  const idOf = (p) => `${placeKey(p)}|${p.slice(-2)}`, hot = new Set((await sparks(sb)).map((s) => idOf(s.place)));
  const isHot = (s) => hot.has(idOf(s.locality)), all = sources.length;
  sources = [...sources.filter(isHot), ...sources.filter((s) => !isHot(s) && !(Date.parse(s.last_ok_at) > t0 - WEEK_MS))].slice(0, num("--limit", 1000));
  console.log(`${all} town websites on file, ${sources.length} due today`);
  if (!sources.length) process.exit(0);
}
if (!sources.length) { console.error(PLACE ? `No live source for ${PLACE}` : "agenda_sources is empty: run discover-agenda-sources.mjs"); process.exit(1); }

const today = new Date(t0 - 5 * 3600_000).toISOString().slice(0, 10); // the day in the US, not in UTC
const until = new Date(Date.parse(today) + DAYS * 86_400_000).toISOString().slice(0, 10);
console.log(`Reading ${sources.length} place(s), meetings ${today} → ${until}${DRY ? " [DRY RUN]" : ""}\n`);

const n = { events: 0, read: 0, failed: 0, noText: 0, notOut: 0, off: 0, hits: 0, mentions: 0, held: 0, filed: 0, updated: 0, known: 0, sighted: 0 };
const outcome = {}, finds = [], held = [];
let budgetHit = false;

async function scanPlace(s) {
  const reader = openReader(s.vendor, s.client, s.locality), began = Date.now();
  const list = await reader.meetings({ from: today, until, stop: () => overBudget() || Date.now() - began > SITE_MS });
  outcome[list.fail ?? "ok"] = (outcome[list.fail ?? "ok"] ?? 0) + 1;
  const now = new Date().toISOString();
  const before = s.last_kratom_on;
  let quote = null, filed = false;
  const seen = (on, url, words) => { if (!(s.last_kratom_on >= on)) { s.last_kratom_on = on; s.last_kratom_url = String(url).slice(0, 2000); quote = words; } };
  if (list.fail) {
    console.log(`  ✗ ${s.locality} (${s.vendor}): ${list.fail}`);
    if (!DRY) await sb.from("agenda_sources").update({ last_error: list.fail, fail_count: s.fail_count + 1, checked_at: now, ...(s.fail_count + 1 >= GIVE_UP ? { status: "off" } : {}) }).eq("id", s.id);
    return;
  }
  if (!DRY) await sb.from("agenda_sources").update({ last_ok_at: now, last_error: null, fail_count: 0, checked_at: now }).eq("id", s.id);
  if (list.sighting) { seen(list.sighting.on, list.sighting.url, list.sighting.quote); console.log(`  👀 ${s.locality}: kratom in a document of ${list.sighting.on} · ${list.sighting.url}`); }
  let read = 0;
  for (const e of list.data.slice(0, MAX_EVENTS)) {
    if (overBudget()) { budgetHit = true; break; }
    n.events++;
    if (e.EventOff) { n.off++; continue; }
    if (!e.doc) { n.notOut++; continue; }
    await sleep(reader.pause);
    const it = await reader.items(e);
    if (it.fail === "no-text") { n.noText++; continue; }
    if (it.fail) { n.failed++; continue; }
    if (it.off) { n.off++; continue; }
    n.read++; read++;
    const found = kratomItems(it.data), mentions = found.length ? [] : kratomItems(it.mentions);
    if (!found.length && !mentions.length) continue;
    seen(e.EventDate, e.EventAgendaFile ?? e.doc, (found[0] ?? mentions[0]).title);
    const row = buildMeetingRow(s, { ...e, EventTime: it.time ?? e.EventTime }, found.length ? found : mentions, reader.label, VIA);
    if (!row || (!row.time_tba && Date.parse(row.meeting_at) < Date.now())) continue;
    if (it.putOff) {
      const r = await holdMeeting(sb, row, it.putOff, { dry: DRY });
      n.held++; filed = true; // its own note below, not the "new find" one
      if (r.action === "flag" || (r.action === "held" && isNewFind({ before, on: e.EventDate }))) held.push({ place: s.locality, on: e.EventDate, url: e.EventAgendaFile ?? e.doc, words: it.putOff, live: r.live });
      console.log(`  ⏸ ${s.locality} · ${row.body_name} · ${e.EventDate} · put off: "${it.putOff}" · ${r.action}: ${r.error ?? r.why}`);
      continue;
    }
    row.format = "unknown";
    if (found.length) n.hits++;
    else { n.mentions++; row.ai_confidence = CONF_MENTION; row.kratom_relevance = "pending"; row.ai_notes = `${it.doubt ? `Kratom is in this file, but ${it.doubt}` : "Kratom is mentioned but may not be on the docket (old minutes, a letter or an attachment)"}; held for review. ${row.ai_notes}`; }
    const r = await fileMeeting(sb, row, { dry: DRY });
    if (/^(?:insert|update|dup)$/.test(r.action)) filed = true;
    if (r.action === "insert") n.filed++; else if (r.action === "update") n.updated++; else if (r.action === "dup") n.known++;
    console.log(`  🎯 ${s.locality} · ${row.body_name} · ${row.meeting_at}${row.time_tba ? " (time TBA)" : ""} · conf ${row.ai_confidence} · ${r.action}: ${r.error ?? r.why}\n       ${(found[0] ?? mentions[0]).title.slice(0, 200)}`);
  }
  if (!DRY && s.last_kratom_url) { const { error } = await sb.from("agenda_sources").update({ last_kratom_on: s.last_kratom_on, last_kratom_url: s.last_kratom_url }).eq("id", s.id); if (error) console.log(`  ⚠ ${s.locality}: ${error.message}`); }
  if (s.last_kratom_url) n.sighted++;
  if (isNewFind({ before, on: s.last_kratom_on, filed })) finds.push({ place: s.locality, on: s.last_kratom_on, url: s.last_kratom_url, quote });
  console.log(`  · ${s.locality} (${s.vendor}): ${list.data.length} meeting(s), ${read} agenda(s) read${list.latest ? `, newest ${list.latest}` : ""}`);
}

const queue = [...sources];
await Promise.all(Array.from({ length: LANES }, async () => {
  while (queue.length) {
    if (overBudget()) { budgetHit = true; return; }
    const s = queue.shift();
    try { await scanPlace(s); } catch (e) { outcome.crashed = (outcome.crashed ?? 0) + 1; console.log(`  ✗ ${s.locality}: ${e.message}`); }
  }
}));

const answered = outcome.ok ?? 0, unread = sources.length - answered;
const broken = scanIsBroken({ answered, events: n.events - n.notOut - n.off, agendaOk: n.read });
const notes = `${broken ? "BROKEN SCAN — " : unread ? "PARTIAL SCAN — " : ""}${sources.length} places (${Object.entries(outcome).map(([k, v]) => `${v} ${k}`).join(", ")}${queue.length ? `, ${queue.length} not reached` : ""}) · ` +
  `${n.events} meetings · agendas ${n.read} read/${n.failed} failed/${n.noText} scanned images/${n.notOut} not out yet · ${n.off} called off · ` +
  `${n.hits} with a kratom item, ${n.mentions} with a mention, ${n.held} put off · ${n.filed} new, ${n.updated} updated, ${n.known} already filed · kratom sighted in ${n.sighted}${budgetHit ? " · budget-hit" : ""}`;
console.log(`\nDone in ${((Date.now() - t0) / 60_000).toFixed(1)} min — ${notes}`);
// Kratom in a document of a meeting that is over reaches no queue: tell the owner (lib/new-finds.mjs).
if (finds.length) {
  for (const f of finds) f.followed = await alreadyFollowed(sb, f.place).catch(() => false);
  const note = findsNote(finds);
  console.log(note ? `\n${note.title}\n${note.body}` : `New finds, all in places we already follow: ${finds.map((f) => f.place).join("; ")}`);
  if (note && !DRY) { const sent = await alertOwner({ ...note, priority: "normal", tags: ["eyes"], sb }); console.log(`owner told: ${Object.entries(sent).map(([k, v]) => `${k} ${v}`).join(", ")}`); }
}
const off = putOffNote(held);
if (off) {
  console.log(`\n${off.title}\n${off.body}`);
  if (!DRY) { const sent = await alertOwner({ ...off, priority: held.some((h) => h.live) ? "high" : "normal", tags: ["pause_button"], sb }); console.log(`owner told: ${Object.entries(sent).map(([k, v]) => `${k} ${v}`).join(", ")}`); }
}
if (!DRY && !PLACE) {
  const { error: re } = await sb.from("scraper_runs").insert({
    source: SITES ? "scan_town_sites" : "scan_open_agendas", started_at: new Date(t0).toISOString(), finished_at: new Date().toISOString(),
    status: scanStatus({ broken, unread, inserted: n.filed + n.updated }), rows_added: n.filed, notes: notes.slice(0, 500),
  });
  if (re) console.log(`⚠ telemetry: ${re.message}`);
}
process.exit(0);
