import type { BriefingCtx } from "../briefing-ctx";
import { STANCE_META, STANCE_TOPICS, STANCE_TOPIC_META } from "@/lib/legislator-action-plan";
import { STANCE_LABELS_RETIRED } from "@/lib/published-stance";
export function StanceAndLeverage({ ctx }: { ctx: BriefingCtx }) {
  const { stanceByTopic, assessedTopicCount, plan } = ctx;
  return (
    <>
      {/* ── Stance across issues (multi-topic dossier grid). Off while
          stance labels are retired: every cell would be a label. ─── */}
      {!STANCE_LABELS_RETIRED && (
      <section className="mb-6 rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
        <div className="mb-3 flex flex-wrap items-baseline gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">Stance across issues</h2>
          <span className="text-[10px] uppercase tracking-wider text-zinc-600">{assessedTopicCount}/{STANCE_TOPICS.length} assessed</span>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {STANCE_TOPICS.map((topic) => {
            const s = stanceByTopic.get(topic);
            const meta = s && s !== "unknown" ? STANCE_META[s] : null;
            const t = STANCE_TOPIC_META[topic];
            return (
              <div key={topic} className={`rounded-md border p-2.5 ${meta ? "border-zinc-700 bg-zinc-950/60" : "border-zinc-800/60 bg-zinc-950/20"}`}>
                <div className="text-[11px] font-semibold text-zinc-300">{t.emoji} {t.label}</div>
                {meta ? (
                  <span className={`mt-1.5 inline-block rounded-full px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${meta.tone}`}>
                    {meta.emoji} {meta.label}
                  </span>
                ) : (
                  <p className="mt-1.5 text-[10px] text-zinc-600">not yet assessed</p>
                )}
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-[10px] text-zinc-600">
          iKratom tracks officials across {STANCE_TOPICS.length} substance-policy issues. Positions are evidence-based (votes, sponsorship, public statements) and visible to verified advocates.
        </p>
      </section>
      )}

      {/* ── Leverage flags ─────────────────────────────────────── */}
      {plan.leverage_flags.length > 0 && (
        <section className="mb-6">
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Leverage signals
          </h2>
          <ul className="flex flex-wrap gap-2">
            {plan.leverage_flags.map((flag, i) => {
              const cls =
                flag.severity === "alarm" ? "border-red-700/50 bg-red-950/30 text-red-200" :
                flag.severity === "warn" ? "border-amber-700/50 bg-amber-950/30 text-amber-200" :
                flag.severity === "win" ? "border-emerald-700/50 bg-emerald-950/30 text-emerald-200" :
                "border-zinc-800 bg-zinc-950/40 text-zinc-300";
              return (
                <li key={i} className={`rounded-md border px-3 py-2 text-xs ${cls}`} title={flag.detail}>
                  <span className="mr-1.5">{flag.emoji}</span>
                  <span className="font-semibold">{flag.label}</span>
                  <p className="mt-0.5 text-[10px] opacity-80">{flag.detail}</p>
                </li>
              );
            })}
          </ul>
        </section>
      )}

    </>
  );
}