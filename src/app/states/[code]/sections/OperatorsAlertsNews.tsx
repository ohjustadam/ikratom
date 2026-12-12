import type { StateCtx } from "../state-ctx";
import Link from "@/components/Link";
export function OperatorsAlertsNews({ ctx }: { ctx: StateCtx }) {
  const { codeUpper, stateName, news, stateOperators, freshAlerts } = ctx;
  return (
    <>
      {/* State operators — legislators primary-sponsoring cluster-
          membered bills here. Shows who's running the local arm of
          the coordinated operations. Sorted by cluster-count then
          bill-count; ≥1 cluster filter. Limit 8. */}
      {stateOperators.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-2 text-sm font-bold uppercase tracking-wider text-red-300">
            🕸 State operators · who&apos;s running the operations here
          </h2>
          <p className="mb-3 text-[11px] text-zinc-500">
            Legislators primary-sponsoring bills in {codeUpper} that match a detected coordinated
            operation. Multi-operation operators are the most networked actors locally.
          </p>
          <ul className="space-y-1.5">
            {stateOperators.slice(0, 8).map((o) => (
              <li key={o.legislator_id} className="rounded border border-red-700/30 bg-red-950/10 px-3 py-1.5 text-[11px]">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <Link href={`/legislators/${o.legislator_id}/briefing`} className="font-semibold text-red-100 hover:underline">
                    {o.full_name}
                  </Link>
                  <span className="rounded bg-zinc-900/60 px-1.5 py-0.5 font-mono text-[9px] uppercase text-zinc-300">
                    {o.role.replace(/_/g, " ")}
                  </span>
                  {o.party && (
                    <span className="text-[10px] text-zinc-500">{o.party}</span>
                  )}
                  <span className="ml-auto font-mono text-[10px] text-zinc-300">
                    <strong>{o.cluster_slugs.length}</strong> op{o.cluster_slugs.length === 1 ? "" : "s"} · <strong>{o.bill_count}</strong> bill{o.bill_count === 1 ? "" : "s"}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap gap-1 text-[10px]">
                  {o.cluster_slugs.slice(0, 4).map((slug) => (
                    <Link
                      key={slug}
                      href={`/intel/operations/${slug}`}
                      className="rounded bg-zinc-900/60 px-1.5 py-0.5 font-mono text-zinc-300 hover:text-emerald-400"
                    >
                      {slug.replace(/_/g, " ")}
                    </Link>
                  ))}
                  {o.cluster_slugs.length > 4 && (
                    <span className="text-zinc-500">+ {o.cluster_slugs.length - 4} more</span>
                  )}
                </div>
              </li>
            ))}
            {stateOperators.length > 8 && (
              <li className="pt-1 text-[10px] text-zinc-500">
                + {stateOperators.length - 8} more state operators not shown.
              </li>
            )}
          </ul>
        </section>
      )}

      {/* Recent alerts */}
      {freshAlerts.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-red-300">
            Recent alerts · last 30 days
          </h2>
          <ul className="space-y-2">
            {freshAlerts.map((a) => {
              const when = new Date(a.created_at);
              const daysAgo = Math.floor((Date.now() - when.getTime()) / 86_400_000);
              return (
                <li key={a.id} className={`rounded-md border p-3 ${
                  a.severity === "critical"
                    ? "border-red-700/40 bg-red-950/10"
                    : "border-amber-700/30 bg-amber-950/10"
                }`}>
                  <div className="flex items-baseline gap-2">
                    <span className={`text-xs ${a.severity === "critical" ? "text-red-300" : "text-amber-300"}`}>
                      {a.severity === "critical" ? "🚨" : "⚠️"}
                    </span>
                    <p className="flex-1 text-sm font-semibold text-zinc-100">{a.title}</p>
                    <span className="text-[10px] text-zinc-500">{daysAgo}d ago</span>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* News coverage in this state — last 60d, deduped across syndicates.
          Same chain logic as /bills/[id] but state-wide rather than bill-
          scoped. Owner directive 2026-05-14: 'we have so much information
          that has context to correlate to each other... putting them
          together and telling their stories.' */}
      {news.length > 0 && (
        <section className="mb-8">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-300">
              📰 News in {stateName} · {news.length}
            </h2>
            <span className="text-[10px] text-zinc-500">last 60 days, deduped</span>
          </div>
          <p className="mt-1 text-[11px] text-zinc-500">
            Every news article we&apos;ve indexed mentioning kratom + {stateName}. Collapsed across syndicates (News12 affiliates, AOL/MSN echoes) to one entry per real story.
          </p>
          <ul className="mt-3 space-y-2">
            {news.map((n) => (
              <li key={n.id}>
                {/* Internal-circle rule: state pages link to OUR news reader;
                    the original source link lives on /news/[id] only. */}
                <a
                  href={`/news/${n.id}`}
                  className="block rounded-md border border-zinc-800 bg-zinc-950/60 p-3 hover:border-emerald-500"
                >
                  <div className="flex flex-wrap items-baseline gap-2 text-[11px]">
                    {n.source_name && (
                      <span className="rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-zinc-300">
                        {n.source_name}
                      </span>
                    )}
                    {n.published_at && (
                      <span className="text-zinc-500">
                        {new Date(n.published_at).toLocaleDateString()}
                      </span>
                    )}
                    <span className="ml-auto text-emerald-400">read →</span>
                  </div>
                  <p className="mt-1 text-sm font-medium text-zinc-100 line-clamp-2">
                    {n.title}
                  </p>
                  {n.summary && (
                    <p className="mt-1 text-[11px] text-zinc-500 line-clamp-2">
                      {n.summary.slice(0, 200)}
                    </p>
                  )}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer className="mt-10 rounded-md border border-zinc-800 bg-zinc-950/40 p-4 text-xs text-zinc-400">
        <p className="font-semibold text-zinc-200">Want to organize in {stateName}?</p>
        <p className="mt-1">
          Sign up, pick &ldquo;{stateName}&rdquo; in your profile, and you&apos;ll get
          push notifications the moment a bill moves, a hearing is announced,
          or a city council puts kratom on the agenda.
          {" "}<Link href="/signup" className="font-semibold text-emerald-400 hover:underline">
            Join iKratom →
          </Link>
        </p>
      </footer>
    </>
  );
}