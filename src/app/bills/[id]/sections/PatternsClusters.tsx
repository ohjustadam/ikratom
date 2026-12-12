import type { BillPageCtx } from "../bill-page-data";
import Link from "@/components/Link";
import { MOMENTUM_LABEL, MOMENTUM_TONE } from "@/lib/bill-momentum";

export function PatternsClusters({ ctx }: { ctx: BillPageCtx }) {
  const { billClusterMemberships, researchAlignments, momentum } = ctx;
  return (
    <>
        {/* Coordinated-operation cluster memberships — shows that
            this bill is part of nationwide patterns, with click-through
            to /intel/operations for the full network view. */}
        {billClusterMemberships.length > 0 && (
          <div className="mt-4 rounded-md border border-violet-700/40 bg-violet-950/15 p-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-violet-300">
              🕸 Coordinated operation · this bill is part of nationwide pattern{billClusterMemberships.length === 1 ? "" : "s"}
            </p>
            <p className="mt-1 text-[10px] text-zinc-500">
              The same operative language appears across multiple states. Click any pattern below for the full network.
            </p>
            <ul className="mt-2 space-y-1.5">
              {billClusterMemberships.map((c) => {
                const postureTone =
                  c.posture === "restrictive" ? "border-red-700/40 bg-red-950/10 text-red-200" :
                  c.posture === "protective" ? "border-emerald-700/40 bg-emerald-950/10 text-emerald-200" :
                  c.posture === "regulatory" ? "border-amber-700/40 bg-amber-950/10 text-amber-200" :
                  "border-zinc-700 bg-zinc-950/40 text-zinc-300";
                const postureEmoji =
                  c.posture === "restrictive" ? "🚫" :
                  c.posture === "protective" ? "🛡" :
                  c.posture === "regulatory" ? "⚖" : "↔";
                return (
                  <li key={c.cluster_id}>
                    <Link
                      href={`/intel/operations#${c.slug}`}
                      className={`block rounded border px-2.5 py-1.5 text-[11px] transition hover:opacity-90 ${postureTone}`}
                      title={c.match_reason ?? undefined}
                    >
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className="font-semibold">
                          {postureEmoji} {c.name}
                        </span>
                        <span className="ml-auto text-[10px] opacity-80">
                          <strong className="font-mono tabular-nums">{c.bill_count}</strong> bills ·{" "}
                          <strong className="font-mono tabular-nums">{c.state_count}</strong> states
                        </span>
                      </div>
                      {c.match_reason && (
                        <p className="mt-1 text-[10px] italic opacity-70 line-clamp-2">
                          {c.match_reason.slice(0, 200)}{c.match_reason.length > 200 ? "…" : ""}
                        </p>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* Momentum prediction — at-a-glance read on whether the bill
            is advancing, stalled, or effectively dead. Heuristic only;
            no ML. Surfaces the contributing signals so an advocate can
            understand WHY the prediction lands where it does. */}
        <div className="mt-4 rounded-md border border-zinc-800 bg-zinc-950/40 p-3">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className={`rounded border px-2 py-1 text-[11px] font-semibold ${MOMENTUM_TONE[momentum.label]}`}>
              {MOMENTUM_LABEL[momentum.label]}
            </span>
            <span className="text-[10px] uppercase tracking-wider text-zinc-500">
              momentum score
            </span>
            <span className="font-mono text-xs text-zinc-300">
              {momentum.score}/100
            </span>
          </div>
          <p className="mt-2 text-[11px] text-zinc-400">{momentum.rationale}</p>
          {momentum.signals.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-1 text-[10px] text-zinc-500">
              {momentum.signals.map((s, i) => (
                <li key={i} className="rounded bg-zinc-900/60 px-1.5 py-0.5">{s}</li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-[9px] text-zinc-600">
            Heuristic v1 — combines recency, status, sponsor count, cluster membership, news coverage. Not a prediction with statistical guarantees; treat as a fast read, not a verdict.
          </p>
        </div>

        {/* Scientific basis — cross-referenced research from our library.
            Auto-aligned via cluster→topic mapping + keyword overlap.
            Tagged: aligned (paper supports the bill's premise) /
            contradictory (paper refutes) / context (relevant background). */}
        {researchAlignments.length > 0 && (
          <div className="mt-4 rounded-md border border-sky-700/40 bg-sky-950/15 p-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-sky-300">
              🔬 Scientific basis · {researchAlignments.length} research paper{researchAlignments.length === 1 ? "" : "s"} cross-referenced
            </p>
            <p className="mt-1 text-[10px] text-zinc-500">
              Papers from our peer-reviewed library that bear on this bill&apos;s premise. Auto-matched via cluster topic + keyword overlap; admin can override.
            </p>
            {(() => {
              const aligned = researchAlignments.filter((r) => r.alignment === "aligned").length;
              const contradictory = researchAlignments.filter((r) => r.alignment === "contradictory").length;
              const context = researchAlignments.filter((r) => r.alignment === "context").length;
              return (
                <div className="mt-2 flex flex-wrap gap-2 text-[10px]">
                  {aligned > 0 && <span className="rounded bg-emerald-950/40 px-1.5 py-0.5 text-emerald-300">✓ {aligned} aligned</span>}
                  {contradictory > 0 && <span className="rounded bg-red-950/40 px-1.5 py-0.5 text-red-300">✗ {contradictory} contradictory</span>}
                  {context > 0 && <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-zinc-400">○ {context} context</span>}
                </div>
              );
            })()}
            <ul className="mt-2 space-y-1.5">
              {researchAlignments.map((r) => {
                const alignTone =
                  r.alignment === "aligned" ? "border-emerald-700/30 bg-emerald-950/5"
                  : r.alignment === "contradictory" ? "border-red-700/30 bg-red-950/5"
                  : "border-zinc-800 bg-zinc-900/40";
                const alignEmoji =
                  r.alignment === "aligned" ? "✓"
                  : r.alignment === "contradictory" ? "✗"
                  : "○";
                const sourceUrl = r.pubmed_id
                  ? `https://pubmed.ncbi.nlm.nih.gov/${r.pubmed_id}/`
                  : r.doi ? `https://doi.org/${r.doi}` : null;
                return (
                  <li key={r.paper_id} className={`rounded border px-2.5 py-1.5 text-[11px] ${alignTone}`}>
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="text-zinc-500">{alignEmoji}</span>
                      <span className="font-semibold text-zinc-100">
                        {sourceUrl ? (
                          <a href={sourceUrl} target="_blank" rel="noopener noreferrer" className="hover:underline">
                            {r.title}
                          </a>
                        ) : r.title}
                      </span>
                      {r.publication_year && (
                        <span className="font-mono text-[10px] text-zinc-500">({r.publication_year})</span>
                      )}
                      {r.ai_evidence_strength && (
                        <span className="rounded bg-zinc-900/60 px-1 py-0.5 font-mono text-[9px] uppercase text-zinc-400">
                          {r.ai_evidence_strength}
                        </span>
                      )}
                    </div>
                    {r.journal && (
                      <p className="text-[10px] italic text-zinc-500">{r.journal}</p>
                    )}
                    {r.ai_key_findings_md && (
                      <p className="mt-0.5 line-clamp-2 text-[10px] text-zinc-400">
                        {r.ai_key_findings_md.slice(0, 200)}{r.ai_key_findings_md.length > 200 ? "…" : ""}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

    </>
  );
}
