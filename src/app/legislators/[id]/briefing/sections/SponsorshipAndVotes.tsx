import type { BriefingCtx } from "../briefing-ctx";
import Link from "@/components/Link";
export function SponsorshipAndVotes({ ctx }: { ctx: BriefingCtx }) {
  const { sponsorships, primary, cosponsor, votingRecord } = ctx;
  return (
    <>
      {/* ── Sponsorship history ────────────────────────────────── */}
      {sponsorships.length > 0 ? (
        <section className="mb-6 rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-zinc-300">
            Sponsorship history
          </h2>
          <p className="text-[11px] text-zinc-500">
            {primary.length} primary · {cosponsor.length} cosponsorship{cosponsor.length === 1 ? "" : "s"}
          </p>
          <ul className="mt-3 space-y-2">
            {sponsorships.slice(0, 12).map((s) => (
              <li key={`${s.bill_id}-${s.classification}`}>
                <Link href={`/bills/${s.bill_id}`} className="block rounded border border-zinc-800 p-2 hover:border-emerald-500">
                  <div className="flex flex-wrap items-baseline gap-2 text-[11px]">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                      s.classification === "primary" ? "bg-amber-500 text-zinc-950" : "bg-zinc-800 text-zinc-300"
                    }`}>
                      {s.classification === "primary" ? "Primary" : "Cosponsor"}
                    </span>
                    <span className="font-mono font-semibold text-zinc-200">{s.bill_number}</span>
                    {s.kratom_relevance === "anti" && <span className="rounded bg-red-950/40 px-1.5 py-0.5 text-red-300">Anti</span>}
                    {s.kratom_relevance === "pro" && <span className="rounded bg-emerald-950/40 px-1.5 py-0.5 text-emerald-300">Pro</span>}
                    <span className="ml-auto text-zinc-500">{s.status}</span>
                  </div>
                  <p className="mt-1 text-xs text-zinc-300 line-clamp-2">{s.title ?? "(untitled)"}</p>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* ── Voting record (Phase 3 D1) ─────────────────────────── */}
      {votingRecord.length > 0 && (() => {
        // Compute summary stats for the section header
        const yeaCount = votingRecord.filter((v) => v.vote_text?.toLowerCase().includes("yea") || v.vote_value === 1).length;
        const nayCount = votingRecord.filter((v) => v.vote_text?.toLowerCase().includes("nay") || v.vote_value === 2).length;
        const missedCount = votingRecord.filter((v) => v.vote_value === 3 || v.vote_value === 4).length;
        const VOTE_STYLE: Record<string, string> = {
          yea: "bg-emerald-950/40 text-emerald-300",
          nay: "bg-red-950/40 text-red-300",
        };
        return (
          <section className="mb-6 rounded-lg border-2 border-amber-500/40 bg-amber-950/10 p-5">
            <h2 className="mb-2 flex flex-wrap items-baseline gap-2 text-xs font-semibold uppercase tracking-wider text-amber-300">
              🗳 Voting record on kratom bills
              <span className="text-[10px] font-normal text-zinc-500">
                ({votingRecord.length} roll-call{votingRecord.length === 1 ? "" : "s"} · {yeaCount} yea · {nayCount} nay{missedCount > 0 ? ` · ${missedCount} missed (absent / did not vote)` : ""})
              </span>
            </h2>
            <p className="text-[11px] text-zinc-400">
              Actual voting history is the strongest predictive signal — much stronger than stance drafts. A YES on the last kratom bill is a near-certain YES on the next.
            </p>
            <ul className="mt-3 space-y-2">
              {votingRecord.slice(0, 15).map((v, i) => {
                const voteKey = v.vote_text?.toLowerCase().includes("yea") ? "yea"
                  : v.vote_text?.toLowerCase().includes("nay") ? "nay"
                  : "other";
                const voteCls = VOTE_STYLE[voteKey] ?? "bg-zinc-900 text-zinc-400";
                const isAnti = v.kratom_relevance === "anti";
                const isPro = v.kratom_relevance === "pro";
                return (
                  <li key={i}>
                    <a
                      href={`/bills/${v.bill_id}`}
                      className="block rounded-md border border-amber-700/20 bg-zinc-950/40 p-2.5 transition hover:border-amber-500"
                    >
                      <div className="flex flex-wrap items-baseline gap-2 text-[11px]">
                        <span className={`rounded px-1.5 py-0.5 font-bold uppercase ${voteCls}`}>
                          {v.vote_text || "?"}
                        </span>
                        <span className="font-mono font-semibold text-zinc-200">
                          {v.bill_state} · {v.bill_number}
                        </span>
                        {isAnti && (
                          <span className="rounded bg-red-950/40 px-1.5 py-0.5 text-red-300">Anti</span>
                        )}
                        {isPro && (
                          <span className="rounded bg-emerald-950/40 px-1.5 py-0.5 text-emerald-300">Pro</span>
                        )}
                        <span className="ml-auto text-zinc-500">
                          {v.vote_date ? new Date(v.vote_date).toLocaleDateString() : "—"}
                        </span>
                      </div>
                      {v.motion && (
                        <p className="mt-1 text-[11px] text-zinc-500">{v.motion}</p>
                      )}
                      {v.bill_title && (
                        <p className="mt-1 text-xs leading-snug text-zinc-100">
                          {v.bill_title.slice(0, 110)}{v.bill_title.length > 110 ? "…" : ""}
                        </p>
                      )}
                      <p className="mt-1 text-[10px] text-zinc-600">
                        Final tally: {v.yea_count ?? "?"}–{v.nay_count ?? "?"}
                        {v.passed != null && (
                          <span className="ml-1">
                            ({v.passed ? "passed" : "failed"})
                          </span>
                        )}
                        {v.chamber && <span className="ml-1">· {v.chamber}</span>}
                      </p>
                    </a>
                  </li>
                );
              })}
            </ul>
            {votingRecord.length > 15 && (
              <p className="mt-2 text-[11px] text-zinc-500">
                + {votingRecord.length - 15} older votes not shown.
              </p>
            )}
          </section>
        );
      })()}

    </>
  );
}