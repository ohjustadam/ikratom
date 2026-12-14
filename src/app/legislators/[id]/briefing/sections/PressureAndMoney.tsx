import type { BriefingCtx } from "../briefing-ctx";
export function PressureAndMoney({ ctx }: { ctx: BriefingCtx }) {
  const { leg, threatAssessment, pressureIndex, pressureBand, moneyConflict, signedIn } = ctx;
  return (
    <>
      {/* ── Pressure index (free, but account-gated) ─────────────── */}
      <section className="mb-6 rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
        <div className="mb-2 flex flex-wrap items-baseline gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">Pressure index</h2>
          <span className="text-[10px] uppercase tracking-wider text-zinc-600">where your effort is worth the most</span>
        </div>
        {signedIn ? (
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-baseline gap-2">
              <span className={`font-mono text-4xl font-bold ${pressureBand.tone}`}>{pressureIndex}</span>
              <span className="text-xs text-zinc-500">/100</span>
              <span className={`ml-1 rounded-full border border-zinc-700 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${pressureBand.tone}`}>
                {pressureBand.label} priority
              </span>
            </div>
            <p className="min-w-[200px] flex-1 text-xs leading-relaxed text-zinc-300">{pressureBand.note}</p>
          </div>
        ) : (
          <p className="text-xs text-zinc-400">
            The Pressure Index combines how much of a threat this official is with how movable they are, so you know where your calls and emails matter most.{" "}
            <a href={`/login?redirect=/legislators/${leg.id}/briefing`} className="text-emerald-400 hover:underline">Create a free account</a> to see it — it&apos;s free.{" "}
            <a href="/membership" className="text-zinc-500 hover:text-emerald-400 hover:underline">Account levels →</a>
          </p>
        )}
        <p className="mt-2 text-[10px] text-zinc-600">
          Derived from the targeting tier above (threat {threatAssessment.threat_score} · vulnerability {threatAssessment.vulnerability_score}). A high score = dangerous <em>and</em> flippable — the best return on advocacy pressure.
        </p>
      </section>

      {/* ── Follow the money (campaign $ + trades ↔ kratom record) ── */}
      {moneyConflict && (
        <section className={`mb-6 rounded-lg border-2 p-5 ${
          moneyConflict.level === "aligned" ? "border-red-500/50 bg-red-950/15" :
          moneyConflict.level === "ally" ? "border-emerald-600/50 bg-emerald-950/15" :
          moneyConflict.level === "watch" ? "border-amber-500/40 bg-amber-950/10" :
          "border-zinc-800 bg-zinc-950/40"
        }`}>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">Follow the money</h2>
          <p className="mt-2 text-sm font-semibold text-zinc-100">{moneyConflict.headline}</p>
          <p className="mt-1.5 text-sm leading-relaxed text-zinc-300">{moneyConflict.narrative}</p>
          {(moneyConflict.topIndustries.length > 0 || moneyConflict.kratomAdjacentTrades > 0) && (
            <div className="mt-3 flex flex-wrap gap-2">
              {moneyConflict.topIndustries.map((i) => (
                <span key={i.key} className="rounded border border-zinc-700 bg-zinc-950/60 px-2 py-1 text-[11px] text-zinc-300">
                  {i.label} <span className="font-mono text-zinc-400">{i.usd >= 1_000_000 ? `$${(i.usd / 1_000_000).toFixed(1)}M` : `$${Math.round(i.usd / 1000)}k`}</span>
                </span>
              ))}
              {moneyConflict.kratomAdjacentTrades > 0 && (
                <span className="rounded border border-zinc-700 bg-zinc-950/60 px-2 py-1 text-[11px] text-zinc-300">
                  🪙 {moneyConflict.kratomAdjacentTrades} kratom-adjacent trade{moneyConflict.kratomAdjacentTrades === 1 ? "" : "s"}
                </span>
              )}
            </div>
          )}
          <p className="mt-3 rounded bg-zinc-950/50 p-3 text-xs leading-relaxed text-zinc-200">
            <span className="font-semibold text-zinc-100">Why it matters: </span>{moneyConflict.whyItMatters}
          </p>
          <p className="mt-2 text-[10px] leading-relaxed text-zinc-600">
            Federal campaign-finance (OpenFEC) + STOCK-Act trades. &ldquo;Restriction-aligned&rdquo; = industries with a financial interest that can run counter to keeping kratom legal — a sourced framing, not a motive claim about this person. State campaign-finance data: coming.
          </p>
        </section>
      )}

    </>
  );
}