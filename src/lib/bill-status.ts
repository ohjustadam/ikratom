// The rules live in scripts/lib/bill-status.mjs so the sync scripts and the site
// share one copy (docs/DECISIONS.md, "Business rules live in scripts/lib").
import { TERMINAL_STATUSES, companionMovedOn, isTerminalStatus, stoppedWithoutLaw } from "../../scripts/lib/bill-status.mjs";

export { companionMovedOn, isTerminalStatus, stoppedWithoutLaw };

// Canonical bill-status display labels + filter grouping.
//
// Two sync sources write the "in committee" stage under different strings:
// OpenStates (`sync-bills.mjs`) writes `committee`; LegiScan (`sync-bills-via-legiscan.mjs`,
// datasets, the AI verifier, momentum scoring) writes `in_committee`. They are the
// SAME stage — group them at the display layer so a bill never renders a raw
// `in_committee` and the status filter offers a single "In committee" option that
// matches both. `vetoed`/`failed` are writable (LegiScan code 7 / dead-signal) but
// were previously unlabeled, so they fell through to the raw string and were
// effectively unfilterable.
export const BILL_STATUS_LABELS: Record<string, string> = {
  introduced: "Introduced",
  committee: "In committee",
  in_committee: "In committee",
  in_chamber: "On the floor",
  passed_chamber: "Passed chamber",
  enacted: "Enacted",
  vetoed: "Vetoed",
  dead: "Dead",
  failed: "Failed",
  session_ended: "Session ended",
};

// Stable display order for the filter dropdown.
const STATUS_ORDER = [
  "introduced",
  "committee",
  "in_committee",
  "in_chamber",
  "passed_chamber",
  "session_ended",
  "enacted",
  "vetoed",
  "dead",
  "failed",
];

export function billStatusLabel(status: string | null | undefined): string | null {
  if (!status) return null;
  return BILL_STATUS_LABELS[status] ?? status;
}

type SessionFields = { status?: string | null; session_sine_die?: boolean | null };

// A bill whose session adjourned while it was still open must not read as alive.
// A terminal status always wins: a law stays a law, and "dead" is never inferred
// from a calendar (#1129). scripts/lib/review-dates.mjs decides who gets the flag.
export function billSessionEnded(b: SessionFields): boolean {
  return b.session_sine_die === true && !TERMINAL_STATUSES.has(b.status ?? "");
}

// The status a reader sees and filters on. The stored status stays as synced.
export function effectiveBillStatus(b: SessionFields): string | null {
  return billSessionEnded(b) ? "session_ended" : (b.status ?? null);
}

export function billDisplayStatus(b: SessionFields): string | null {
  return billStatusLabel(effectiveBillStatus(b));
}

// Build deduped filter options from the statuses actually present, collapsing
// committee/in_committee into one "In committee" option. The returned `value`
// is a representative raw status; matching is done by label via billStatusMatches.
export function billStatusFilterOptions(
  statuses: (string | null | undefined)[],
): { value: string; label: string }[] {
  const present = new Set(statuses.filter(Boolean) as string[]);
  const seen = new Map<string, string>(); // label -> representative raw value
  for (const raw of STATUS_ORDER) {
    if (!present.has(raw)) continue;
    const label = BILL_STATUS_LABELS[raw] ?? raw;
    if (!seen.has(label)) seen.set(label, raw);
  }
  // Any unrecognized raw values still get an option.
  for (const raw of present) {
    if (STATUS_ORDER.includes(raw)) continue;
    const label = BILL_STATUS_LABELS[raw] ?? raw;
    if (!seen.has(label)) seen.set(label, raw);
  }
  return Array.from(seen, ([label, value]) => ({ value, label }));
}

// True when a bill's status belongs to the same display group as the selected
// filter value (so the "In committee" option matches both committee variants).
export function billStatusMatches(
  billStatus: string | null | undefined,
  filterValue: string,
): boolean {
  if (filterValue === "all") return true;
  const want = BILL_STATUS_LABELS[filterValue] ?? filterValue;
  const have = billStatus ? BILL_STATUS_LABELS[billStatus] ?? billStatus : null;
  return have === want;
}

// Both sync sources can write a row for one bill, and a reader shouldn't see it
// twice with two statuses. Same rule as billTwinKey in scripts/lib/bill-status.mjs.
const TWIN_RANK: Record<string, number> = { enacted: 3, vetoed: 2, dead: 1 };

type TwinFields = {
  state: string | null;
  bill_number: string | null;
  status: string | null;
  last_action_at: string | null;
};

export function collapseBillTwins<T extends TwinFields>(bills: T[]): T[] {
  const best = new Map<string, T>();
  const rank = (b: T) => TWIN_RANK[b.status ?? ""] ?? 0;
  const undated: T[] = [];
  for (const b of bills) {
    if (!b.last_action_at) {
      undated.push(b);
      continue;
    }
    const number = (b.bill_number ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase().replace(/^([A-Z]+)0+/, "$1");
    const key = `${b.state}|${number}|${b.last_action_at.slice(0, 10)}`;
    const seen = best.get(key);
    if (!seen || rank(b) > rank(seen)) best.set(key, b);
  }
  return [...best.values(), ...undated];
}
