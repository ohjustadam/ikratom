/**
 * Ordering and time labels for the start screen's live feed (/start). Pure so
 * it is unit-tested; the alerts come from the shared Pulse snapshot.
 */
import type { Alert } from "./snapshot";

export const LIVE_FEED_SIZE = 8;

/** Critical alerts stay on top; everything else is newest first. */
export function orderForLiveFeed(alerts: Alert[], limit = LIVE_FEED_SIZE): Alert[] {
  const t = (a: Alert) => Date.parse(a.created_at) || 0;
  const critical = alerts.filter((a) => a.severity === "critical").sort((a, b) => t(b) - t(a));
  const rest = alerts.filter((a) => a.severity !== "critical").sort((a, b) => t(b) - t(a));
  return [...critical, ...rest].slice(0, limit);
}

/** "just now", "3h ago", "2d ago", then a date on the civic (Eastern) calendar. */
export function ageLabel(iso: string, now = Date.now()): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "";
  const hours = Math.floor((now - at) / 3_600_000);
  if (hours < 1) return "just now";
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
}
