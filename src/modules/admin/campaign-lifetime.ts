// PLAIN module: the "How long it stays open" line on the campaign edit form,
// and reading the End date field. The rule itself lives in
// scripts/lib/dated-expiry.mjs (rotatingEndDecision), shared with the janitor.

import {
  EXTEND_DAYS, isRealBill, isShelfStamp, MAX_LIFE_DAYS, RECENT_SEND_DAYS, SHELF_DAYS,
} from "../../../scripts/lib/dated-expiry.mjs";

const DAY = 86_400_000;
const fmt = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" });

export type LifetimeInput = {
  is_standing?: boolean | null;
  auto_generated?: boolean | null;
  created_at?: string | null;
  ends_at?: string | null;
  bill?: { scope?: string | null; title?: string | null } | null;
};

/** One plain sentence: when this campaign closes on its own, and how to change that. */
export function campaignLifetimeNote(c: LifetimeInput): string {
  if (c.is_standing) return "Stays open until you close it (Keep open forever is ticked).";
  if (isRealBill(c.bill)) {
    return "Stays open while its bill is alive. It closes when the bill dies, becomes law, or the session ends.";
  }
  if (!c.ends_at) {
    return c.auto_generated
      ? `Gets an end date ${SHELF_DAYS} days after it started on the next daily run.`
      : "Stays open until you close it or set an end date.";
  }
  if (c.auto_generated && c.created_at && isShelfStamp(c.created_at, c.ends_at)) {
    const cap = new Date(Date.parse(c.created_at) + MAX_LIFE_DAYS * DAY).toISOString();
    return `Closes ${fmt(c.ends_at)}. If letters went out in the last ${RECENT_SEND_DAYS} days it stays open ${EXTEND_DAYS} more days at a time, up to ${fmt(cap)}. Set your own end date, or tick Keep open forever, to change that.`;
  }
  return `Closes ${fmt(c.ends_at)} (a set date: it is not extended).`;
}

/** The End date field as YYYY-MM-DD in Eastern time, for <input type="date">. */
export function endDateInputValue(endsAt: string | null | undefined): string {
  if (!endsAt) return "";
  const t = Date.parse(endsAt);
  if (!Number.isFinite(t)) return "";
  return new Date(t).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

/**
 * The End date the form sent: undefined = unchanged (leave the column alone,
 * so saving an auto campaign never turns its timer into a fixed date), null =
 * cleared, else the end of that day in Eastern time.
 */
export function readEndDate(formData: FormData): string | null | undefined {
  if (!formData.has("ends_at")) return undefined;
  const now = String(formData.get("ends_at") ?? "").trim();
  const was = String(formData.get("ends_at_was") ?? "").trim();
  if (now === was) return undefined;
  if (!now) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(now)) return undefined;
  const t = Date.parse(`${now}T23:59:00-05:00`);
  return Number.isFinite(t) ? new Date(t).toISOString() : undefined;
}
