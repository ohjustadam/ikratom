import type { BriefingCtx } from "../briefing-ctx";
import Link from "@/components/Link";
export function DecidingAndClusters({ ctx }: { ctx: BriefingCtx }) {
  const { leg, currentlyDeciding, clusterInvolvement } = ctx;
  return (
    <>
      {/* ── Currently deciding ─────────────────────────────────── */}
      {currentlyDeciding.length > 0 && (
        <section className="mb-6 rounded-lg border border-emerald-500/40 bg-emerald-950/10 p-5">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-emerald-300">
            ⚡ Bills they decide right now ({currentlyDeciding.length})
          </h2>
          <ul className="space-y-2">
            {currentlyDeciding.map((d) => (
              <li key={d.id}>
                <Link
                  href={`/bills/${d.id}`}
                  className="block rounded-md border border-emerald-700/40 bg-emerald-950/10 p-3 transition hover:border-emerald-500"
                >
                  <div className="flex flex-wrap items-baseline gap-2 text-[11px]">
                    <span className="font-mono font-semibold text-zinc-200">
                      {leg.state} · {d.bill_number}
                    </span>
                    {d.kratom_relevance === "anti" && (
                      <span className="rounded bg-red-950/40 px-1.5 py-0.5 text-red-300">Anti</span>
                    )}
                    {d.kratom_relevance === "pro" && (
                      <span className="rounded bg-emerald-950/40 px-1.5 py-0.5 text-emerald-300">Pro</span>
                    )}
                    <span className="text-zinc-500">·</span>
                    <span className="text-zinc-400">
                      {d.committee} <span className="text-zinc-600">({d.role})</span>
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-zinc-100">
                    {d.title?.slice(0, 110) ?? "(untitled)"}
                  </p>
                  {d.clusters.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1 text-[10px]">
                      <span className="text-zinc-500">Part of operation:</span>
                      {d.clusters.map((c) => (
                        <span
                          key={c.slug}
                          className="rounded border border-red-700/40 bg-red-950/15 px-1.5 py-0.5 text-red-200"
                        >
                          🕸 {c.name.split("—")[0].trim().split("(")[0].trim()}
                        </span>
                      ))}
                    </div>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ── Coordinated operations involvement ─────────────────── */}
      {clusterInvolvement.length > 0 && (
        <section className="mb-6 rounded-lg border border-red-700/30 bg-red-950/10 p-5">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-red-300">
            🕸 Coordinated operations involvement
          </h2>
          <p className="text-[11px] text-zinc-400">
            {clusterInvolvement.length === 1
              ? `Primary-sponsors bills in 1 detected coordinated operation.`
              : `Primary-sponsors bills in ${clusterInvolvement.length} distinct coordinated operations — a multi-cluster operator on the network map.`}
          </p>
          <ul className="mt-2 space-y-1 text-[11px]">
            {clusterInvolvement.map((c) => (
              <li key={c.slug} className="flex items-baseline gap-x-2 rounded border border-red-700/20 bg-red-950/5 px-2 py-1">
                <Link href={`/intel/operations/${c.slug}`} className="font-semibold text-red-100 hover:underline">
                  {c.name.split("—")[0].trim().split("(")[0].trim()}
                </Link>
                <span className="text-[10px] text-zinc-500">[{c.posture}]</span>
                <span className="ml-auto font-mono text-zinc-300">
                  <strong>{c.bills}</strong> bill{c.bills === 1 ? "" : "s"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

    </>
  );
}