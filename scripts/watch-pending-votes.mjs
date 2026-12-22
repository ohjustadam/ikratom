#!/usr/bin/env node
/**
 * watch-pending-votes.mjs — Before the Vote, part 1 (owner yes 2026-11-28).
 *
 * Reads each approved local news alert once and asks one question: is a local
 * kratom vote still pending there? If so, it opens (or refreshes) a
 * local_vote_watch for that place and gives members in that state a heads-up
 * the first time, even with no date yet. A later story that reports the vote
 * closes the watch.
 *
 * The watch then does two more jobs elsewhere:
 *   - discover-municipal-meetings.mjs searches each open watch's place first,
 *     to find the date on an official agenda page;
 *   - auto-approve-meetings.mjs treats a watch as the second, independent
 *     source that lets a code-verified agenda meeting publish, with reminders.
 *
 * Safety:
 *   - members are told only when the story's own text proves the state
 *     (lib/vote-watch.mjs pinState, pinned:true), the story is at most 7 days
 *     old, no recorded outcome or approved meeting already covers the place,
 *     and at most MAX_NOTIFY watches per run. A watch on a likely state
 *     (pinned:false, 0343) is searched and can back a verified meeting, but
 *     sends nothing until a later story proves the state;
 *   - it reads SOURCE text only (headline, feed description, extracted body),
 *     never the alert summary our classifier wrote: one such summary put a
 *     Missouri county in Kansas;
 *   - kind 'vote_watch' sits in the 'meetings' category (0341), so a member who
 *     muted meeting notices gets none, and the hourly fan-out delivers it;
 *   - the model reads public news text only. No member data goes to it.
 *
 * Run:
 *   node --env-file=.env.local scripts/watch-pending-votes.mjs --dry-run
 *   node --env-file=.env.local scripts/watch-pending-votes.mjs [--limit 25] [--days 21]
 */
import { createClient } from "@supabase/supabase-js";
import { aiRouter } from "./lib/ai-router.mjs";
import { WATCH_SYSTEM_PROMPT, isLocalStory, readVerdict, pinState, placeKey, coreKey, staleMeeting, nextMeetingFor } from "./lib/vote-watch.mjs";

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const num = (f, d) => { const i = args.indexOf(f); const n = Number(args[i + 1]); return i >= 0 && Number.isFinite(n) && n > 0 ? n : d; };
const LIMIT = num("--limit", 25);
const DAYS = num("--days", 21);
const MAX_NOTIFY = 5;          // per run; a misfiring model can never page many states in one hour
const FRESH_DAYS = 7;          // a heads-up about a three-week-old story is not a heads-up
const EXPIRE_DAYS = 60;        // a watch nobody has written about in two months is closed
const SOURCE = "watch_pending_votes";
const DAY = 86_400_000;

const STAGE_WORDS = {
  proposed: "Officials there are weighing a kratom ban or new kratom rules.",
  first_reading: "A kratom measure passed a first reading there. A final vote is still to come.",
  hearing: "A public hearing on kratom is coming up there.",
  final_vote: "A final vote on kratom is coming up there.",
  other: "Officials there are discussing kratom.",
};

const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SB_URL || !SB_KEY) { console.error("Missing Supabase env"); process.exit(1); }
const sb = createClient(SB_URL, SB_KEY, { auth: { persistSession: false } });

const t0 = Date.now();
const stats = { read: 0, skipped_not_local: 0, ai_failed: 0, pending: 0, decided: 0, not_vote: 0, unplaced: 0, likely: 0, opened: 0, refreshed: 0, closed: 0, notified: 0, recipients: 0, expired: 0, unlinked: 0, linked: 0 };
const log = (s) => console.log(s);
const nowIso = () => new Date().toISOString();

log(`Watch pending local votes${DRY ? " [DRY RUN]" : ""} — last ${DAYS} days, up to ${LIMIT} alerts`);

const { data: alerts, error } = await sb.from("policy_alerts")
  .select("id, title, body, locality, specific_locality, source_url, created_at")
  .eq("moderation_status", "approved")
  .is("vote_watch_checked_at", null)
  .gte("created_at", new Date(Date.now() - DAYS * DAY).toISOString())
  .order("created_at", { ascending: true })
  .limit(LIMIT);
