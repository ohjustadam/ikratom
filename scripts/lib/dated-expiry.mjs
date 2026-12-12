// scripts/lib/dated-expiry.mjs
// When a dated campaign or alert is over (PJ round 5, 2026-12-06).
//
// PJ found a May 12 council-vote campaign and a September special-session
// campaign still listed as Critical in December, and a Dec. 1 meeting alert
// still in the LIVE ticker, marked Action required, after the meeting. Dated
// items never expired. One rule, shared by the campaign list, the expiry
// janitor (expire-rotating-campaigns.mjs), the stale audit, the ticker and the
// alert page, so they can never disagree.
//
// Pure: callers pass rows and `now`; tests pin the edges.

const DAY = 86_400_000;

/** @typedef {{ scope?: string | null, title?: string | null } | null | undefined} BillLike */
/** @typedef {{ is_standing?: boolean | null, created_at?: string | null, ends_at?: string | null }} CampaignLike */
/** @typedef {{ campaign: CampaignLike | null | undefined, bill?: BillLike, eventDates?: Array<string | null | undefined>, now?: number }} CampaignArgs */
/**
 * @typedef {{ action_required?: boolean | null, occurs_at?: string | null, expires_at?: string | null,
 *   bill_id?: string | null, created_at?: string | null }} AlertLike
 */

/** expire-rotating-campaigns Pass 1 stamps ends_at = created_at + this many days. */
export const SHELF_DAYS = 90;

/** An undated, bill-less alert stops asking for action after this many days. */
export const UNDATED_ACTION_DAYS = 30;

/** Mirrors STUB_BILL_MARK in src/lib/bill-guards.ts (a test keeps them equal). */
export const STUB_BILL_MARK = "auto-extracted from kratom-related coverage";

const easternDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
});
const ymd = (ms) => easternDay.format(ms); // "2026-12-01"

/**
 * True once the Eastern calendar day holding `iso` is over. Event times are
 * often a date-only placeholder (12:00 UTC, 7 a.m. Eastern), so an evening
 * meeting must not expire that morning: the whole day counts.
 */
/** @param {string | null | undefined} iso @param {number} [now] */
export function eventDayOver(iso, now = Date.now()) {
  const t = Date.parse(iso ?? "");
  if (!Number.isFinite(t)) return false;
  return ymd(now) > ymd(t);
}

/** The ends_at the janitor stamped (created + shelf), as opposed to a real event or author date. */
/** @param {string | null | undefined} createdAt @param {string | null | undefined} endsAt @param {number} [shelfDays] */
export function isShelfStamp(createdAt, endsAt, shelfDays = SHELF_DAYS) {
  const c = Date.parse(createdAt ?? "");
  const e = Date.parse(endsAt ?? "");
  if (!Number.isFinite(c) || !Number.isFinite(e)) return false;
  return Math.abs(e - (c + shelfDays * DAY)) < 60_000;
}

/**
 * A legislature's own bill: state or federal, not a stub a news story created.
 * Its status governs a linked campaign (cleanup-stale-active-campaigns.mjs).
 * Local-ordinance rows ("San-Buenaventura-Ord-2026") never get a status update,
 * so a campaign tied to one is governed by its dates instead.
 */
/** @param {BillLike} bill */
export function isRealBill(bill) {
  if (!bill) return false;
  if (bill.scope !== "state" && bill.scope !== "federal") return false;
  return !String(bill.title ?? "").includes(STUB_BILL_MARK);
}

/**
 * Why a campaign's dated event is over, or null. Only for campaigns NOT tied to
 * a real bill (a bill's own status governs those) and never a standing one.
 *   - event_passed: the latest occurs_at among its approved alerts has passed.
 *     Auto campaigns collect many alerts, so the LATEST dated one decides; an
 *     upcoming vote keeps the campaign alive.
 *   - event_ended: its ends_at came from the event (the alert's expiry or an
 *     author), not the janitor's shelf stamp, and it has passed.
 * Sends don't keep it alive: a letter about a vote that already happened can't
 * change it.
 */
