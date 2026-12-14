import type { StateCtx } from "../state-ctx";
import Link from "@/components/Link";
import { VotesComing } from "../VotesComing";
export function MeetingsAndVotes({ ctx }: { ctx: StateCtx }) {
  const { stateName, meetings, pastMeetings, votes } = ctx;
  return (
    <>
      {/* Before the Vote: local votes still pending here. A snapshot stored
          before this field existed has no `votes`, hence the `votes = []` default in state-ctx-1.ts. */}
      <VotesComing votes={votes} meetings={meetings} stateName={stateName} />

      {/* Recent past meetings (last 14 days, kratom-confirmed). Critical
          for the Suffolk County case: vote happened 2 days ago. The page
          would otherwise miss it entirely (the "next 90 days" filter only
          shows future meetings). */}
      {pastMeetings.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-orange-300">
            Just happened · last 14 days
          </h2>
          <ul className="space-y-2">
            {pastMeetings.map((m: { id: string; locality: string | null; body_name: string | null; meeting_at: string; agenda_url: string | null }) => {
              const when = new Date(m.meeting_at);
              const daysAgo = Math.floor((Date.now() - when.getTime()) / 86_400_000);
              return (
                <li key={m.id}>
                  <Link
                    href={`/meetings/${m.id}`}
                    className="block rounded-md border border-orange-700/40 bg-orange-950/15 p-3 hover:border-orange-500"
                  >
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="rounded bg-orange-900/40 px-1.5 py-0.5 text-[10px] font-bold uppercase text-orange-300">
                        {daysAgo === 0 ? "today" : daysAgo === 1 ? "yesterday" : `${daysAgo}d ago`}
                      </span>
                      <span className="font-semibold text-zinc-100">
                        {m.locality}{m.body_name ? ` · ${m.body_name}` : ""}
                      </span>
                      <span className="ml-auto text-[10px] text-zinc-500">
                        {when.toLocaleString(undefined, { month: "short", day: "numeric" })}
                      </span>
                    </div>
                    <p className="mt-1 text-[10px] text-zinc-500">
                      Recent local meeting where kratom appeared on the agenda. Click for outcome + follow-up coverage.
                    </p>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Upcoming meetings */}
      {meetings.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-amber-300">
            Upcoming meetings · next 90 days
          </h2>
          <ul className="space-y-2">
            {meetings.map((m) => {
              const when = new Date(m.meeting_at);
              const days = Math.ceil((when.getTime() - Date.now()) / 86_400_000);
              return (
                <li key={m.id}>
                  <Link
                    href={`/meetings/${m.id}`}
                    className="block rounded-md border border-amber-700/30 bg-amber-950/10 p-3 hover:border-amber-500"
                  >
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="rounded bg-amber-900/40 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-300">
                        in {days}d
                      </span>
                      <span className="font-semibold text-zinc-100">
                        {m.locality}{m.body_name ? ` · ${m.body_name}` : ""}
                      </span>
                      <span className="ml-auto text-[10px] text-zinc-500">
                        {when.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                      </span>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

    </>
  );
}