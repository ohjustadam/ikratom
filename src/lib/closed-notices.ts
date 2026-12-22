import { liveStatus, type LiveStatus, type LiveTiming } from "@/lib/live-events";

/**
 * Closing a site-wide bar (PJ round 7, owner 2026-12-22).
 *
 * The rule: remember the ITEM, never the place. Closing stores that one
 * notice's key, so whatever replaces it has another key and always shows. The
 * key is made from what the notice says, so an edited notice shows again too.
 *
 * Pure helpers (tests/closed-notices.test.ts). The browser half is
 * src/components/notices/closed-store.ts.
 */

/** Device storage: a JSON list of notice keys, oldest first. */
export const CLOSED_NOTICES_STORAGE = "ikratom-closed-notices";

/** Old notices never come back, so only the newest closes are worth keeping. */
export const MAX_CLOSED_NOTICES = 60;

const NOTICE_KEY = /^notice:[a-z0-9:_-]{1,90}$/;

export function isNoticeKey(v: unknown): v is string {
  return typeof v === "string" && NOTICE_KEY.test(v);
}

/** cyrb53: short, stable, and far too wide for two notices to collide. Not for secrets. */
function hash(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** Stray spaces and line breaks are not a new message. */
const words = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

export type EmergencyNotice = {
  startedAt: string | null;
  title: string | null;
  body: string | null;
  ctaLabel: string | null;
  ctaHref: string | null;
  severity: string;
};

/**
 * The emergency banner is one database row, reused, with no id. What it says
 * plus when it was switched on (0369) is its identity: the same words posted
 * again next month are a new notice.
 */
export function emergencyNoticeKey(n: EmergencyNotice): string {
  const started = n.startedAt ? Date.parse(n.startedAt) : 0;
  return `notice:emergency:${hash(JSON.stringify([started, n.severity, words(n.title), words(n.body), words(n.ctaLabel), words(n.ctaHref)]))}`;
}

/**
 * "Coming up", "Live now" and "Watch the replay" are three notices: closing
 * Tuesday's heads-up must not hide the hearing once it is on the air. A new
 * start time is a new notice too.
 */
export function liveNoticeKey(e: LiveTiming & { slug: string; title: string }, status: LiveStatus): string {
  return `notice:live:${status}:${hash(JSON.stringify([e.slug, Date.parse(e.starts_at), words(e.title)]))}`;
}

/**
 * Which event the live bar shows: one on the air, then the next one coming up,
 * then the latest replay, skipping the ones this visitor closed. A closed
 * replay does not uncover an older replay, which would look like a close
 * button that doesn't work.
 */
export function pickLiveNotice<T extends LiveTiming & { slug: string; title: string }>(
  shown: T[],
  closed: ReadonlySet<string>,
  nowMs: number,
): { event: T; status: LiveStatus; key: string } | null {
  const all = shown.map((event) => {
    const status = liveStatus(event, nowMs);
    return { event, status, key: liveNoticeKey(event, status) };
  });
  const open = all.filter((n) => !closed.has(n.key));
  const latestReplay = all.filter((n) => n.status === "replay").at(-1);
  return (
    open.find((n) => n.status === "live") ??
    open.find((n) => n.status === "upcoming") ??
    (latestReplay && !closed.has(latestReplay.key) ? latestReplay : null)
  );
}

/** Reads the stored list. Anything unreadable counts as nothing closed. */
export function parseClosedNotices(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const list: unknown = JSON.parse(raw);
    return Array.isArray(list) ? list.filter(isNoticeKey) : [];
  } catch {
    return [];
  }
}

/** Adds keys, newest last, without repeats, keeping the newest MAX_CLOSED_NOTICES. */
export function addClosedNotices(list: string[], keys: string[]): string[] {
  const added = keys.filter(isNoticeKey);
  return [...new Set([...list.filter((k) => !added.includes(k)), ...added])].slice(-MAX_CLOSED_NOTICES);
}

/**
 * Runs before the first paint, ahead of a bar that is in the page's HTML. It
 * lists the closed keys on <html>, where closedNoticeCss() can match them, so
 * a closed bar is never drawn and nothing moves. The page itself stays the same
 * cached file for everyone.
 */
export const CLOSED_NOTICES_SCRIPT = `(function(){try{var c=JSON.parse(localStorage.getItem(${JSON.stringify(CLOSED_NOTICES_STORAGE)})||"[]");if(Array.isArray(c)&&c.length)document.documentElement.setAttribute("data-closed-notices",c.join(" "))}catch(e){}})();`;

export function closedNoticeCss(key: string): string {
  return isNoticeKey(key) ? `html[data-closed-notices~="${key}"] [data-notice="${key}"]{display:none}` : "";
}
