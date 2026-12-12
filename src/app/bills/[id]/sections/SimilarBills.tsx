import type { BillPageCtx } from "../bill-page-data";
import { billDisplayStatus } from "@/lib/bill-status";
import { isUnverifiedStub } from "@/lib/bill-guards";

export function SimilarBills({ ctx }: { ctx: BillPageCtx }) {
  const { bill, similarBills, similar } = ctx;
  return (
    <>
      {/* Phase 3 D6: cross-state bill similarity. Surfaces semantic
          matches of this bill in OTHER states — when this is a KCPA
          variant or a 7-OH ban, the top match is usually the bill it
          was templated from. Cosine similarity ≥ 0.7 filter, top 5. */}
      {similarBills.length > 0 && !isUnverifiedStub(bill.title) && (
        <section className="mb-6 rounded-lg border border-violet-500/30 bg-violet-950/10 p-5">
          <h2 className="mb-2 flex flex-wrap items-baseline gap-2 text-sm font-semibold uppercase tracking-wider text-violet-300">
            🔗 Similar bills in other states
            <span className="text-[10px] font-normal text-zinc-500">
              (top {similarBills.length} text-similarity matches above 60%)
            </span>
          </h2>
          <p className="text-[11px] text-zinc-400">
            Bills sharing language or scope with this one. High match scores often indicate a coalition shopping the same template across states.
          </p>
          <ul className="mt-3 space-y-2">
            {similarBills.map((s) => (
              <li key={s.bill.id}>
                <a
                  href={`/bills/${s.bill.id}`}
                  className="block rounded-md border border-violet-700/20 bg-zinc-950/40 p-2.5 transition hover:border-violet-500"
                >
                  <div className="flex flex-wrap items-baseline gap-2 text-[11px]">
                    <span className="font-mono font-semibold text-zinc-200">
                      {s.bill.state} · {s.bill.bill_number}
                    </span>
                    {s.bill.kratom_relevance === "anti" && (
                      <span className="rounded bg-red-950/40 px-1.5 py-0.5 text-red-300">Anti</span>
                    )}
                    {s.bill.kratom_relevance === "pro" && (
                      <span className="rounded bg-emerald-950/40 px-1.5 py-0.5 text-emerald-300">Pro</span>
                    )}
                    <span className="ml-auto font-mono text-violet-300">
                      {(s.similarity * 100).toFixed(0)}% match
                    </span>
                  </div>
                  {s.bill.title && (
                    <p className="mt-1 text-xs leading-snug text-zinc-100">
                      {s.bill.title.slice(0, 140)}{s.bill.title.length > 140 ? "…" : ""}
                    </p>
                  )}
                  <p className="mt-1 text-[10px] text-zinc-600">
                    status: {s.bill.status ?? "?"}
                    {s.bill.last_action_at && (
                      <span> · last action {new Date(s.bill.last_action_at).toLocaleDateString()}</span>
                    )}
                  </p>
                </a>
              </li>
            ))}
          </ul>

          {/* Merged sub-list (was its own duplicate section): same-stance
              bills active in the last 12 months, minus ones already shown
              above as text-similarity matches. */}
          {similar.filter((s) => !similarBills.some((m) => m.bill.id === s.id)).length > 0 && (
            <details className="mt-4">
              <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wider text-zinc-500 hover:text-zinc-300">
                Also moving now · same stance, last 12 months ({similar.filter((s) => !similarBills.some((m) => m.bill.id === s.id)).length}) ▾
              </summary>
              <ul className="mt-3 space-y-2">
                {similar.filter((s) => !similarBills.some((m) => m.bill.id === s.id)).map((s) => (
                  <li key={s.id} className="rounded-md border border-zinc-900 bg-zinc-950 p-3 text-sm">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-zinc-300">
                        {s.state} · {s.bill_number}
                      </span>
                      {s.scope && s.scope !== "state" && (
                        <span className="rounded bg-purple-950/40 px-1.5 py-0.5 capitalize text-purple-300">
                          {s.scope}
                        </span>
                      )}
                      {s.status && (
                        <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-zinc-400">
                          {billDisplayStatus(s)}
                        </span>
                      )}
                      {s.last_action_at && (
                        <span className="ml-auto text-zinc-500">
                          {new Date(s.last_action_at).toLocaleDateString()}
                        </span>
                      )}
                    </div>
                    <a href={`/bills/${s.id}`} className="mt-1 block text-zinc-200 hover:text-emerald-400">
                      {s.title ?? "(untitled)"}
                    </a>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

    </>
  );
}
