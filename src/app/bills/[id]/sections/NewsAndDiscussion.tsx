import type { BillPageCtx } from "../bill-page-data";
import Link from "@/components/Link";

export function NewsAndDiscussion({ ctx }: { ctx: BillPageCtx }) {
  const { bill, forumThread, newsCoverage } = ctx;
  return (
    <>
      {/* News coverage — every news article we've scraped that's been
          linked to this bill via the policy_alerts → bill_id chain.
          Deduplicated heavily so syndicated News12 / Newsday copies
          collapse into a single entry. Tells the bill's story
          chronologically. */}
      {newsCoverage.length > 0 && (
        <section className="mb-6 rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-300">
              📰 News coverage · {newsCoverage.length}
            </h2>
            <span className="text-[10px] text-zinc-500">deduped across syndications</span>
          </div>
          <p className="mt-1 text-[11px] text-zinc-500">
            Every news article we&apos;ve indexed that mentions this bill or its underlying event, oldest at the bottom.
          </p>
          <ul className="mt-3 space-y-2">
            {newsCoverage.map((n) => (
              <li key={n.id}>
                <Link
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
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Community discussion — every active anti/pro state/federal bill
          gets an auto-posted forum thread (see scripts/auto-post-bills-to-forum.mjs).
          Surfacing the link here makes the comments discoverable from
          /bills/<id>. Falls back to "start the discussion" when no thread
          exists yet. */}
      {forumThread ? (
        <section className="mb-6 rounded-lg border border-sky-700/40 bg-sky-950/15 p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-sky-300">
              💬 Community discussion
            </h2>
            <span className="text-[10px] text-zinc-500">
              {forumThread.post_count === 0 ? "no replies yet — be first" : `${forumThread.post_count} repl${forumThread.post_count === 1 ? "y" : "ies"}`}
              {forumThread.last_activity_at && forumThread.post_count > 0 && (
                <span> · last {new Date(forumThread.last_activity_at).toLocaleDateString()}</span>
              )}
            </span>
          </div>
          <a
            href={`/forum/${(forumThread.state ?? "federal").toLowerCase()}/${forumThread.id}`}
            className="mt-2 block rounded-md border border-sky-800/30 bg-zinc-950/40 px-3 py-2 text-sm text-zinc-100 hover:border-sky-500"
          >
            {forumThread.title.length > 110 ? forumThread.title.slice(0, 110) + "…" : forumThread.title}
            <span className="ml-2 text-xs text-sky-300">Join thread →</span>
          </a>
          <p className="mt-2 text-[11px] text-zinc-500">
            Native comments on the {(forumThread.state ?? "federal").toUpperCase()} forum. Reply with on-the-ground updates, hearing audio, or coordination — visible to every iKratom member.
          </p>
        </section>
      ) : (bill.kratom_relevance === "anti" || bill.kratom_relevance === "pro") && bill.scope === "state" && bill.state && (
        <section className="mb-6 rounded-lg border border-zinc-800 bg-zinc-950/40 p-4">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400">
            💬 Community discussion
          </h2>
          <p className="mt-1 text-[11px] text-zinc-500">
            No forum thread for this bill yet. The auto-poster picks up active anti/pro state bills hourly. Want to start the discussion now?
          </p>
          <a
            href={`/forum/${bill.state.toLowerCase()}/new`}
            className="mt-2 inline-block rounded-md border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:border-emerald-500 hover:text-emerald-300"
          >
            Start a thread on /forum/{bill.state} →
          </a>
        </section>
      )}

    </>
  );
}
