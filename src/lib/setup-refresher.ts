/**
 * When the setup and refresher pop-up shows (PJ round 5, idea 1; owner
 * decision 4, 2026-12-06): to members with no connected sender, or back after
 * 7+ days away. At most once a week, and never after "Don't show again".
 *
 * Kept in this browser's localStorage: no database writes, and a member who
 * uses two devices is asked at most once a week on each.
 *
 * Pure, so the rules are tested apart from the component.
 */

export const REFRESHER_WEEK_MS = 7 * 24 * 3600 * 1000;

export const REFRESHER_KEYS = {
  never: "ik:setup-refresher:never",
  lastShown: "ik:setup-refresher:shown",
  lastVisit: "ik:setup-refresher:visit",
  due: "ik:setup-refresher:due",
} as const;

// Pages where a pop-up would get in the way: the first-visit tour runs on the
// dashboard, members connect their email under /account, and sign-in flows
// must stay clear.
const SKIP = /^\/(?:dashboard|account|auth|login|signup|register|admin|mfa|reset|forgot|verify|onboarding|welcome)(?:\/|$)/;

export function refresherPathAllowed(path: string): boolean {
  return !SKIP.test(path || "/");
}

/** Back after a week or more away? Unknown on a new device, so no. */
export function cameBackAfterAWeek(now: number, lastVisit: number | null): boolean {
  return lastVisit !== null && now - lastVisit >= REFRESHER_WEEK_MS;
}

export function shouldShowRefresher(input: {
  now: number;
  path: string;
  emailConnected: boolean;
  never: boolean;
  lastShown: number | null;
  /** Set when the member came back after a week; cleared once shown. */
  due: boolean;
}): boolean {
  if (input.never) return false;
  if (input.lastShown !== null && input.now - input.lastShown < REFRESHER_WEEK_MS) return false;
  if (!refresherPathAllowed(input.path)) return false;
  return !input.emailConnected || input.due;
}

/** A stored timestamp, or null when missing or unreadable. */
export function readStamp(v: string | null): number | null {
  const n = Number(v);
  return v && Number.isFinite(n) && n > 0 ? n : null;
}
