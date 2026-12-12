import type { BillPageCtx } from "../bill-page-data";
import Link from "@/components/Link";
import { PageShareWithAttribution } from "@/components/PageShareWithAttribution";
import { RemindMeButton } from "@/components/RemindMeButton";
import { displayTitle, displaySubtitle } from "@/lib/bill-title";
import { MOMENTUM_LABEL, MOMENTUM_TONE } from "@/lib/bill-momentum";

export function BillHeader({ ctx }: { ctx: BillPageCtx }) {
  const { bill, momentum, daysSinceAction, relevance, sessionEnded, status } = ctx;
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <a href={`/bills?state=${bill.state}`} className="text-xs text-zinc-500 hover:text-emerald-400">
          ← All {bill.state} bills
        </a>
        <div className="flex items-center gap-2">
          <RemindMeButton
            targetKind="bill"
            targetId={bill.id}
            defaultTitle={`${bill.state} ${bill.bill_number}: ${(bill.title ?? "follow up").slice(0, 60)}`}
            defaultMessage="Check status / contact rep"
          />
          <Link
            href={`/bills/${bill.id}/dossier`}
            className="rounded border border-emerald-700/40 bg-emerald-950/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-950/30"
            title="Printable citation-ready 1-page intel dossier — for journalists, agency staffers, advocates"
          >
            📄 Print dossier
          </Link>
          <PageShareWithAttribution
            path={`/bills/${bill.id}`}
            title={`${bill.state} ${bill.bill_number}: ${bill.title?.slice(0, 80) ?? "(no title)"}`}
            summary={(bill.summary_ai ?? bill.summary ?? "").slice(0, 180) || `Tracked on iKratom — ${bill.state} bill ${bill.bill_number}.`}
          />
        </div>
      </div>

      {/* Header */}
      <header className="mt-3 mb-6">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded bg-zinc-900 px-2 py-1 font-mono text-zinc-300">
            {bill.state} · {bill.bill_number}
          </span>
          {bill.scope && bill.scope !== "state" && (
            <span className="rounded bg-purple-950/40 px-2 py-1 capitalize text-purple-300">
              {bill.scope}
            </span>
          )}
          {bill.locality && (
            <span className="rounded bg-zinc-900 px-2 py-1 text-zinc-300">
              📍 {bill.locality}
            </span>
          )}
          {bill.session_id && (
            <span
              className="rounded bg-zinc-900 px-2 py-1 text-zinc-400"
              title="Legislative session this bill belongs to"
            >
              Session {bill.session_id}
            </span>
          )}
          <span className={`rounded border px-2 py-1 font-semibold ${relevance.cls}`}>
            {relevance.label}
          </span>
          {bill.relevance_confidence != null && (
            <span className="text-zinc-500">
              {Math.round(bill.relevance_confidence * 100)}% confidence
            </span>
          )}
          {status && (
            <span className={`rounded px-2 py-1 ${sessionEnded ? "bg-amber-950/40 font-semibold text-amber-300" : "bg-zinc-900 text-zinc-400"}`}>
              {status}
            </span>
          )}
          {!sessionEnded && (
            <span
              className={`rounded border px-2 py-1 font-semibold ${MOMENTUM_TONE[momentum.label]}`}
              title={`${momentum.rationale} (score: ${momentum.score}/100)`}
            >
              {MOMENTUM_LABEL[momentum.label]}
            </span>
          )}
        </div>
        <h1 className="mt-3 text-2xl font-bold leading-tight sm:text-3xl">
          {displayTitle(bill.title, 120)}
        </h1>
        {displaySubtitle(bill.title) && (
          <p className="mt-1 text-sm text-zinc-400 leading-snug">
            {displaySubtitle(bill.title)}
          </p>
        )}
        {bill.last_action_at && (
          <p className="mt-2 text-sm text-zinc-500">
            Last action <span className="text-zinc-300">{new Date(bill.last_action_at).toLocaleDateString()}</span>
            {daysSinceAction != null && daysSinceAction > 0 && (
              <span className="text-zinc-600"> · {daysSinceAction} days ago</span>
            )}
          </p>
        )}
      </header>
    </>
  );
}
