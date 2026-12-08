import { unstable_cache } from "next/cache";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { matchMeetingOutcome, outcomeLabel, outcomeWindow, type OutcomeRow } from "@/lib/local-votes";

type Meeting = { id: string; state: string | null; locality: string | null; meeting_at: string };

// Public rows only (local_vote_outcomes is world-readable, 0210), so one
// cookieless cached read per meeting, like the rest of this page.
const getOutcomes = unstable_cache(
  async (state: string | null, from: string, to: string): Promise<OutcomeRow[]> => {
    const sb = createServiceRoleClient();
    let q = sb
      .from("local_vote_outcomes")
      .select("state, locality, vote_date, outcome, measure, source_url")
      .gte("vote_date", from)
      .lte("vote_date", to)
      .limit(50);
    // Some outcome rows carry no state; the matcher still requires the place.
    if (state && /^[A-Z]{2}$/.test(state)) q = q.or(`state.eq.${state},state.is.null`);
    const { data } = await q;
    return (data ?? []) as OutcomeRow[];
  },
  ["meeting-outcome"],
  { revalidate: 900, tags: ["meeting-detail"] },
);

const TONE: Record<string, string> = {
  passed: "border-red-700/50 bg-red-950/20 text-red-200",
  failed: "border-emerald-700/50 bg-emerald-950/20 text-emerald-200",
  tabled: "border-amber-700/50 bg-amber-950/20 text-amber-200",
};

/**
 * What an ended meeting decided (PJ round 5 bug 9: Whatcom County showed
 * "Ended" and nothing after). Reads the recorded outcome for this place within
 * a few days of the meeting. outcome='passed' is the MEASURE passing, usually
 * a ban (memory local-vote-outcomes-semantics), so the label names the measure.
 */
export async function MeetingResult({ meeting }: { meeting: Meeting }) {
  const { from, to } = outcomeWindow(meeting.meeting_at);
  const outcome = matchMeetingOutcome(meeting, await getOutcomes(meeting.state, from, to));

  if (!outcome) {
    return (
      <section className="mb-6 rounded-md border border-zinc-800 bg-zinc-950/40 p-4">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-300">Result</h2>
        <p className="mt-1 text-sm text-zinc-400">
          No result recorded yet. It shows here once the vote is reported.
        </p>
      </section>
    );
  }

  const when = new Date(outcome.vote_date + "T12:00:00Z").toLocaleDateString("en-US", {
    month: "long", day: "numeric", timeZone: "UTC",
  });
  return (
    <section className={`mb-6 rounded-md border p-4 ${TONE[outcome.outcome ?? ""] ?? "border-zinc-800 bg-zinc-950/40 text-zinc-200"}`}>
      <h2 className="text-sm font-semibold uppercase tracking-wider">
        Result: kratom {outcomeLabel(outcome.outcome)} ({when})
      </h2>
      {outcome.measure && <p className="mt-1 text-sm">{outcome.measure}</p>}
      {outcome.source_url && (
        <a href={outcome.source_url} target="_blank" rel="noopener noreferrer"
          className="mt-2 inline-block text-xs underline opacity-80 hover:opacity-100">
          Source →
        </a>
      )}
    </section>
  );
}