if (error) { console.error("query failed:", error.message); await tag("error", error.message.slice(0, 200)); process.exit(1); }

const { data: openRows } = await sb.from("local_vote_watches").select("*").eq("status", "pending");
const open = new Map((openRows ?? []).map((w) => [`${w.state}|${w.place_key}`, w]));

// Let go of a rejected or deleted meeting, so the real one can be found and announced.
// A meeting that has passed stays linked until the next one is found: the calendar
// uses the link to show that session once, not once as a meeting and once as a vote.
const passed = new Set();
const heldIds = [...open.values()].map((w) => w.meeting_id).filter(Boolean);
if (heldIds.length) {
  const { data: held, error: heldErr } = await sb.from("municipal_meetings").select("id, meeting_at, moderation_status").in("id", heldIds);
  if (heldErr) log(`  ⚠ linked meetings not read, links kept: ${heldErr.message.slice(0, 100)}`);
  const byId = new Map((held ?? []).map((m) => [m.id, m]));
  for (const w of heldErr ? [] : open.values()) {
    const why = w.meeting_id ? staleMeeting(byId.get(w.meeting_id)) : null;
    if (!why) continue;
    if (why === "past") { passed.add(w.id); continue; }
    stats.unlinked++;
    log(`  ✂ ${w.place}, ${w.state}: its meeting is ${why}, looking for the real one`);
    if (!DRY) await sb.from("local_vote_watches").update({ meeting_id: null, updated_at: nowIso() }).eq("id", w.id);
    w.meeting_id = null;
  }
}

for (const a of alerts ?? []) {
  stats.read++;
  if (!isLocalStory({ title: a.title, specificLocality: a.specific_locality })) {
    stats.skipped_not_local++;
    await stamp(a.id);
    continue;
  }
  const { data: n } = await sb.from("news_items")
    .select("title, state, summary, body_extract_excerpt, published_at")
    .eq("policy_alert_id", a.id).order("published_at", { ascending: true }).limit(1).maybeSingle();
  // Source words only. A member tip with no news row falls back to the alert.
  const text = (n ? [n.title, n.summary, n.body_extract_excerpt] : [a.title, a.body]).filter(Boolean).join("\n").slice(0, 1800);
  const title = n?.title ?? a.title;
  const published = String(n?.published_at ?? a.created_at).slice(0, 10);

  const verdict = await readStory(title, text, published);
  if (!verdict) {
    stats.ai_failed++;
    // Retried each run, but a story the model cannot read after 3 days stops taking a slot.
    if (Date.now() - Date.parse(a.created_at) > 3 * DAY) await stamp(a.id);
    continue;
  }
  if (verdict.status === "not_a_local_vote") { stats.not_vote++; await stamp(a.id); continue; }

  const pin = pinState({
    title, text, place: verdict.place, specificLocality: a.specific_locality,
    newsState: n?.state ?? null, alertState: a.locality, aiState: verdict.aiState,
  });
  if (!pin.state) {
    stats.unplaced++;
    log(`  ? ${published} ${verdict.place ?? a.specific_locality ?? "(no place)"}: ${verdict.status}, no state — ${pin.why}`);
    await stamp(a.id);
    continue;
  }
  if (!pin.pinned) stats.likely++;
  const key = placeKey(verdict.place);
  const label = `${verdict.place}, ${pin.state}${pin.pinned ? "" : " (likely)"}`;
  const existing = open.get(`${pin.state}|${key}`);
  const seenAt = new Date(`${published}T12:00:00Z`).toISOString();
  const fresh = Date.now() - Date.parse(seenAt) <= FRESH_DAYS * DAY;

  if (verdict.status === "decided") {
    stats.decided++;
    if (existing) {
      stats.closed++;
      log(`  ✓ closed ${label}: the vote was reported (${published})`);
      if (!DRY) await sb.from("local_vote_watches").update({ status: "decided", decided_at: nowIso(), last_alert_id: a.id, updated_at: nowIso() }).eq("id", existing.id);
      open.delete(`${pin.state}|${key}`);
    }
    await stamp(a.id);
    continue;
  }

  stats.pending++;
  if (existing) {
    stats.refreshed++;
    const patch = { last_seen_at: maxIso(existing.last_seen_at, seenAt), last_alert_id: a.id, stage: verdict.stage, updated_at: nowIso() };
    if (verdict.nextDate) Object.assign(patch, { next_vote_date: verdict.nextDate, date_quote: verdict.dateQuote });
    if (pin.pinned && !existing.state_pinned) patch.state_pinned = true;
    log(`  · still pending: ${label} (${verdict.stage}${verdict.nextDate ? `, vote ${verdict.nextDate}` : ""})${patch.state_pinned ? " — state now proven" : ""}`);
    if (!DRY) await sb.from("local_vote_watches").update(patch).eq("id", existing.id);
    Object.assign(existing, patch);
    // Opened from an old or unproven story, and now there is fresh, proven news: tell members now.
    if (!existing.notified_at && existing.state_pinned && fresh && !existing.meeting_id && stats.notified < MAX_NOTIFY) {
      await headsUp(existing, a.id);
      existing.notified_at = nowIso();
    }
    await stamp(a.id);
    continue;
  }

  // A vote we already recorded is not news.
  const covered = await alreadyCovered(pin.state, verdict.place, published);
  if (covered.decided) {
    log(`  · ${label}: outcome already recorded (${covered.decided}) — no watch`);
    await stamp(a.id);
    continue;
  }
  const row = {
    state: pin.state, state_pinned: pin.pinned, place: verdict.place, place_key: key, body_name: verdict.body, stage: verdict.stage,
    next_vote_date: verdict.nextDate, date_quote: verdict.dateQuote,
    first_seen_at: seenAt, last_seen_at: seenAt, first_alert_id: a.id, last_alert_id: a.id, source_url: a.source_url,
    meeting_id: covered.meetingId,
  };
  stats.opened++;
  let id = null;
  if (!DRY) {
    const { data: ins, error: insErr } = await sb.from("local_vote_watches").insert(row).select("id").maybeSingle();
    if (insErr) { log(`  ⚠ open ${label}: ${insErr.message.slice(0, 100)}`); continue; }
    id = ins?.id ?? null;
  }
  const w = { ...row, id, status: "pending", notified_at: null };
  open.set(`${pin.state}|${key}`, w);
  const why = !pin.pinned ? "state not proven by the story"
    : !fresh ? "story older than 7 days"
    : covered.meetingId ? "an approved meeting already announces it"
    : stats.notified >= MAX_NOTIFY ? `run cap ${MAX_NOTIFY}` : null;
  log(`  + watching ${label} (${verdict.stage}${verdict.nextDate ? `, vote ${verdict.nextDate}` : ""})${why ? ` — no heads-up: ${why}` : ""}`);
  if (!why) { await headsUp(w, a.id); w.notified_at = nowIso(); }
  await stamp(a.id);
}

