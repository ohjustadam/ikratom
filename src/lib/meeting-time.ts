/**
 * How every page prints a public meeting's date and hour.
 *
 * A council meeting happens at a place, so its time is printed in that place's
 * zone, with the zone named. Before 2026-12-21 the pages used the server's own
 * clock (UTC): Pocatello's 6:00 PM on November 5 showed as "Friday, November 6,
 * 1:00 AM". And a meeting whose hour was not published showed a made-up one; now
 * `time_tba` rows print "time TBA" (meeting_at is then local noon of that day).
 */

import { TZ_BY_STATE } from "../../scripts/lib/state-tz.mjs";

const ZONES: Record<string, string> = TZ_BY_STATE;

export type MeetingWhen = { meeting_at: string; state?: string | null; time_tba?: boolean | null };

export const meetingZone = (state?: string | null) => ZONES[String(state ?? "").toUpperCase()] ?? "America/New_York";

/** YYYY-MM-DD of the meeting where it takes place. */
export const meetingDay = (m: MeetingWhen) =>
  new Date(m.meeting_at).toLocaleDateString("en-CA", { timeZone: meetingZone(m.state) });

/** "6:30 PM PST", or "time TBA". */
export function meetingClock(m: MeetingWhen): string {
  if (m.time_tba) return "time TBA";
  return new Date(m.meeting_at).toLocaleTimeString("en-US", {
    timeZone: meetingZone(m.state), hour: "numeric", minute: "2-digit", timeZoneName: "short",
  });
}

/** long: "Wednesday, January 6, 2027"; short: "Wed, Jan 6"; tiny: "Jan 6". */
export function meetingDate(m: MeetingWhen, style: "long" | "short" | "tiny" = "long"): string {
  const opts: Intl.DateTimeFormatOptions = style === "long"
    ? { weekday: "long", month: "long", day: "numeric", year: "numeric" }
    : style === "short" ? { weekday: "short", month: "short", day: "numeric" } : { month: "short", day: "numeric" };
  return new Date(m.meeting_at).toLocaleDateString("en-US", { timeZone: meetingZone(m.state), ...opts });
}

export const meetingWhen = (m: MeetingWhen, style: "long" | "short" | "tiny" = "long") =>
  `${meetingDate(m, style)}, ${meetingClock(m)}`;

const LIVE_MS = 6 * 60 * 60 * 1000;

/**
 * Upcoming, live or over. With no published hour nobody can say a meeting is
 * live, so a TBA meeting is "today" all day and over only once its day has passed.
 */
export function meetingPhase(m: MeetingWhen, nowMs: number) {
  const startMs = Date.parse(m.meeting_at);
  const zone = meetingZone(m.state);
  const today = new Date(nowMs).toLocaleDateString("en-CA", { timeZone: zone });
  const daysAway = Math.round((Date.parse(meetingDay(m)) - Date.parse(today)) / 86_400_000);
  const sinceStartMs = nowMs - startMs;
  const isLive = !m.time_tba && sinceStartMs >= 0 && sinceStartMs < LIVE_MS;
  const ended = m.time_tba ? daysAway < 0 : sinceStartMs >= LIVE_MS;
  return { isLive, ended, daysAway, sinceStartMs };
}

/** "today", "tomorrow", "in 5d". */
export const inDays = (days: number) => (days <= 0 ? "today" : days === 1 ? "tomorrow" : `in ${days}d`);
