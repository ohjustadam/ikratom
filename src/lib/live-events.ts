/**
 * Live events: hearings and meetings we stream on our own pages (/live/<slug>).
 * Owner, 2026-12-15: "we need to have all lives live on our site when they happen".
 *
 * Pure helpers live here (tested in tests/live-events.test.ts). The cached reads
 * are in live-events-data.ts so this file stays importable from client code.
 */

export type LiveStatus = "upcoming" | "live" | "replay";

/** A hearing with no posted end is treated as live this long after it starts. */
export const DEFAULT_LIVE_HOURS = 4;

/** Where the site-wide bar starts announcing an upcoming event. */
export const ANNOUNCE_AHEAD_HOURS = 24;

export type LiveTiming = { starts_at: string; ends_at: string | null };

export function liveEndMs(e: LiveTiming): number {
  const start = Date.parse(e.starts_at);
  const end = e.ends_at ? Date.parse(e.ends_at) : NaN;
  return Number.isFinite(end) ? end : start + DEFAULT_LIVE_HOURS * 3_600_000;
}

export function liveStatus(e: LiveTiming, nowMs: number): LiveStatus {
  const start = Date.parse(e.starts_at);
  if (!Number.isFinite(start) || nowMs < start) return "upcoming";
  return nowMs < liveEndMs(e) ? "live" : "replay";
}

/**
 * Whether the site-wide bar should show this event right now: from
 * ANNOUNCE_AHEAD_HOURS before it starts until feature_until (or, with none,
 * until it ends).
 */
export function showInBar(e: LiveTiming & { feature_until: string | null }, nowMs: number): boolean {
  const start = Date.parse(e.starts_at);
  if (!Number.isFinite(start)) return false;
  if (nowMs < start - ANNOUNCE_AHEAD_HOURS * 3_600_000) return false;
  const until = e.feature_until ? Date.parse(e.feature_until) : NaN;
  return nowMs < (Number.isFinite(until) ? Math.max(until, liveEndMs(e)) : liveEndMs(e));
}

/**
 * Official players we will put in an iframe. Anything else is refused and the
 * page shows a "watch on the official site" link instead. The CSP frame-src
 * (src/lib/csp.ts) lists the same hosts.
 */
const EMBED_RULES: { host: string; path: RegExp }[] = [
  { host: "www.senate.gov", path: /^\/isvp\/?$/ },
  { host: "www.youtube.com", path: /^\/embed\/[A-Za-z0-9_-]{6,20}$/ },
  { host: "www.youtube-nocookie.com", path: /^\/embed\/[A-Za-z0-9_-]{6,20}$/ },
  { host: "player.vimeo.com", path: /^\/video\/\d{4,12}$/ },
];

export function safeEmbedUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
  const ok = EMBED_RULES.some((r) => r.host === u.hostname && r.path.test(u.pathname));
  return ok ? u.toString() : null;
}

/** "Tue, Dec 15, 10:30 AM ET": civic times read in Eastern (memory: civic-dates-anchor-eastern). */
export function formatEventTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return (
    d.toLocaleString("en-US", {
      timeZone: "America/New_York",
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }) + " ET"
  );
}

const ROLE_RANK: Record<string, number> = { chair: 0, vice_chair: 1, ranking_member: 2, member: 9 };

export type CommitteeOfficial = {
  id: string;
  full_name: string;
  party: string | null;
  state: string;
  district: string | null;
  role: string;
  committee_role: string;
  phone: string | null;
  email: string | null;
  website: string | null;
  portrait_url: string | null;
};

/** Chair, then vice chair, then ranking member, then everyone by name. */
export function sortCommittee<T extends { committee_role: string; full_name: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const ra = ROLE_RANK[a.committee_role] ?? 99;
    const rb = ROLE_RANK[b.committee_role] ?? 99;
    return ra !== rb ? ra - rb : a.full_name.localeCompare(b.full_name);
  });
}

export function partyLetter(party: string | null): string {
  const p = (party ?? "").trim().toLowerCase();
  if (p.startsWith("dem")) return "D";
  if (p.startsWith("rep")) return "R";
  if (p.startsWith("ind")) return "I";
  return p ? p[0].toUpperCase() : "";
}

export function telHref(phone: string | null): string | null {
  const digits = (phone ?? "").replace(/[^\d+]/g, "");
  return digits.length >= 10 ? `tel:${digits}` : null;
}

/**
 * A chat line's stamp. During the hearing it is how far in the line was posted
 * ("1:02:33"), the way a YouTube replay labels its chat, so the record reads
 * against the video. Before or long after, null: the caller shows the clock.
 */
export function chatOffset(createdAt: string, startsAt: string): string | null {
  const ms = Date.parse(createdAt) - Date.parse(startsAt);
  if (!Number.isFinite(ms) || ms < 0 || ms > 12 * 3_600_000) return null;
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/** Whether members may post: a day before the start until the page leaves the home page (0357). */
export function chatWindow(startsAt: string, featureUntil: string | null, now = Date.now()): "before" | "open" | "closed" {
  const start = Date.parse(startsAt);
  const close = featureUntil ? Date.parse(featureUntil) : start + 7 * 86_400_000;
  if (now < start - 86_400_000) return "before";
  return now <= close ? "open" : "closed";
}
