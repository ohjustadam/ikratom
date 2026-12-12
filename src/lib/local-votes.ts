/**
 * Shared wording + matching for local kratom votes, used by /calendar, its
 * .ics feed and the meeting page (PJ, round 5: bug 8/9 and idea 8).
 *
 * Two tables meet here:
 *   - local_vote_watches (0341, Before the Vote): a place where a vote is still
 *     pending, sometimes with the date it is expected;
 *   - local_vote_outcomes (0210): what a vote decided. outcome='passed' means
 *     the MEASURE (usually a ban or a restriction) passed, which is a loss for
 *     advocates, never a win (memory local-vote-outcomes-semantics). So the
 *     labels below name the measure, not a side.
 */

export type WatchStage = "proposed" | "first_reading" | "hearing" | "final_vote" | "other";

const STAGE_LABEL: Record<WatchStage, string> = {
  proposed: "kratom vote expected",
  first_reading: "kratom ordinance, first reading",
  hearing: "kratom public hearing",
  final_vote: "kratom final vote",
  other: "kratom item on the agenda",
};

export function watchStageLabel(stage: string | null | undefined): string {
  return STAGE_LABEL[(stage ?? "other") as WatchStage] ?? STAGE_LABEL.other;
}

/** "Hall County, GA: kratom public hearing" */
export function watchTitle(w: { place: string; state: string | null; stage: string | null }): string {
  return `${w.place}${w.state ? `, ${w.state}` : ""}: ${watchStageLabel(w.stage)}`;
}

/** How a recorded outcome reads. Names the measure, never a winner. */
export function outcomeLabel(outcome: string | null | undefined): string {
  switch (outcome) {
    case "passed": return "measure passed";
    case "failed": return "measure failed";
    case "tabled": return "measure tabled";
    default: return outcome ? `result: ${outcome}` : "no result recorded yet";
  }
}

/* ── Place matching ─────────────────────────────────────────────────────────
 * Mirrors placeKey/coreKeys in scripts/lib/vote-watch.mjs, which the writers
 * use (tests/local-votes.test.ts pins the two together). Duplicated rather than
 * imported because that module pulls the whole gazetteer into the page bundle.
 */
const ST_SUFFIX = /,\s*([A-Za-z]{2})\s*$/;

function placeKey(s: string | null | undefined): string {
  return String(s ?? "")
    .replace(ST_SUFFIX, "")
    .toLowerCase()
    .replace(/^\s*(?:the\s+)?(?:city|town|village|borough|township)\s+of\s+/, "")
    .replace(/\bsaint\b/g, "st")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function coreKey(s: string): string {
  return placeKey(s).replace(/\b(county|parish|borough|city|town|village|township)\b/g, " ").replace(/\s+/g, " ").trim();
}

/** "Pocatello and Chubbuck, ID" -> ["pocatello", "chubbuck"]; "Whatcom County, WA" -> ["whatcom"]. */
export function localityKeys(s: string | null | undefined): string[] {
  return String(s ?? "").replace(ST_SUFFIX, "").split(/\s*(?:,|\/|&|\band\b)\s*/i).map(coreKey).filter((k) => k.length >= 2);
}

export type OutcomeRow = {
  state: string | null;
  locality: string | null;
  vote_date: string; // YYYY-MM-DD
  outcome: string | null;
  measure: string | null;
  source_url: string | null;
};

const DAY = 86_400_000;
// News often dates a vote a day off the official meeting, and a vote can be
// continued to a special session a few days later. Wider than this and a
// neighbouring town's vote the following week could be shown instead.
const BEFORE_DAYS = 1;
const AFTER_DAYS = 4;

/**
 * The recorded outcome for a meeting: same state (or an outcome with no state),
 * same place, voted within [-1, +4] days of the meeting's Eastern date. The
 * closest date wins. Null when nothing matches, which the page shows as
 * "No result recorded yet".
 */
export function matchMeetingOutcome<T extends OutcomeRow>(
  meeting: { state: string | null; locality: string | null; meeting_at: string },
  outcomes: T[],
): T | null {
  const keys = localityKeys(meeting.locality);
  const at = Date.parse(meeting.meeting_at);
  if (keys.length === 0 || !Number.isFinite(at)) return null;
  const meetingDay = Date.parse(
    new Date(at).toLocaleDateString("en-CA", { timeZone: "America/New_York" }) + "T12:00:00Z",
  );
  let best: T | null = null;
  let bestGap = Infinity;
  for (const o of outcomes) {
    if (o.state && meeting.state && o.state !== meeting.state) continue;
    if (!localityKeys(o.locality).some((k) => keys.includes(k))) continue;
    const gap = (Date.parse(o.vote_date + "T12:00:00Z") - meetingDay) / DAY;
    if (!Number.isFinite(gap) || gap < -BEFORE_DAYS || gap > AFTER_DAYS) continue;
    if (Math.abs(gap) < bestGap) { best = o; bestGap = Math.abs(gap); }
  }
  return best;
}

/** The date window to read outcomes for a meeting (Eastern days, inclusive). */
export function outcomeWindow(meetingAt: string): { from: string; to: string } {
  const at = Date.parse(meetingAt);
  const ymd = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  return { from: ymd(at - (BEFORE_DAYS + 1) * DAY), to: ymd(at + (AFTER_DAYS + 1) * DAY) };
}