/** @param {CampaignArgs} args @returns {{ kind: string, at: string } | null} */
export function campaignEventOver({ campaign, bill = null, eventDates = [], now = Date.now() }) {
  if (!campaign || campaign.is_standing) return null;
  if (isRealBill(bill)) return null;
  const times = eventDates.map((d) => Date.parse(d ?? "")).filter(Number.isFinite);
  if (times.length) {
    const last = new Date(Math.max(...times)).toISOString();
    if (eventDayOver(last, now)) return { kind: "event_passed", at: last };
    return null; // an upcoming event outranks an older end date
  }
  const end = Date.parse(campaign.ends_at ?? "");
  if (Number.isFinite(end) && end < now && !isShelfStamp(campaign.created_at, campaign.ends_at)) {
    return { kind: "event_ended", at: campaign.ends_at };
  }
  return null;
}

/**
 * Why a campaign is kept off the public list, or null when it belongs there.
 * Everything campaignEventOver retires, plus any ends_at that has passed,
 * except the shelf stamp on a real bill's campaign: that bill is still live
 * and its campaign lives as long as it does.
 */
/** @param {CampaignArgs} args @returns {{ kind: string, at: string } | null} */
export function campaignHiddenReason({ campaign, bill = null, eventDates = [], now = Date.now() }) {
  if (!campaign || campaign.is_standing) return null;
  const over = campaignEventOver({ campaign, bill, eventDates, now });
  if (over) return over;
  // An event still ahead (Hall County votes Dec. 10) keeps it listed whatever its shelf date says.
  if (eventDates.some((d) => d && !eventDayOver(d, now))) return null;
  const end = Date.parse(campaign.ends_at ?? "");
  if (!Number.isFinite(end) || end >= now) return null;
  if (isRealBill(bill) && isShelfStamp(campaign.created_at, campaign.ends_at)) return null;
  return { kind: "past_end", at: campaign.ends_at };
}

/** An alert whose event day is over or whose expiry has passed. */
/** @param {AlertLike | null | undefined} alert @param {number} [now] */
export function alertEventOver(alert, now = Date.now()) {
  if (!alert) return false;
  const exp = Date.parse(alert.expires_at ?? "");
  if (Number.isFinite(exp) && exp < now) return true;
  return alert.occurs_at ? eventDayOver(alert.occurs_at, now) : false;
}

/**
 * Whether an alert still asks members to act. Not once its event is over, not
 * when the campaign it fed has been retired, and not for an undated news item
 * with no bill behind it after UNDATED_ACTION_DAYS (a 113-day-old ND roundup
 * still said Action required). Pass campaignActive only when the alert has a
 * linked campaign.
 */
/** @param {AlertLike | null | undefined} alert @param {{ now?: number, campaignActive?: boolean }} [opts] */
export function alertActionLive(alert, { now = Date.now(), campaignActive } = {}) {
  if (!alert?.action_required) return false;
  if (alertEventOver(alert, now)) return false;
  if (campaignActive === false) return false;
  if (!alert.occurs_at && !alert.expires_at && !alert.bill_id) {
    const made = Date.parse(alert.created_at ?? "");
    if (Number.isFinite(made) && now - made > UNDATED_ACTION_DAYS * DAY) return false;
  }
  return true;
}

/** Posted less than a day before the event it announces (the NH Dec. 1 meetings were posted the night before). */
/** @param {AlertLike | null | undefined} alert */
export function isShortNotice(alert) {
  const at = Date.parse(alert?.occurs_at ?? "");
  const made = Date.parse(alert?.created_at ?? "");
  if (!Number.isFinite(at) || !Number.isFinite(made)) return false;
  const lead = at - made;
  return lead >= 0 && lead < DAY;
}
