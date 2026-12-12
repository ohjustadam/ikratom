import type { BillPageCtx } from "../bill-page-data";
import { BillFullText } from "../BillFullText";

export function BillSummaries({ ctx }: { ctx: BillPageCtx }) {
  const { bill, detail } = ctx;
  return (
    <>
      {/* OpenStates abstracts (additional summaries) */}
      {detail && detail.abstracts.length > 0 && (
        <section className="mb-6 rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
          <details open>
            <summary className="cursor-pointer text-sm font-semibold uppercase tracking-wider text-zinc-500 hover:text-zinc-300">
              Official abstracts
            </summary>
            {detail.abstracts.map((a, i) => (
              <div key={i} className="mt-3">
                {a.note && (
                  <p className="text-xs font-semibold text-zinc-400">{a.note}</p>
                )}
                <p className="mt-1 whitespace-pre-line text-sm text-zinc-300">
                  {a.abstract}
                </p>
              </div>
            ))}
          </details>
        </section>
      )}

      {/* DB raw summary (fallback if no live detail abstracts) */}
      {!detail?.abstracts?.length && bill.summary && (
        <section className="mb-6 rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
          <details open>
            <summary className="cursor-pointer text-sm font-semibold uppercase tracking-wider text-zinc-500 hover:text-zinc-300">
              Official abstract
            </summary>
            <p className="mt-2 whitespace-pre-line text-sm text-zinc-300">{bill.summary}</p>
          </details>
        </section>
      )}

      {/* Official versions + sources (slim — patterns/momentum stay below) */}
      <section className="mb-6 rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
        <details open>
          <summary className="cursor-pointer text-sm font-semibold uppercase tracking-wider text-zinc-500 hover:text-zinc-300">
            Official bill versions &amp; sources
          </summary>
          <div className="mt-3 space-y-2">
            {detail?.versions && detail.versions.length > 0 ? (
              detail.versions.map((v, i) => (
                <div key={i}>
                  <p className="text-xs text-zinc-500">
                    {v.note} · {v.date}
                  </p>
                  <ul className="mt-1 space-y-1">
                    {v.links.map((l, j) => (
                      <li key={j}>
                        <a
                          href={l.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-sm text-emerald-400 hover:underline"
                        >
                          {l.media_type.includes("pdf") ? "📄 " : "🔗 "}
                          Open {l.media_type.split("/").pop() ?? "document"} ↗
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            ) : (
              <p className="text-sm text-zinc-400">
                We don&apos;t have direct version links cached. Use the source link
                below to navigate to the official bill text.
              </p>
            )}
          </div>
        </details>
      </section>

      {/* Full bill text — every captured version, switchable via tabs.
          Lets readers compare introduced vs amended versions on-site
          instead of bouncing to the state portal. */}
      {bill.bill_text_versions && bill.bill_text_versions.length > 0 && (
        <BillFullText versions={bill.bill_text_versions} />
      )}

    </>
  );
}
