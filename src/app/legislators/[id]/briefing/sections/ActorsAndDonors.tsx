import type { BriefingCtx } from "../briefing-ctx";
import Link from "@/components/Link";
import { actorsForLegislator, FACTION_META, ROLE_LABEL } from "@/lib/kratom-industry-actors";
export function ActorsAndDonors({ ctx }: { ctx: BriefingCtx }) {
  const { leg, donor, donorMatched } = ctx;
  return (
    <>
      {/* ── Connected industry actors ──────────────────────────── */}
      {(() => {
        const connected = actorsForLegislator({ full_name: leg.full_name, state: leg.state });
        if (connected.length === 0) return null;
        return (
          <section className="mb-6 rounded-lg border-2 border-amber-500/60 bg-amber-950/15 p-5 shadow-[0_0_20px_-8px_rgba(245,158,11,0.4)]">
            <h2 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-300">
              🎭 Connected industry actors ({connected.length})
            </h2>
            <p className="text-xs text-zinc-300">
              People + organizations in our <Link href="/intel/actors" className="text-emerald-400 hover:underline">industry actor registry</Link> with public-record connections to this legislator. Verify each via the cited sources before treating as actionable.
            </p>
            <ul className="mt-3 space-y-2">
              {connected.map((a) => {
                const factionMeta = FACTION_META[a.faction];
                return (
                  <li key={a.id} className="rounded-md border border-amber-700/30 bg-amber-950/10 p-3">
                    <div className="flex flex-wrap items-baseline gap-2 text-xs">
                      <Link href={`/intel/actors#${a.id}`} className="text-sm font-semibold text-zinc-100 hover:text-emerald-400">
                        {a.name}
                      </Link>
                      <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${factionMeta.tone}`}>
                        {factionMeta.emoji} {factionMeta.label}
                      </span>
                      <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-[10px] uppercase text-zinc-400">
                        {ROLE_LABEL[a.role]}
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-zinc-300">{a.summary}</p>
                    {a.former_government_role && (
                      <p className="mt-1 text-[11px] text-amber-200">
                        🔄 {a.former_government_role}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })()}

      {/* ── Donor profile (federal only) ───────────────────────── */}
      {donor && donorMatched && donor.total_receipts && donor.total_receipts > 0 && (
        <section className="mb-6 rounded-lg border border-amber-700/40 bg-amber-950/10 p-5">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-amber-300">
            💰 Donor profile · cycle {donor.cycle ?? "?"}
          </h2>
          <p className="text-sm text-zinc-200">
            Total receipts:{" "}
            <span className="font-bold tabular-nums text-amber-200">
              ${donor.total_receipts.toLocaleString()}
            </span>
          </p>
          {donor.kratom_relevant && (
            <div className="mt-3 grid gap-2 sm:grid-cols-3">
              {donor.kratom_relevant.pharma ? (
                <div className="rounded border border-amber-700/30 p-2">
                  <p className="text-[10px] uppercase tracking-wider text-amber-300">Pharma</p>
                  <p className="mt-0.5 text-sm font-bold tabular-nums">${donor.kratom_relevant.pharma.toLocaleString()}</p>
                </div>
              ) : null}
              {donor.kratom_relevant.alcohol ? (
                <div className="rounded border border-amber-700/30 p-2">
                  <p className="text-[10px] uppercase tracking-wider text-amber-300">Alcohol</p>
                  <p className="mt-0.5 text-sm font-bold tabular-nums">${donor.kratom_relevant.alcohol.toLocaleString()}</p>
                </div>
              ) : null}
              {donor.kratom_relevant.tobacco ? (
                <div className="rounded border border-amber-700/30 p-2">
                  <p className="text-[10px] uppercase tracking-wider text-amber-300">Tobacco</p>
                  <p className="mt-0.5 text-sm font-bold tabular-nums">${donor.kratom_relevant.tobacco.toLocaleString()}</p>
                </div>
              ) : null}
              {donor.kratom_relevant.retail ? (
                <div className="rounded border border-amber-700/30 p-2">
                  <p className="text-[10px] uppercase tracking-wider text-amber-300">Retail/CPG</p>
                  <p className="mt-0.5 text-sm font-bold tabular-nums">${donor.kratom_relevant.retail.toLocaleString()}</p>
                </div>
              ) : null}
              {donor.kratom_relevant.hospital_health ? (
                <div className="rounded border border-amber-700/30 p-2">
                  <p className="text-[10px] uppercase tracking-wider text-amber-300">Hospital/Health</p>
                  <p className="mt-0.5 text-sm font-bold tabular-nums">${donor.kratom_relevant.hospital_health.toLocaleString()}</p>
                </div>
              ) : null}
            </div>
          )}
          {donor.top_industries && donor.top_industries.length > 0 && (
            <div className="mt-4">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
                Top contributing industries
              </h3>
              <p className="mt-1 text-[10px] text-zinc-500">
                Derived from individual contribution employer names. The 5 substance-policy-adjacent
                buckets above (pharma / alcohol / tobacco / retail / hospital) are a subset; the
                table below shows the full picture across all industries we classify.
              </p>
              <ul className="mt-2 space-y-1">
                {donor.top_industries.slice(0, 12).map((row, i) => (
                  <li
                    key={i}
                    className={`flex flex-wrap items-baseline gap-x-2 rounded px-2 py-1 text-[11px] ${
                      row.advocate_flag
                        ? "border border-red-700/40 bg-red-950/15 text-red-100"
                        : "text-zinc-400"
                    }`}
                    title={
                      row.sample_employers && row.sample_employers.length > 0
                        ? `Examples: ${row.sample_employers.join(", ")}`
                        : undefined
                    }
                  >
                    {row.advocate_flag && (
                      <span className="text-[10px] font-bold text-red-300">⚠</span>
                    )}
                    <span className={row.advocate_flag ? "font-semibold" : ""}>
                      {row.label ?? row.industry}
                    </span>
                    {row.count != null && (
                      <span className="text-[9px] text-zinc-500">({row.count} contribs)</span>
                    )}
                    <span className="ml-auto font-mono tabular-nums text-zinc-200">
                      ${row.amount.toLocaleString()}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[10px] text-zinc-600">
                ⚠ = substance-policy-adjacent industry that warrants advocate scrutiny on kratom votes.
              </p>
            </div>
          )}
          {donor.synced_at && (
            <p className="mt-3 text-[10px] text-zinc-600">
              FEC data synced {new Date(donor.synced_at).toLocaleDateString()}
            </p>
          )}
        </section>
      )}

    </>
  );
}