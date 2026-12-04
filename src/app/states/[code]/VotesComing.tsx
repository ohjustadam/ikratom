import Link from "@/components/Link";

/**
 * "Votes coming up": local kratom votes still pending in this state (Before
 * the Vote, migrations 0341/0343). A watch opens when a news story says a city
 * or county is weighing kratom rules; it closes when a story reports the vote.
 * Only watches whose state the story itself proves are passed in, so a place
 * filed under the wrong state never shows here.
 */
export type VoteWatchRow = {
  id: string;
  place: string;
  stage: string;
  next_vote_date: string | null;
  first_alert_id: string | null;
  last_alert_id: string | null;
  meeting_id: string | null;
  last_seen_at: string;
};

const STAGE: Record<string, string> = {
  proposed: "Proposed",
  first_reading: "Passed a first reading",
  hearing: "Public hearing",
  final_vote: "Final vote",
  other: "Under discussion",
};

function shortDate(iso: string) {
  return new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString("en-US", {
    timeZone: "America/New_York", month: "short", day: "numeric",
  });
}

export function VotesComing({ votes, meetings, stateName }: {
  votes: VoteWatchRow[];
  meetings: Array<{ id: string; meeting_at: string }>;
  stateName: string;
}) {
  if (votes.length === 0) return null;
  const meetingAt = new Map(meetings.map((m) => [m.id, m.meeting_at]));
  return (
    <section id="votes-coming" className="mb-8 scroll-mt-20">
      <h2 className="mb-1 text-sm font-bold uppercase tracking-wider text-rose-300">
        Votes coming up · local
      </h2>
      <p className="mb-3 text-xs text-zinc-400">
        Cities and counties in {stateName} weighing kratom rules right now. Speak up before they vote.
      </p>
      <ul className="space-y-2">
        {votes.map((v) => {
          // Only an APPROVED meeting gives a date we stand behind; it is in `meetings`.
          const at = v.meeting_id ? meetingAt.get(v.meeting_id) ?? null : null;
          const date = at ?? v.next_vote_date;
          // A date that has passed with the watch still open: the outcome is not reported yet.
          const past = !!date && new Date(date.length === 10 ? `${date}T23:59:59Z` : date).getTime() < Date.now();
          const story = v.last_alert_id ?? v.first_alert_id;
          return (
            <li key={v.id} className="rounded-md border border-rose-700/40 bg-rose-950/15 p-3">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="rounded bg-rose-900/40 px-1.5 py-0.5 text-[10px] font-bold uppercase text-rose-300">
                  {STAGE[v.stage] ?? STAGE.other}
                </span>
                <span className="font-semibold text-zinc-100">{v.place}</span>
                <span className="ml-auto text-[10px] text-zinc-400">
                  {!date ? "Date not set yet" : past ? `Was set for ${shortDate(date)}` : `Vote ${shortDate(date)}`}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap gap-3 text-xs">
                {at && v.meeting_id && (
                  <Link href={`/meetings/${v.meeting_id}`} className="font-semibold text-rose-300 hover:underline">
                    Meeting details and how to speak →
                  </Link>
                )}
                {story && (
                  <Link href={`/alerts/${story}`} className="text-zinc-300 hover:underline">
                    Read the story
                  </Link>
                )}
                <span className="text-zinc-500">Last news {shortDate(v.last_seen_at)}</span>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-[11px] text-zinc-500">
        Members in {stateName} get a notice when a new one opens, and reminders once the date is set.
      </p>
    </section>
  );
}
