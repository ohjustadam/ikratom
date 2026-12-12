import type { BillPageCtx } from "../bill-page-data";
import { TranslatedText } from "@/components/TranslatedText";
import { mdToPlainText } from "@/lib/markdown";
import { AudioReader } from "@/components/AudioReader";

export function BillBriefing({ ctx }: { ctx: BillPageCtx }) {
  const { bill, showCallout } = ctx;
  return (
    <>
      {/* Cumulative journey — when the bill has been amended at least
          once, show the full trajectory (introduced → each amendment →
          current state → cumulative impact). */}
      {bill.journey_narrative && (bill.amendments_count ?? 0) >= 2 && (
        <details open className="group mb-6 rounded-lg border border-emerald-900/40 bg-gradient-to-br from-zinc-950/40 to-emerald-950/10 p-5">
          <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 [&::-webkit-details-marker]:hidden">
            <span className="inline-block text-[10px] text-emerald-300/70 transition-transform group-open:rotate-90">▸</span>
            <h2 className="text-sm font-semibold uppercase tracking-wider text-emerald-300">
              Bill journey
            </h2>
            <span className="rounded-full bg-emerald-950/40 px-2 py-0.5 text-[10px] font-mono uppercase text-emerald-300">
              {bill.amendments_count} versions tracked
            </span>
          </summary>
          <p className="mb-3 mt-3 text-[11px] text-zinc-500">
            How the bill evolved from introduction through every amendment to the current
            text. Helps you see what was kept, removed, and added — instead of only
            reading the latest snapshot.
          </p>
          <div className="mb-3">
            <AudioReader
              id={`bill-${bill.id}-journey`}
              text={mdToPlainText(bill.journey_narrative)}
              label="Listen"
              compact
            />
          </div>
          <div className="space-y-3 text-sm leading-relaxed text-zinc-200">
            {bill.journey_narrative
              .split(/\n\s*\n/)
              .filter((p) => p.trim().length > 0)
              .map((para, i) => (
                <p key={i}>{para.trim()}</p>
              ))}
          </div>
          {bill.journey_analyzed_at && (
            <p className="mt-3 text-[10px] uppercase tracking-wider text-zinc-600">
              AI-synthesized from action timeline + version texts ·{" "}
              last analyzed {new Date(bill.journey_analyzed_at).toLocaleDateString()}
            </p>
          )}
        </details>
      )}

      {/* Substantive briefing-grade summary (200-300 words). When
          present, this REPLACES the 2-sentence summary_ai because it
          covers everything the short version did and more. */}
      {bill.summary_long ? (
        <section className="mb-6 rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-300">
              Briefing
            </h2>
            <AudioReader id={`bill-${bill.id}-briefing`} text={mdToPlainText(bill.summary_long)} label="Listen" compact />
          </div>
          <div className="mt-3 space-y-3 text-sm leading-relaxed text-zinc-200">
            {bill.summary_long
              .split(/\n\s*\n/)
              .filter((p) => p.trim().length > 0)
              .map((para, i) => (
                <p key={i}>{para.trim()}</p>
              ))}
          </div>
          {showCallout && (
            <div className="mt-4 rounded-md border border-emerald-900/30 bg-emerald-950/20 p-3">
              <p className="text-xs font-semibold text-emerald-400">For advocates:</p>
              <TranslatedText
                type="bill_callout"
                id={bill.id}
                sourceText={bill.advocacy_callout ?? ""}
                className="mt-1 text-sm text-emerald-200"
              />
            </div>
          )}
          {bill.journey_analyzed_at && (
            <p className="mt-3 text-[10px] uppercase tracking-wider text-zinc-600">
              AI-summarized · last reviewed {new Date(bill.journey_analyzed_at).toLocaleDateString()}
            </p>
          )}
        </section>
      ) : bill.summary_ai && (
        <section className="mb-6 rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-500">
              Plain English
            </h2>
            <AudioReader id={`bill-${bill.id}-summary`} text={mdToPlainText(bill.summary_ai)} label="Listen" compact />
          </div>
          {(() => {
            // Note: this IIFE inside JSX is server-side; await is fine.
            return null;
          })()}
          {/* The actual translated content is fetched + rendered below */}
          <TranslatedText
            type="bill_summary"
            id={bill.id}
            sourceText={bill.summary_ai}
          />
          {showCallout && (
            <div className="mt-4 rounded-md border border-emerald-900/30 bg-emerald-950/20 p-3">
              <p className="text-xs font-semibold text-emerald-400">For advocates:</p>
              <TranslatedText
                type="bill_callout"
                id={bill.id}
                sourceText={bill.advocacy_callout ?? ""}
                className="mt-1 text-sm text-emerald-200"
              />
            </div>
          )}
          {bill.enriched_at && (
            <p className="mt-3 text-[10px] uppercase tracking-wider text-zinc-600">
              AI-summarized · last reviewed {new Date(bill.enriched_at).toLocaleDateString()}
            </p>
          )}
        </section>
      )}

    </>
  );
}
