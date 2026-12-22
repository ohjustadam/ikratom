/**
 * meeting-file.mjs: file one meeting read from a clerk's own record without
 * making a second copy of one we already have.
 *
 * The unique index covers (state, locality, meeting_at), so a news row at
 * "time TBA" and the clerk's row at 6:30 PM the same day are different to the
 * database and the same to a member. Here the clerk's record fills in or
 * replaces the news row instead of joining it.
 */
import { sameBody } from "./open-agendas.mjs";
import { TZ_BY_STATE } from "./state-tz.mjs";

export const localDay = (iso, state) =>
  new Date(iso).toLocaleDateString("en-CA", { timeZone: TZ_BY_STATE[String(state).toUpperCase()] ?? "America/New_York" });

const sameInstant = (a, b) => Date.parse(a) === Date.parse(b);
const OPEN = new Set(["pending_review", "approved"]);

/**
 * @param {object[]} rows  what is on file for the place around that day, or with the same agenda link
 * @param {object} row     the clerk's record (buildMeetingRow)
 * @returns {{ action: "insert"|"dup"|"update", id?: string, patch?: object, why: string }}
 */
export function decideFiling(rows, row) {
  const time = { meeting_at: row.meeting_at, time_tba: row.time_tba };
  // The same agenda record: only its hour or day can have changed.
  const day = localDay(row.meeting_at, row.state);
  // A town's website has no record number, and a revised agenda is a new file: there the day and the body are the record.
  const event = rows.find((r) => r.discovered_via === row.discovered_via && ((r.agenda_url && r.agenda_url === row.agenda_url)
    || (row.discovered_via === "town_site_scan" && localDay(r.meeting_at, row.state) === day && sameBody(r.body_name, row.body_name))));
  if (event) {
    if (!OPEN.has(event.moderation_status)) return { action: "dup", why: "already reviewed" };
    if (row.time_tba && !event.time_tba && localDay(event.meeting_at, row.state) === localDay(row.meeting_at, row.state)) return { action: "dup", why: "already filed" };
    if (sameInstant(event.meeting_at, row.meeting_at) && event.time_tba === row.time_tba) return { action: "dup", why: "already filed" };
    return { action: "update", id: event.id, patch: time, why: "the clerk's record has a new time" };
  }
  const same = rows.filter((r) => localDay(r.meeting_at, row.state) === day && sameBody(r.body_name, row.body_name) && r.discovered_via !== row.discovered_via);
  const approved = same.find((r) => r.moderation_status === "approved");
  if (approved) {
    if (approved.time_tba && !row.time_tba) return { action: "update", id: approved.id, patch: { ...time, agenda_url: row.agenda_url, source_url: row.source_url }, why: "start time published" };
    return { action: "dup", why: sameInstant(approved.meeting_at, row.meeting_at) || row.time_tba ? "already on the calendar" : `on the calendar at another time (${approved.meeting_at})` };
  }
  const pending = same.find((r) => r.moderation_status === "pending_review");
  if (pending) return { action: "update", id: pending.id, patch: row, why: "confirmed by the clerk's own agenda" };
  // A news claim turned down for lack of an official record, which now exists.
  const turnedDown = same.find((r) => sameInstant(r.meeting_at, row.meeting_at) && r.discovered_via === "news_article");
  if (turnedDown) return { action: "update", id: turnedDown.id, patch: row, why: "now on the clerk's own agenda" };
  return { action: "insert", why: "new" };
}

const COLS = "id, state, locality, body_name, meeting_at, time_tba, agenda_url, discovered_via, moderation_status";

/** @returns {Promise<{ action: string, why: string, id?: string, error?: string }>} */
export async function fileMeeting(sb, row, { dry = false } = {}) {
  const t = Date.parse(row.meeting_at), at = (d) => new Date(t + d * 86_400_000).toISOString();
  const near = await sb.from("municipal_meetings").select(COLS).eq("state", row.state).eq("locality", row.locality).gte("meeting_at", at(-1.5)).lte("meeting_at", at(1.5));
  const event = await sb.from("municipal_meetings").select(COLS).eq("state", row.state).eq("agenda_url", row.agenda_url).limit(5);
  if (near.error || event.error) return { action: "error", why: "read failed", error: (near.error ?? event.error).message };
  const rows = [...new Map([...near.data, ...event.data].map((r) => [r.id, r])).values()];
  const d = decideFiling(rows, row);
  if (dry || d.action === "dup") return d;
  if (d.action === "insert") {
    const { error } = await sb.from("municipal_meetings").insert(row);
    return error ? (error.code === "23505" ? { action: "dup", why: "already filed" } : { ...d, action: "error", error: error.message }) : d;
  }
  return { ...d, ...(await patchMeeting(sb, rows.find((r) => r.id === d.id), d.patch, d.why)) };
}

/** Change a filed meeting, and leave a trace when members could already see it. */
export async function patchMeeting(sb, meeting, patch, why) {
  const { data, error } = await sb.from("municipal_meetings").update(patch).eq("id", meeting.id).eq("moderation_status", meeting.moderation_status).select("id");
  if (error) return { action: "error", error: error.message };
  if (!data.length) return { action: "dup", why: "changed by someone else meanwhile" };
  if (meeting.moderation_status === "approved") {
    const { error: ae } = await sb.from("admin_audit_log").insert({
      actor_id: null, action: "municipal_meeting_updated_from_clerk", target_type: "policy_alert", target_id: meeting.id,
      details: { why, was_meeting_at: meeting.meeting_at, was_time_tba: meeting.time_tba, ...patch },
    });
    if (ae) console.log(`    ⚠ audit row failed: ${ae.message}`);
  }
  return { action: "update" };
}