// Close watches nobody has written about in EXPIRE_DAYS.
const cutoff = new Date(Date.now() - EXPIRE_DAYS * DAY).toISOString();
for (const w of open.values()) {
  if (w.id && w.last_seen_at < cutoff) {
    stats.expired++;
    if (!DRY) await sb.from("local_vote_watches").update({ status: "expired", updated_at: nowIso() }).eq("id", w.id);
  }
}

// Link open watches to a meeting found since (the date members need).
const unlinked = [...open.values()].filter((w) => w.id && (!w.meeting_id || passed.has(w.id)));
if (unlinked.length) {
  const { data: meetings } = await sb.from("municipal_meetings")
    .select("id, state, locality, meeting_at").in("moderation_status", ["approved", "pending_review"])
    .gte("meeting_at", nowIso()).in("state", [...new Set(unlinked.map((w) => w.state))]).limit(200);
  for (const w of unlinked) {
    const m = nextMeetingFor(w, meetings);
    if (!m) continue;
    stats.linked++;
    log(`  ↔ ${w.place}, ${w.state}: meeting ${m.meeting_at.slice(0, 10)}`);
    if (!DRY) await sb.from("local_vote_watches").update({ meeting_id: m.id, updated_at: nowIso() }).eq("id", w.id);
  }
}

