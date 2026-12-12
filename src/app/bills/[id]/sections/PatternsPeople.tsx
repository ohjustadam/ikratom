import type { BillPageCtx } from "../bill-page-data";
import { CommitteeLeverage } from "../BillViewerSections";
import { OfficialAvatar } from "@/components/OfficialAvatar";

export function PatternsPeople({ ctx }: { ctx: BillPageCtx }) {
  const { bill, currentCommitteeName, sponsors, sponsorIndustryAgg, sponsorsWithDonorData, detail } = ctx;
  return (
    <>
        {/* Sponsors — who introduced / signed onto this bill, with portraits
            linking to each official's dossier (record, stance, how to contact). */}
        {sponsors.length > 0 && (
          <div className="mt-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Sponsors ({sponsors.length})
              </p>
              <a href={`/legislators?state=${bill.state}`} className="text-xs text-emerald-400 hover:underline">
                All {bill.state} officials →
              </a>
            </div>
            <ul className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {sponsors.map((s, i) => {
                const isPrimary = s.classification === "primary";
                const name = s.legislator?.full_name ?? s.name;
                const party = s.party ?? s.legislator?.party ?? null;
                const card = (
                  <span className={`flex items-center gap-3 rounded-lg border px-3 py-2 ${
                    isPrimary ? "border-amber-700/50 bg-amber-950/20" : "border-zinc-800 bg-zinc-950/40"
                  }`}>
                    <OfficialAvatar name={name} portraitUrl={s.legislator?.portrait_url} size="md" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1 text-sm font-medium text-zinc-100">
                        {isPrimary && <span title="Primary sponsor" className="text-amber-300">★</span>}
                        <span className="truncate">{name}</span>
                      </span>
                      <span className="block truncate text-xs text-zinc-500">
                        {isPrimary ? "Primary sponsor" : "Cosponsor"}
                        {party ? ` · ${party}` : ""}
                        {s.district ? ` · D${s.district}` : ""}
                      </span>
                    </span>
                    {s.legislator_id && <span className="text-zinc-600" aria-hidden="true">›</span>}
                  </span>
                );
                return (
                  <li key={`${s.name}-${i}`}>
                    {s.legislator_id ? (
                      <a href={`/legislators/${s.legislator_id}/briefing`} className="block rounded-lg transition hover:opacity-90">{card}</a>
                    ) : card}
                  </li>
                );
              })}
            </ul>
            <p className="mt-1.5 text-[11px] text-zinc-600">Tap a sponsor for their record, stance &amp; how to contact them.</p>
          </div>
        )}

        {/* Aggregated sponsor donor industries (federal-only, derived
            from legislator_donors.top_industries by classify-donor-
            industries.mjs). Surfaces the substance-policy-adjacent
            industries that collectively bankrolled this bill's
            sponsors. State-level bills typically render empty since
            state legislators don't have OpenFEC donor data. */}
        {sponsorIndustryAgg.length > 0 && (
          <div className="mt-4 rounded-md border border-amber-700/30 bg-amber-950/10 p-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-amber-300">
              💰 Sponsors&apos; collective donor industries
              <span className="ml-2 text-[10px] font-normal text-zinc-500">
                ({sponsorsWithDonorData} of {sponsors.length} sponsor{sponsors.length === 1 ? "" : "s"} have federal donor data)
              </span>
            </p>
            <p className="mt-1 text-[10px] text-zinc-500">
              Industries that collectively contributed to this bill&apos;s sponsors. Sum of FEC schedule-A by-employer
              contributions, classified by industry pattern. Substance-policy-adjacent industries (⚠) warrant advocate scrutiny.
            </p>
            <ul className="mt-2 space-y-1">
              {sponsorIndustryAgg.map((ind) => (
                <li
                  key={ind.industry}
                  className={`flex flex-wrap items-baseline gap-x-2 rounded px-2 py-1 text-[11px] ${
                    ind.advocate_flag
                      ? "border border-red-700/40 bg-red-950/15 text-red-100"
                      : "text-zinc-400"
                  }`}
                >
                  {ind.advocate_flag && (
                    <span className="text-[10px] font-bold text-red-300">⚠</span>
                  )}
                  <span className={ind.advocate_flag ? "font-semibold" : ""}>
                    {ind.label}
                  </span>
                  <span className="text-[9px] text-zinc-500">
                    ({ind.legislator_count} sponsor{ind.legislator_count === 1 ? "" : "s"})
                  </span>
                  <span className="ml-auto font-mono tabular-nums text-zinc-200">
                    ${ind.amount.toLocaleString()}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Committee leverage — every member of the committee where
            this bill currently sits, ranked by threat-matrix tier so
            advocates know who can block / advance / be flipped.
            Highest-leverage call list on the page. */}
        <CommitteeLeverage billId={bill.id} currentCommitteeName={currentCommitteeName} />

        {/* Sources */}
        <div className="mt-4 space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
            Official sources
          </p>
          {/* Direct state-legislature link is the most credible — show first */}
          {bill.official_url && (
            <p>
              <a
                href={bill.official_url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm text-emerald-400 hover:underline"
              >
                ⭐ Official state legislature page ↗
              </a>
            </p>
          )}
          {detail?.sources && detail.sources.length > 0 ? (
            <ul className="space-y-1">
              {detail.sources
                .filter((s) => s.url !== bill.official_url) // dedupe
                .map((s, i) => (
                  <li key={i}>
                    <a
                      href={s.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm text-emerald-400 hover:underline"
                    >
                      {s.note || s.url}
                    </a>
                  </li>
                ))}
            </ul>
          ) : null}
          {bill.source_url && (
            <p>
              <a
                href={bill.source_url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm text-emerald-400 hover:underline"
              >
                View on OpenStates ↗
              </a>
            </p>
          )}
        </div>
    </>
  );
}
