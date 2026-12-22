#!/usr/bin/env node
/**
 * Once a day, until the day of the meeting: read the official source again for
 * every upcoming meeting whose hour is not known, and fill it in as soon as it is
 * published (owner, 2026-12-21). For meetings already on the calendar it also
 * follows the clerk's record when the hour changes or the meeting is called off.
 *
 * Only a time printed by the place itself counts (its agenda system, or the
 * official page linked on the meeting), read by code. No model.
 *
 *   node --env-file=.env.local scripts/check-meeting-times.mjs --dry-run
 */
import { createClient } from "@supabase/supabase-js";
import { eventMeetingAt } from "./lib/legistar-events.mjs";
import { meetingTierOf } from "./lib/meeting-discover.mjs";
import { localDay, patchMeeting } from "./lib/meeting-file.mjs";
import { docText, fetchDoc, openReader, sameBody, timeFromAgenda } from "./lib/open-agendas.mjs";

const DRY = process.argv.includes("--dry-run");
if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) { console.error("Missing Supabase env"); process.exit(1); }
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now(), MAX_MS = 12 * 60_000;

const COLS = "id, state, locality, body_name, meeting_at, time_tba, agenda_url, source_url, moderation_status";
const { data: meetings, error } = await sb.from("municipal_meetings").select(COLS)
  .in("moderation_status", ["approved", "pending_review"]).gte("meeting_at", new Date(t0 - 12 * 3600_000).toISOString())
  .or("time_tba.eq.true,moderation_status.eq.approved").order("time_tba", { ascending: false }).order("meeting_at").limit(200);
if (error) { console.error(`municipal_meetings: ${error.message}`); process.exit(1); }
const places = [...new Set(meetings.map((m) => m.locality).filter(Boolean))];
const { data: sources, error: se } = places.length ? await sb.from("agenda_sources").select("state, locality, vendor, client").eq("status", "live").neq("vendor", "website").in("locality", places) : { data: [] };
if (se) { console.error(`agenda_sources: ${se.message}`); process.exit(1); }

/** The place's own agenda list, read once per place. */
const lists = new Map();
async function clerkEvent(m, day) {
  const s = sources.find((x) => x.state === m.state && x.locality === m.locality);
  if (!s) return null;
  const reader = openReader(s.vendor, s.client), key = `${s.vendor}|${s.client}|${day}`;
  if (!lists.has(key)) lists.set(key, await reader.meetings({ from: day, until: day }));
  const list = lists.get(key);
  if (list.fail) return { fail: list.fail };
  const e = list.data.find((x) => x.EventAgendaFile === m.agenda_url) ?? (() => { const c = list.data.filter((x) => m.body_name && sameBody(x.EventBodyName, m.body_name)); return c.length === 1 ? c[0] : null; })();
  if (!e) return null;
  if (e.EventOff) return { off: true };
  if (e.EventTime) return { time: e.EventTime };
  await sleep(reader.pause);
  const it = await reader.items(e);
  return it.off ? { off: true } : { time: it.time ?? null, fail: it.fail };
}

async function linkedPage(m, day) {
  for (const url of [...new Set([m.agenda_url, m.source_url])].filter((u) => /^https?:/.test(u ?? "") && ["official", "vendor"].includes(meetingTierOf(u)))) {
    const r = await fetchDoc(url);
    if (r.fail) continue;
    const time = timeFromAgenda(await docText(r), day);
    if (time) return { time };
  }
  return null;
}

const n = { filled: 0, changed: 0, off: 0, waiting: 0, same: 0, unreadable: 0 };
for (const m of meetings) {
  if (Date.now() - t0 > MAX_MS) { console.log("⏱ out of time, the rest waits for tomorrow"); break; }
  const day = localDay(m.meeting_at, m.state), name = `${m.locality ?? m.state} · ${m.body_name ?? "meeting"} · ${day}`;
  const got = (await clerkEvent(m, day)) ?? (m.time_tba ? await linkedPage(m, day) : null);
  if (got?.fail) { n.unreadable++; console.log(`  ? ${name}: source ${got.fail}`); continue; }
  let patch = null, why = null;
  if (got?.off) { patch = { moderation_status: "archived" }; why = "the clerk marks this meeting called off"; n.off++; }
  else if (got?.time) {
    const at = eventMeetingAt({ EventDate: day, EventTime: got.time }, m.state);
    if (at?.timeKnown && (m.time_tba || Date.parse(at.iso) !== Date.parse(m.meeting_at))) {
      patch = { meeting_at: at.iso, time_tba: false }; why = m.time_tba ? `start time published: ${got.time}` : `the clerk's record now says ${got.time}`;
      if (m.time_tba) n.filled++; else n.changed++;
    }
  }
  if (!patch) { if (m.time_tba) { n.waiting++; console.log(`  · ${name}: time not published yet`); } else n.same++; continue; }
  console.log(`  ✓ ${name}: ${why}`);
  if (!DRY) { const r = await patchMeeting(sb, m, patch, why); if (r.error) console.log(`    ✗ ${r.error}`); }
}

const notes = `${meetings.length} upcoming meetings · ${n.filled} start times filled in · ${n.changed} changed · ${n.off} called off · ${n.waiting} still TBA · ${n.same} unchanged · ${n.unreadable} sources unreadable`;
console.log(`\n${notes}`);
if (!DRY) {
  const { error: re } = await sb.from("scraper_runs").insert({
    source: "check_meeting_times", started_at: new Date(t0).toISOString(), finished_at: new Date().toISOString(),
    status: n.unreadable && n.unreadable === meetings.length ? "error" : n.unreadable ? "partial" : n.filled + n.changed + n.off ? "success" : "empty", rows_added: 0, notes: notes.slice(0, 500),
  });
  if (re) console.log(`⚠ telemetry: ${re.message}`);
}
process.exit(0);