const summary = `read ${stats.read} · local not-a-vote ${stats.not_vote} · pending ${stats.pending} · decided ${stats.decided} · no state ${stats.unplaced} · likely-state ${stats.likely} · ai failed ${stats.ai_failed} · opened ${stats.opened} · refreshed ${stats.refreshed} · closed ${stats.closed} · expired ${stats.expired} · unlinked ${stats.unlinked} · linked ${stats.linked} · heads-ups ${stats.notified} to ${stats.recipients} members`;
log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s — ${summary}`);
// Blocked is not empty: a run where the model answered nothing is an error.
const asked = stats.read - stats.skipped_not_local;
await tag(asked > 0 && stats.ai_failed === asked ? "error" : stats.opened + stats.closed + stats.refreshed > 0 ? "success" : "empty", summary);
process.exit(0);

// ---------- helpers ----------
/** The small model first; a larger one if the answer is unusable (some hosts return {}). */
async function readStory(title, text, published) {
  for (const tier of ["small", "large"]) {
    try {
      const r = await aiRouter({
        systemPrompt: WATCH_SYSTEM_PROMPT,
        userPrompt: `Published: ${published}\n\n${text}`,
        // Room for a reasoning model to think before the JSON; 300 truncated replies.
        maxTokens: 900, tier, reasoningEffort: "low", verbose: false,
      });
      const v = readVerdict(r?.parsed, { text, published });
      if (v) return v;
      log(`  ✗ ${published} ${title.slice(0, 50)}: unusable ${tier} answer ${JSON.stringify(r?.parsed ?? null).slice(0, 60)}`);
    } catch (e) {
      log(`  ✗ ${published} ${title.slice(0, 50)}: ${String(e?.message ?? e).slice(0, 100)}`);
    }
  }
  return null;
}

async function stamp(id) {
  if (!DRY) await sb.from("policy_alerts").update({ vote_watch_checked_at: nowIso() }).eq("id", id);
}

function maxIso(a, b) { return String(a ?? "") > String(b ?? "") ? a : b; }

async function alreadyCovered(state, place, published) {
  const out = { decided: null, meetingId: null };
  const core = coreKey(place), strict = placeKey(place);
  const { data: outcomes } = await sb.from("local_vote_outcomes").select("state, locality, outcome, vote_date")
    .gte("vote_date", published).limit(500);
  const o = (outcomes ?? []).find((x) => (!x.state || x.state === state) && coreKey(x.locality) === core);
  if (o) out.decided = `${o.outcome} ${o.vote_date}`;
  const { data: meetings } = await sb.from("municipal_meetings").select("id, locality")
    .eq("state", state).eq("moderation_status", "approved").gte("meeting_at", nowIso()).limit(100);
  const m = (meetings ?? []).find((x) => placeKey(x.locality) === strict);
  if (m) out.meetingId = m.id;
  return out;
}

async function headsUp(w, alertId) {
  const { data: members } = await sb.from("profiles").select("id").eq("state", w.state).limit(50_000);
  const ids = (members ?? []).map((m) => m.id);
  const when = w.next_vote_date
    ? ` The vote is set for ${new Date(`${w.next_vote_date}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "long", day: "numeric" })}.`
    : " We'll tell you the date as soon as we find it.";
  const title = `🗳️ Kratom vote coming: ${w.place}, ${w.state}`;
  const body = `${STAGE_WORDS[w.stage] ?? STAGE_WORDS.other}${when} Tap to read the story.`;
  const link = `/alerts/${alertId}`;
  stats.notified++;
  if (DRY) { log(`    [dry] heads-up "${title}" -> ${ids.length} ${w.state} members: ${body}`); stats.recipients += ids.length; return; }
  let sent = 0;
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const { error } = await sb.from("notifications").insert(chunk.map((uid) => ({ user_id: uid, kind: "vote_watch", title, body, link })));
    if (error) log(`    ✗ notif chunk: ${error.message.slice(0, 80)}`); else sent += chunk.length;
  }
  if (w.id) await sb.from("local_vote_watches").update({ notified_at: nowIso(), notified_count: sent, updated_at: nowIso() }).eq("id", w.id);
  stats.recipients += sent;
  log(`    ✓ heads-up queued for ${sent} ${w.state} members (delivered by the fan-out)`);
}

async function tag(status, notes) {
  if (DRY) return;
  try {
    await sb.from("scraper_runs").insert({
      source: SOURCE, started_at: new Date(t0).toISOString(), finished_at: nowIso(),
      status, rows_added: stats.opened, rows_updated: stats.refreshed + stats.closed, notes: String(notes).slice(0, 500),
    });
  } catch { /* best-effort */ }
}
