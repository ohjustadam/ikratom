import type { StateCtx } from "../state-ctx";
import { AudioReader } from "@/components/AudioReader";
export function BriefingSection({ ctx }: { ctx: StateCtx }) {
  const { codeUpper, stateName, b, briefingHtml, briefingText } = ctx;
  return (
    <>
      {/* AI field briefing — folded in from /briefings/state/[code] (now
          redirects here). Narrative is context; the LIVE sections below are
          the actionable meat, so this sits in a collapsible with one-tap
          Kokoro Listen (the feature announced 2026-06-22). */}
      {briefingHtml && (
        <details open id="briefing" className="group mb-8 scroll-mt-20 rounded-lg border border-emerald-900/40 bg-gradient-to-br from-zinc-950/40 to-emerald-950/10 p-5">
          <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 [&::-webkit-details-marker]:hidden">
            <span className="inline-block text-[10px] text-emerald-300/70 transition-transform group-open:rotate-90">▸</span>
            <h2 className="text-sm font-semibold uppercase tracking-wider text-emerald-300">🎧 {stateName} field briefing</h2>
            <span className="text-[10px] text-zinc-500">AI-synthesized · tap Listen to hear it</span>
          </summary>
          <div className="mt-3">
            <AudioReader
              id={`state-briefing-${codeUpper}`}
              text={`${stateName} field briefing. ${briefingText}`}
              label="Listen to this briefing"
            />
          </div>
          <article className="briefing-md md-content mt-4 text-sm" dangerouslySetInnerHTML={{ __html: briefingHtml }} />
          {b?.generated_at && (() => {
            const days = Math.floor((Date.now() - new Date(b.generated_at).getTime()) / 86_400_000);
            const rel = days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
            // The briefing regenerates daily via cron; anything older than a
            // couple days means a run was missed — surface it instead of letting
            // a stale brief masquerade as current (it sat 44 days stale unnoticed).
            const stale = days >= 3;
            return (
              <p className={`mt-3 text-[10px] uppercase tracking-wider ${stale ? "text-amber-500/80" : "text-zinc-600"}`}>
                AI-synthesized{b.generated_by_provider ? ` · ${b.generated_by_provider}` : ""} · updated {rel} ({new Date(b.generated_at).toISOString().slice(0, 10)})
                {stale ? " · refresh pending" : ""}
              </p>
            );
          })()}
        </details>
      )}

    </>
  );
}