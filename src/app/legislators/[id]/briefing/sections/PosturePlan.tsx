import type { BriefingCtx } from "../briefing-ctx";
import { CHANNEL_LABEL } from "@/lib/legislator-action-plan";
import { EmailOfficialButton } from "@/modules/compose/EmailOfficialButton";
import { httpUrlOrNull } from "@/modules/compose/send-links";
export function PosturePlan({ ctx }: { ctx: BriefingCtx }) {
  const { leg, stanceRationale, stanceEvidence, stanceUpdated, plan, tel } = ctx;
  return (
    <>
      {/* ── Posture summary ────────────────────────────────────── */}
      <section className="mb-6 rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
          Posture summary
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-zinc-100">
          {plan.posture}
        </p>
        {stanceRationale && (
          <details className="mt-3 rounded border border-zinc-800 bg-zinc-950/60">
            <summary className="cursor-pointer px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 hover:text-emerald-400">
              AI-drafted stance rationale (admin-reviewable) ▾
            </summary>
            <div className="border-t border-zinc-800 p-3">
              <p className="whitespace-pre-wrap text-xs leading-relaxed text-zinc-300">{stanceRationale}</p>
              {stanceEvidence && (
                <p className="mt-2 text-[11px]">
                  Evidence:{" "}
                  <a href={stanceEvidence} target="_blank" rel="noopener noreferrer" className="text-emerald-400 hover:underline break-all">
                    {stanceEvidence}
                  </a>
                </p>
              )}
              {stanceUpdated && (
                <p className="mt-1 text-[10px] text-zinc-600">
                  Drafted {new Date(stanceUpdated).toLocaleDateString()} · admin review pending
                </p>
              )}
            </div>
          </details>
        )}
      </section>

      {/* ── Action plan ────────────────────────────────────────── */}
      <section className={`mb-6 rounded-lg border-2 p-5 ${
        plan.urgency === "high" ? "border-red-500 bg-red-950/15 shadow-[0_0_24px_-8px_rgba(239,68,68,0.5)]" :
        plan.urgency === "medium" ? "border-amber-500 bg-amber-950/15" :
        "border-zinc-700 bg-zinc-950/40"
      }`}>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
            plan.urgency === "high" ? "bg-red-500 text-zinc-950" :
            plan.urgency === "medium" ? "bg-amber-500 text-zinc-950" :
            "bg-zinc-700 text-zinc-100"
          }`}>
            {plan.urgency} priority
          </span>
          <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-100">
            Action plan
          </h2>
        </div>

        <div className="mb-4 flex flex-wrap gap-2">
          <span className="rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-100">
            Primary: {CHANNEL_LABEL[plan.primary_channel]}
          </span>
          {plan.alt_channels.map((c) => (
            <span key={c} className="rounded-md border border-zinc-800 px-3 py-1.5 text-xs text-zinc-400">
              {CHANNEL_LABEL[c]}
            </span>
          ))}
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
              Talking points
            </h3>
            <ul className="space-y-2 text-xs leading-relaxed text-zinc-200">
              {plan.talking_points.map((tp, i) => (
                <li key={i} className="flex gap-2">
                  <span className="text-emerald-400">•</span>
                  <span>{tp}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-amber-300">
              Watch-outs
            </h3>
            <ul className="space-y-2 text-xs leading-relaxed text-zinc-300">
              {plan.watch_outs.map((wo, i) => (
                <li key={i} className="flex gap-2">
                  <span className="text-amber-400">⚠</span>
                  <span>{wo}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Quick-action buttons. Email opens the shared composer (prefilled
            letter + AI draft + edit + logging) — was a bodiless mailto, which
            is also why webform-only "emails" used to render as broken
            mailto:https:// links here. */}
        <div className="mt-5 flex flex-wrap gap-2 border-t border-zinc-800 pt-4">
          {tel && (
            <a
              href={`tel:${tel}`}
              className="rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
            >
              📞 Call {leg.phone}
            </a>
          )}
          <EmailOfficialButton
            official={{
              id: leg.id,
              name: leg.full_name,
              role: leg.role,
              title: leg.title,
              state: leg.state,
              email: leg.email,
              website: leg.website,
            }}
            source="legislator_briefing"
            variant="button"
          />
          {httpUrlOrNull(leg.website) && (
            <a
              href={httpUrlOrNull(leg.website)!}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-md border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:border-emerald-500"
            >
              🌐 Official site ↗
            </a>
          )}
        </div>
      </section>

    </>
  );
}