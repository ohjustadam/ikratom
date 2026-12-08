/**
 * Pure helpers for the per-official kratom vote tally (State HQ officials list).
 * No server-only imports, so tests can load them directly.
 */

/**
 * PostgREST sends `.in()` lists in the URL, and the tally used to put every
 * official in a state into one request: New Hampshire's 419 ids made a ~16 KB
 * URL. Production accepted it, but it failed from a plain Node client after
 * 8 s in testing (2026-10-13), so it was one proxy limit away from silently
 * dropping a state's votes. 100 uuids is ~3.7 KB of URL anywhere.
 */
export const VOTE_ID_CHUNK = 100;

export function chunk<T>(items: T[], size: number): T[][] {
  if (size < 1) throw new Error("chunk size must be >= 1");
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export type VoteTally = { restrict: number; protect: number; total: number };

/**
 * What a roll call voted on. Only a vote on the bill itself (passage, a
 * reading, do pass, concurrence, an override) says which way a member went
 * on kratom. A yes on an AMENDMENT to an anti bill can be a vote to soften it:
 * LA Rep. Egan voted yes on his own whole-leaf exemption to the SB 154 ban and
 * on a regulate-instead amendment, and both used to count as "voted to
 * restrict kratom" (PJ, 2026-12-08). Procedural and unclear votes carry no
 * direction either.
 */
export type MotionKind = "bill" | "amendment" | "procedural" | "unclear";

const ON_THE_BILL = /(as amended|with amendments?|with substitute|passage|passed|\bpass\b|third reading|3rd reading|fourth reading|read (a )?third time|do pass|ought to pass|concur|repass|override|recommends? (reporting|passage|pass)|favorabl|reported (from|with)|agreed? to .*substitute|enrollment|final)/;
const AMENDMENT = /(amendment|\bamdt\b|\bam ?#|\bam\d|\bamend\b)/;
const PROCEDURAL = /(table|postpone|recommit|refer|reconsider|co-?authors?|calendar|dispens|suspend|adjourn|previous question|continue)/;
const ADOPTS_MEASURE = /(vote: adoption|adopt(ion of)? (the )?(bill|resolution|conference|report))/;

export function motionKind(motion: string | null | undefined): MotionKind {
  const m = String(motion ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  if (!m) return "unclear";
  if (AMENDMENT.test(m) && !ON_THE_BILL.test(m)) return "amendment";
  if (ON_THE_BILL.test(m) || ADOPTS_MEASURE.test(m)) return "bill";
  if (PROCEDURAL.test(m)) return "procedural";
  return "unclear";
}

export type VoteDirection = "restrict" | "protect" | "missed" | "none";

/** Which way one member's vote went on kratom, or "none" when the motion doesn't say. */
export function voteDirection(motion: string | null | undefined, voteValue: number | null | undefined, relevance: string | null | undefined): VoteDirection {
  if (voteValue === 3 || voteValue === 4) return "missed";
  if (motionKind(motion) !== "bill") return "none";
  if (relevance === "anti") return voteValue === 1 ? "restrict" : voteValue === 2 ? "protect" : "none";
  if (relevance === "pro") return voteValue === 1 ? "protect" : voteValue === 2 ? "restrict" : "none";
  return "none";
}

type Relevance = { kratom_relevance: string | null };
type MaybeArray<T> = T | T[] | null;
export type VoteMemberRow = {
  legislator_id: string | null;
  vote_value: number | null;
  bill_votes: MaybeArray<{ motion?: string | null; bills: MaybeArray<Relevance> }>;
};

const first = <T,>(v: MaybeArray<T>): T | null => (Array.isArray(v) ? v[0] ?? null : v);

/**
 * Votes per official, and how many of them, on the bill itself, restricted
 * kratom (a yes on an anti bill, a no on a pro bill) or protected it.
 */
export function tallyKratomVotes(rows: VoteMemberRow[]): Record<string, VoteTally> {
  const out: Record<string, VoteTally> = {};
  for (const r of rows) {
    if (!r.legislator_id) continue;
    const bv = first(r.bill_votes);
    const b = bv ? first(bv.bills) : null;
    if (!b) continue;
    const cur = (out[r.legislator_id] ??= { restrict: 0, protect: 0, total: 0 });
    cur.total++;
    const d = voteDirection(bv?.motion, r.vote_value, b.kratom_relevance);
    if (d === "restrict") cur.restrict++;
    else if (d === "protect") cur.protect++;
  }
  return out;
}
