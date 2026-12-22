/**
 * seat-turnover.ts — what a profile says about a seat that is on the ballot
 * or changing hands (the officials-turnover engine, migration 0277).
 *
 * Pure, so the copy for every ledger state is pinned by
 * tests/seat-turnover.test.ts. Facts only: a seat on the ballot, who won it,
 * the day the term changes hands. No outlook, no labels, nothing about
 * parties: the platform is nonpartisan.
 */

export type SeatElection = {
  election_date: string;
  kind: "regular" | "special" | "runoff" | "vacancy";
  status: "on_ballot" | "needs_review" | "incumbent_reelected" | "successor_elected" | "swapped" | "cancelled" | "vacancy_review";
  handover_date: string | null;
  winner_name: string | null;
};

export type SeatBanner = { tone: "ballot" | "leaving" | "reelected" | "confirming"; title: string; detail: string };

/** Today in Eastern time as an ISO day — civic dates anchor to America/New_York. */
export function todayEastern(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(now);
}

/** "2026-11-18" → "November 18, 2026". The value is a calendar day, so format it in UTC. */
export function longDate(isoDay: string): string {
  return new Date(`${isoDay}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}

const REELECTED_SHOWN_DAYS = 60;
const plusDays = (isoDay: string, n: number) => new Date(Date.parse(`${isoDay}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Their term's last day has come and no official source has settled the seat yet (scripts/settle-officials.mjs moves the date once one has). */
export function confirmingBanner(termEnd: string | null | undefined, officialName: string, today: string): SeatBanner | null {
  if (!termEnd || termEnd > today) return null;
  return {
    tone: "confirming",
    title: "We're confirming this seat",
    detail: `The term we have on file for ${officialName} ended ${longDate(termEnd)}. We check official sources every day and update this page once one shows who holds the seat now.`,
  };
}

export function seatBanner(seat: SeatElection | null | undefined, officialName: string, today: string): SeatBanner | null {
  // A vacancy row is an admin's question (missing from the chamber's own list), never a public claim.
  if (!seat || seat.kind === "vacancy") return null;
  const election = longDate(seat.election_date);
  const handover = seat.handover_date ? longDate(seat.handover_date) : null;
  const shownUntil = plusDays(seat.election_date, REELECTED_SHOWN_DAYS);

  if (seat.status === "successor_elected") {
    if (seat.handover_date && seat.handover_date < today) return null; // the swap job takes it from here
    return {
      tone: "leaving",
      title: handover ? `Leaving office on ${handover}` : "Leaving office",
      detail: `${seat.winner_name ?? "A successor"} won this seat on ${election}. ${officialName} is still in office and can be contacted until then.`,
    };
  }
  if (seat.status === "incumbent_reelected") {
    if (today > shownUntil) return null;
    return { tone: "reelected", title: `Re-elected on ${election}`, detail: handover ? `The new term begins ${handover}.` : "The new term begins once the result is certified." };
  }
  if (seat.status !== "on_ballot" && seat.status !== "needs_review") return null;

  if (today > seat.election_date) {
    // No result read yet. Some chamber pages never carry one the reader can
    // parse, so "pending" ends on the handover day (or after 60 days): from
    // then the daily roster diffs say who holds the seat.
    if (today > (seat.handover_date ?? shownUntil)) return null;
    return { tone: "ballot", title: `Results pending for the ${election} election`, detail: `${officialName} remains in office until the winner takes office.` };
  }
  if (seat.kind === "runoff") {
    return { tone: "ballot", title: `A runoff for this seat is on the ${election} ballot`, detail: "The winner takes office once the result is certified." };
  }
  if (seat.kind === "special") {
    return { tone: "ballot", title: `A special election for this seat is on the ${election} ballot`, detail: "The winner takes office once the result is certified." };
  }
  return {
    tone: "ballot",
    title: `This seat is on the ${election} ballot`,
    detail: handover ? `The winner takes office ${handover}. ${officialName} serves until then.` : `${officialName} serves until the winner takes office.`,
  };
}
