import type { BriefingCtx } from "../briefing-ctx";
export function NewsAndCommittees({ ctx }: { ctx: BriefingCtx }) {
  const { committees, newsMentions, sponsoredBillNews } = ctx;
  return (
    <>
      {/* ── News mentions (Phase 3 D4 Phase 1) ─────────────────── */}
      {newsMentions.length > 0 && (
        <section className="mb-6 rounded-lg border border-sky-500/30 bg-sky-950/10 p-5">
          <h2 className="mb-2 flex flex-wrap items-baseline gap-2 text-xs font-semibold uppercase tracking-wider text-sky-300">
            📰 News mentions
            <span className="text-[10px] font-normal text-zinc-500">
              ({newsMentions.length} article{newsMentions.length === 1 ? "" : "s"})
            </span>
          </h2>
          <p className="text-[11px] text-zinc-400">
            Articles in our kratom-policy news index that named this legislator. Match is exact-name or title+lastname, state-scoped to reduce false positives.
          </p>
          <ul className="mt-3 space-y-2">
            {newsMentions.slice(0, 10).map((m) => (
              <li key={m.news_id}>
                <a
                  href={m.url ?? `#`}
                  target={m.url ? "_blank" : undefined}
                  rel={m.url ? "noopener noreferrer" : undefined}
                  className="block rounded-md border border-sky-700/20 bg-zinc-950/40 p-2.5 transition hover:border-sky-500"
                >
                  <div className="flex flex-wrap items-baseline gap-2 text-[11px]">
                    <span className="font-semibold text-zinc-100">
                      {m.news_title.slice(0, 140)}{m.news_title.length > 140 ? "…" : ""}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-baseline gap-2 text-[10px] text-zinc-500">
                    {m.source_name && <span>{m.source_name}</span>}
                    {m.published_at && (
                      <span>· {new Date(m.published_at).toLocaleDateString()}</span>
                    )}
                    <span className="ml-auto text-zinc-600">
                      matched in {m.matched_field}
                    </span>
                  </div>
                  {m.mention_context && (
                    <p className="mt-2 text-[11px] italic leading-snug text-zinc-400">
                      {m.mention_context}
                    </p>
                  )}
                </a>
              </li>
            ))}
          </ul>
          {newsMentions.length > 10 && (
            <p className="mt-2 text-[11px] text-zinc-500">
              + {newsMentions.length - 10} older mentions not shown.
            </p>
          )}
        </section>
      )}

      {/* ── News on bills this legislator sponsors ───────────── */}
      {sponsoredBillNews.length > 0 && (
        <section className="mb-6 rounded-lg border border-sky-700/30 bg-sky-950/10 p-5">
          <h2 className="mb-2 flex flex-wrap items-baseline gap-2 text-xs font-semibold uppercase tracking-wider text-sky-300">
            📰 News on bills they sponsor
            <span className="text-[10px] font-normal text-zinc-500">
              ({sponsoredBillNews.length} article{sponsoredBillNews.length === 1 ? "" : "s"})
            </span>
          </h2>
          <p className="text-[11px] text-zinc-400">
            Articles indexed against bills this legislator authored or cosponsored. Implicit mentions — the legislator may not be named in the article but is on the bill.
          </p>
          <ul className="mt-3 space-y-2">
            {sponsoredBillNews.slice(0, 10).map((m) => (
              <li key={m.news_id}>
                <a
                  href={m.url ?? `#`}
                  target={m.url ? "_blank" : undefined}
                  rel={m.url ? "noopener noreferrer" : undefined}
                  className="block rounded-md border border-sky-700/20 bg-zinc-950/40 p-2.5 transition hover:border-sky-500"
                >
                  <div className="flex flex-wrap items-baseline gap-2 text-[11px]">
                    <span className="font-semibold text-zinc-100">
                      {m.news_title.slice(0, 140)}{m.news_title.length > 140 ? "…" : ""}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-baseline gap-2 text-[10px] text-zinc-500">
                    {m.source_name && <span>{m.source_name}</span>}
                    {m.published_at && (
                      <span>· {new Date(m.published_at).toLocaleDateString()}</span>
                    )}
                    <span className="ml-auto rounded bg-sky-950/40 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                      {m.bill_number} ({m.classification})
                    </span>
                  </div>
                </a>
              </li>
            ))}
          </ul>
          {sponsoredBillNews.length > 10 && (
            <p className="mt-2 text-[11px] text-zinc-500">
              + {sponsoredBillNews.length - 10} more not shown.
            </p>
          )}
        </section>
      )}

      {/* ── Committee positions ────────────────────────────────── */}
      {committees.length > 0 && (
        <section className="mb-6 rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-zinc-300">
            Committee positions ({committees.length})
          </h2>
          <ul className="grid gap-1.5 sm:grid-cols-2">
            {committees.map((c, i) => (
              <li
                key={i}
                className={`rounded border px-2.5 py-1.5 text-xs ${
                  c.is_kratom_relevant ? "border-emerald-700/40 bg-emerald-950/10" : "border-zinc-800"
                }`}
              >
                <span className="font-semibold capitalize text-zinc-200">{c.role.replace(/_/g, " ")}</span>
                {" — "}
                <span className="text-zinc-400">{c.committee_name}</span>
                {c.is_kratom_relevant && (
                  <span className="ml-1.5 rounded bg-emerald-950/40 px-1 py-0.5 text-[9px] text-emerald-300">
                    KRATOM-RELEVANT
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

    </>
  );
}