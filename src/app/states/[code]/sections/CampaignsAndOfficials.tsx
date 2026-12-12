import type { StateCtx } from "../state-ctx";
import Link from "@/components/Link";
import { StateOfficials } from "../StateOfficials";
export function CampaignsAndOfficials({ ctx }: { ctx: StateCtx }) {
  const { codeUpper, stateName, campaigns, quietStateBills } = ctx;
  return (
    <>
      {/* Active campaigns — after the bills sections per owner spec
          (state bills → local fights → campaigns). */}
      {campaigns.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-emerald-300">
            Active campaigns
          </h2>
          <ul className="space-y-2">
            {campaigns.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/campaigns/${c.slug}`}
                  className="block rounded-md border border-emerald-700/40 bg-emerald-950/15 p-4 hover:border-emerald-500"
                >
                  <p className="font-semibold text-zinc-100">{c.title}</p>
                  {c.blurb && <p className="mt-1 text-sm text-zinc-400">{c.blurb}</p>}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Your officials — collapsible directory with one-tap email/call
          (owner spec 2026-06-11: dropdowns inside the main dropdown). */}
      <StateOfficials state={codeUpper} stateName={stateName} />

      {/* State bills TRACKED but quiet — collapsed by default so the
          page leads with what's actually moving. */}
      {quietStateBills.length > 0 && (
        <section className="mb-8">
          <details className="rounded-md border border-zinc-800 bg-zinc-950/40 p-3">
            <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wider text-zinc-500 hover:text-zinc-300">
              Tracked but quiet (90+ days no action) · {quietStateBills.length}
            </summary>
            <p className="mt-2 text-[11px] text-zinc-500">
              These bills exist in the {stateName} legislature&apos;s system but haven&apos;t moved in 3+ months. Likely from a closed session or in a holding pattern. Useful context; not urgent.
            </p>
            <ul className="mt-3 grid gap-1 sm:grid-cols-2">
              {quietStateBills.map((b) => (
                <li key={b.id}>
                  <Link
                    href={`/bills/${b.id}`}
                    className="block rounded border border-zinc-800 bg-zinc-950/40 px-3 py-2 text-[11px] hover:border-zinc-600"
                  >
                    <span className="font-mono text-zinc-300">{b.bill_number}</span>
                    <span className={`ml-2 rounded px-1 py-0.5 text-[9px] uppercase ${
                      b.kratom_relevance === "anti" ? "text-red-400" : "text-emerald-400"
                    }`}>
                      {b.kratom_relevance}
                    </span>
                    {b.title && <span className="ml-2 text-zinc-500">— {b.title.slice(0, 60)}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          </details>
        </section>
      )}

    </>
  );
}