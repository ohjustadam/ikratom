import type { StateCtx } from "../state-ctx";
import Link from "@/components/Link";
import { billDisplayStatus } from "@/lib/bill-status";
export function BillsAndFights({ ctx }: { ctx: StateCtx }) {
  const { stateName, localFights, movingStateBills } = ctx;
  return (
    <>
      {/* State bills MOVING — last 90 days of legislative activity. */}
      {movingStateBills.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-2 text-sm font-bold uppercase tracking-wider text-zinc-300">
            State bills moving · {movingStateBills.length}
          </h2>
          <p className="mb-3 text-[11px] text-zinc-500">
            State-scope bills with legislative activity in the last 90 days.
          </p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {movingStateBills.map((b) => {
              const daysAgo = b.last_action_at ? Math.floor((Date.now() - new Date(b.last_action_at).getTime()) / 86_400_000) : null;
              return (
                <li key={b.id}>
                  <Link
                    href={`/bills/${b.id}`}
                    className={`block rounded-md border p-3 hover:border-emerald-500 ${
                      b.kratom_relevance === "anti"
                        ? "border-red-700/40 bg-red-950/10"
                        : "border-emerald-700/40 bg-emerald-950/10"
                    }`}
                  >
                    <p className="flex items-baseline gap-2">
                      <span className="font-mono text-sm font-bold text-zinc-100">{b.bill_number}</span>
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                        b.kratom_relevance === "anti" ? "bg-red-950/40 text-red-300" : "bg-emerald-950/40 text-emerald-300"
                      }`}>
                        {b.kratom_relevance === "anti" ? "🚫 restrictive" : "✅ supportive"}
                      </span>
                      <span className="ml-auto text-[10px] text-zinc-500">{billDisplayStatus(b)}{daysAgo != null && ` · ${daysAgo}d`}</span>
                    </p>
                    {b.title && <p className="mt-1 line-clamp-2 text-xs text-zinc-400">{b.title}</p>}
                    {b.last_action && (
                      <p className="mt-1 text-[10px] text-zinc-600">{b.last_action}</p>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Local fights — county/municipal-scope active battles. Pinned at
          the top because they're concrete + actionable (e.g. Suffolk
          County Resolution 1279-2026 currently tabled; users in NY need
          to see this prominently). */}
      {localFights.length > 0 && (
        <section className="mb-8 rounded-lg border-2 border-red-700/40 bg-gradient-to-br from-red-950/20 to-zinc-950/40 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-bold uppercase tracking-wider text-red-300">
              🚨 Active local fights · {localFights.length}
            </h2>
            <span className="text-[10px] text-zinc-500">county + city ordinances</span>
          </div>
          <p className="mt-1 text-[11px] text-zinc-400">
            County and city-level kratom-ordinance fights happening in {stateName} right now. These are the moments where a small number of votes decides the outcome.
          </p>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {localFights.map((b) => {
              const daysAgo = b.last_action_at ? Math.floor((Date.now() - new Date(b.last_action_at).getTime()) / 86_400_000) : null;
              return (
                <li key={b.id}>
                  <Link
                    href={`/bills/${b.id}`}
                    className="block rounded-md border-2 border-red-700/40 bg-zinc-950/60 p-3 hover:border-red-400"
                  >
                    <p className="flex flex-wrap items-baseline gap-2">
                      <span className="rounded bg-red-950/40 px-1.5 py-0.5 text-[10px] font-bold uppercase text-red-300">
                        {b.scope}
                      </span>
                      <span className="font-mono text-xs font-bold text-zinc-100">{b.bill_number}</span>
                      {daysAgo != null && (
                        <span className="ml-auto text-[10px] text-zinc-500">{daysAgo}d ago</span>
                      )}
                    </p>
                    {b.locality && (
                      <p className="mt-1 text-xs font-semibold text-zinc-200">{b.locality}</p>
                    )}
                    {b.title && <p className="mt-1 line-clamp-2 text-[11px] text-zinc-400">{b.title}</p>}
                    {b.last_action && (
                      <p className="mt-1 text-[10px] text-zinc-600 line-clamp-1">{b.last_action}</p>
                    )}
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