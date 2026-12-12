import type { BriefingCtx } from "../briefing-ctx";
export function TradesAndGaps({ ctx }: { ctx: BriefingCtx }) {
  const { leg, stance, stanceRationale, donorMatched, kratomAdjacentTrades, otherTrades, personalTradesTotalCount, isAdminOrOwner } = ctx;
  return (
    <>
      {/* ── STOCK Act personal trades (federal only) ───────────── */}
      {personalTradesTotalCount > 0 && (
        <section className={`mb-6 rounded-lg border p-5 ${
          kratomAdjacentTrades.length > 0
            ? "border-red-700/50 bg-red-950/15"
            : "border-zinc-800 bg-zinc-950/40"
        }`}>
          <h2 className={`mb-2 text-xs font-semibold uppercase tracking-wider ${
            kratomAdjacentTrades.length > 0 ? "text-red-300" : "text-zinc-400"
          }`}>
            📈 Personal stock trades · {personalTradesTotalCount} disclosed
            {kratomAdjacentTrades.length > 0 && (
              <span className="ml-2 rounded bg-red-500/30 px-1.5 py-0.5 text-[10px] font-bold text-red-100">
                {kratomAdjacentTrades.length} KRATOM-ADJACENT
              </span>
            )}
          </h2>
          <p className="text-xs text-zinc-400">
            STOCK Act Periodic Transaction Reports — self, spouse, and dependent trades filed within 30 days of execution.{" "}
            <a
              href={leg.role === "us_senate" ? "https://efdsearch.senate.gov" : "https://disclosures-clerk.house.gov"}
              target="_blank"
              rel="noopener noreferrer"
              className="text-emerald-400 hover:underline"
            >
              Source ↗
            </a>
          </p>

          {kratomAdjacentTrades.length > 0 && (
            <>
              <h3 className="mt-4 text-[11px] font-semibold uppercase tracking-wider text-red-200">
                Kratom-adjacent trades
              </h3>
              <ul className="mt-2 space-y-2">
                {kratomAdjacentTrades.slice(0, 15).map((t) => (
                  <li key={t.id} className="rounded border border-red-700/30 bg-red-950/10 p-2.5">
                    <div className="flex flex-wrap items-baseline gap-2 text-xs">
                      <span className="font-mono font-semibold text-red-200">
                        {t.transaction_date ?? "date unknown"}
                      </span>
                      <span className="font-semibold uppercase tracking-wide text-zinc-200">
                        {t.transaction_type ?? "trade"}
                      </span>
                      {t.ticker && (
                        <span className="rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-zinc-300">
                          {t.ticker}
                        </span>
                      )}
                      {t.owner && t.owner.toLowerCase() !== "self" && (
                        <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-[10px] capitalize text-zinc-400">
                          {t.owner}
                        </span>
                      )}
                      {t.amount_range && (
                        <span className="ml-auto font-mono tabular-nums text-amber-300">
                          {t.amount_range}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-zinc-300">{t.asset_description}</p>
                    {t.kratom_relevance_note && (
                      <p className="mt-1 text-[10px] italic text-red-300/80">
                        {t.kratom_relevance_note}
                      </p>
                    )}
                    {t.ptr_link && (
                      <a
                        href={t.ptr_link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1 inline-block text-[10px] text-emerald-400 hover:underline"
                      >
                        View PTR ↗
                      </a>
                    )}
                  </li>
                ))}
              </ul>
              {kratomAdjacentTrades.length > 15 && (
                <p className="mt-2 text-[10px] text-zinc-500">
                  + {kratomAdjacentTrades.length - 15} more kratom-adjacent trades
                </p>
              )}
            </>
          )}

          {otherTrades.length > 0 && (
            <details className="mt-4">
              <summary className="cursor-pointer text-[11px] font-semibold uppercase tracking-wider text-zinc-400 hover:text-emerald-400">
                Recent non-flagged trades ({Math.min(otherTrades.length, 50)} of {personalTradesTotalCount - kratomAdjacentTrades.length}) ▾
              </summary>
              <ul className="mt-2 space-y-1">
                {otherTrades.map((t) => (
                  <li key={t.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 border-b border-zinc-900 py-1.5 text-[11px]">
                    <span className="font-mono text-zinc-500">
                      {t.transaction_date ?? "—"}
                    </span>
                    <span className="text-zinc-300 capitalize">
                      {t.transaction_type?.toLowerCase() ?? "trade"}
                    </span>
                    {t.ticker && <span className="font-mono text-zinc-400">{t.ticker}</span>}
                    <span className="text-zinc-400">{t.asset_description.slice(0, 60)}{t.asset_description.length > 60 ? "…" : ""}</span>
                    {t.amount_range && (
                      <span className="ml-auto font-mono tabular-nums text-zinc-500">{t.amount_range}</span>
                    )}
                  </li>
                ))}
                {personalTradesTotalCount - kratomAdjacentTrades.length > otherTrades.length && (
                  <li className="pt-1 text-[10px] text-zinc-500">
                    + {personalTradesTotalCount - kratomAdjacentTrades.length - otherTrades.length} earlier non-flagged trades (not shown — view full disclosures via the source link above)
                  </li>
                )}
              </ul>
            </details>
          )}

          <p className="mt-3 text-[10px] text-zinc-600">
            Data via Senate Stock Watcher + House Stock Watcher community archives. Kratom-adjacency flags are heuristic (opioid/pharma/addiction/substance-policy tickers); verify each before publishing.
          </p>
        </section>
      )}

      {/* ── Intel gaps · admin-only ────────────────────────────────
          Hidden from public visitors. Telegraphing capability gaps
          to adversaries (which legislators have weak coverage, which
          data feeds aren't yet wired) is strategically costly. The
          internal roadmap visibility is preserved for owners + admins
          who need it for prioritization. */}
      {isAdminOrOwner && (
        <section className="mb-6 rounded-lg border border-amber-700/40 bg-amber-950/15 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-amber-300">
              Intel gaps · admin only
            </h2>
            <span className="rounded-full bg-amber-900/40 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-200">
              🔒 internal
            </span>
          </div>
          <ul className="mt-2 space-y-1 text-xs text-zinc-400">
            {stance === "unknown" && !stanceRationale && (
              <li>· <span className="text-zinc-300">Stance assessment</span> — AI drafter hasn&apos;t run for this state yet, or the legislator has no kratom signal in our data.</li>
            )}
            {(leg.role === "us_senate" || leg.role === "us_house") && !donorMatched && (
              <li>· <span className="text-zinc-300">Federal donor profile</span> — FEC matching pending. The OpenFEC pipeline has a known matching gap; investigation in flight.</li>
            )}
            {!(leg.role === "us_senate" || leg.role === "us_house") && (
              <li>· <span className="text-zinc-300">Financial disclosures</span> — state-level lobbyist/donor data is not yet centralized in our system (50-state scraping effort).</li>
            )}
            {!(leg.role === "us_senate" || leg.role === "us_house") && (
              <li>· <span className="text-zinc-300">Personal stock trades</span> — STOCK Act disclosures are federal-only; state legislators have varied reporting (50-state effort needed).</li>
            )}
            {(leg.role === "us_senate" || leg.role === "us_house") && personalTradesTotalCount === 0 && (
              <li>· <span className="text-zinc-300">Personal stock trades</span> — no PTRs filed by this legislator, OR our name-matcher didn&apos;t resolve them. Senate Stock Watcher + House Stock Watcher are our sources.</li>
            )}
            <li>· <span className="text-zinc-300">Voting records</span> — roll-call votes aren&apos;t yet synced. Pipeline candidate via LegiScan API.</li>
            <li>· <span className="text-zinc-300">News mentions + sentiment</span> — we have news but don&apos;t per-legislator-index it yet.</li>
            <li>· <span className="text-zinc-300">Personal statements / press releases</span> — not scraped from official sites.</li>
          </ul>
          <p className="mt-3 text-[10px] text-zinc-600">
            Phase 2 of the briefing system will close these gaps. Admins can prioritize a specific legislator&apos;s enrichment via the request flow (forthcoming).
          </p>
        </section>
      )}

      <footer className="mt-10 border-t border-zinc-800 pt-4 text-[10px] text-zinc-500">
        Briefing generated {new Date().toISOString().slice(0, 19).replace("T", " ")} UTC.
        Action plan is rule-based, not AI-generated. Stance rationale (where present) is AI-drafted and admin-reviewable.
        Always verify critical facts against the legislator&apos;s official site before public communication.
      </footer>
    </>
  );
}