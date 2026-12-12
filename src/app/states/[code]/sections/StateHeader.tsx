import type { StateCtx } from "../state-ctx";
import Link from "@/components/Link";
import { StatusHeader } from "../StatusHeader";
import { StateHQLocalReps } from "../StateHQLocalReps";
import { SharePageButton } from "@/components/SharePageButton";
export function StateHeader({ ctx }: { ctx: StateCtx }) {
  const { codeUpper, stateName, stateStatus, statusBillHrefs, briefing, threatStats, stateClusters, actionableThreatCount, totalSignals } = ctx;
  return (
    <>
      <Link href="/states" className="text-xs text-zinc-500 hover:text-emerald-400">
        ← All states
      </Link>

      <header className="mt-2 mb-6">
        <p className="text-xs font-semibold uppercase tracking-widest text-emerald-400">
          📍 {codeUpper} · {stateName}
        </p>
        <h1 className="mt-2 text-4xl font-bold">Kratom policy in {stateName}</h1>
        <p className="mt-2 max-w-2xl text-sm text-zinc-400">
          Every active signal we&apos;re tracking for {stateName}: bills, hearings,
          municipal meetings, recent alerts, and the campaigns where you can
          take one-click action.
        </p>
        <SharePageButton
          className="mt-3"
          path={`/states/${codeUpper}`}
          title={`Kratom policy in ${stateName}`}
          text={`Bills, hearings, local votes and one-click actions for ${stateName}, all in one place.`}
        />

        {/* Answer-first canonical status (Mission Control). Hidden until the
            derivation has populated state_status for this state. */}
        <StatusHeader status={stateStatus} billHrefs={statusBillHrefs} />

        {/* Your local reps FIRST (owner ask 2026-06-22) — answer-first: who
            represents YOU here + one-click contact, or a tiered activation CTA. */}
        <StateHQLocalReps state={codeUpper} stateName={stateName} />

        {/* Threat-tier snapshot — surfaces the composite-scorer counts
            for this state so users see exactly how much work is to be
            done. Each chip links into the threat matrix filtered to
            that tier in this state. */}
        {actionableThreatCount > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
            {threatStats.active_opponent > 0 && (
              <Link
                href={`/intel/threat-matrix?state=${codeUpper}&tier=active_opponent`}
                className="rounded border border-red-500 bg-red-950/30 px-2 py-1 font-semibold text-red-200 hover:bg-red-950/50"
                title="Hostile stance + restrictive sponsorship. Organize counter-pressure."
              >
                🚨 {threatStats.active_opponent} active opponent{threatStats.active_opponent === 1 ? "" : "s"}
              </Link>
            )}
            {threatStats.hostile_decision_maker > 0 && (
              <Link
                href={`/intel/threat-matrix?state=${codeUpper}&tier=hostile_decision_maker`}
                className="rounded border border-red-700/60 bg-red-950/20 px-2 py-1 font-semibold text-red-200 hover:bg-red-950/40"
                title="Hostile + committee/bill power. Block procedurally."
              >
                ⚠ {threatStats.hostile_decision_maker} hostile decision-maker{threatStats.hostile_decision_maker === 1 ? "" : "s"}
              </Link>
            )}
            {threatStats.flippable_target > 0 && (
              <Link
                href={`/intel/threat-matrix?state=${codeUpper}&tier=flippable_target`}
                className="rounded border border-amber-500 bg-amber-950/30 px-2 py-1 font-semibold text-amber-200 hover:bg-amber-950/50"
                title="Unknown/neutral + on kratom-deciding committee + low conflicts. Highest conversion ROI."
              >
                🎯 {threatStats.flippable_target} flippable target{threatStats.flippable_target === 1 ? "" : "s"}
              </Link>
            )}
            {threatStats.champion > 0 && (
              <Link
                href={`/intel/threat-matrix?state=${codeUpper}&tier=champion`}
                className="rounded border border-emerald-500 bg-emerald-950/30 px-2 py-1 font-semibold text-emerald-200 hover:bg-emerald-950/50"
                title="Pro-kratom champions. Reinforce."
              >
                ⭐ {threatStats.champion} champion{threatStats.champion === 1 ? "" : "s"}
              </Link>
            )}
            {threatStats.sympathetic_ally > 0 && (
              <Link
                href={`/intel/threat-matrix?state=${codeUpper}&tier=sympathetic_ally`}
                className="rounded border border-emerald-700/60 bg-emerald-950/20 px-2 py-1 text-emerald-300 hover:bg-emerald-950/40"
                title="Sympathetic posture. Upgrade to primary sponsor."
              >
                🤝 {threatStats.sympathetic_ally} sympathetic
              </Link>
            )}
          </div>
        )}

        {/* Coordinated-operation chips for this state — surfaces which
            detected national patterns have bills here. Click for the
            single-cluster detail page filtered to this state's bills. */}
        {stateClusters.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
            {stateClusters.map((c) => {
              const tone =
                c.posture === "restrictive" ? "border-red-700/40 bg-red-950/15 text-red-200" :
                c.posture === "protective" ? "border-emerald-700/40 bg-emerald-950/15 text-emerald-200" :
                c.posture === "regulatory" ? "border-amber-700/40 bg-amber-950/15 text-amber-200" :
                "border-zinc-700 bg-zinc-900/40 text-zinc-300";
              const emoji =
                c.posture === "restrictive" ? "🚫" :
                c.posture === "protective" ? "🛡" :
                c.posture === "regulatory" ? "⚖" : "↔";
              return (
                <Link
                  key={c.slug}
                  href={`/intel/operations/${c.slug}`}
                  className={`rounded border px-2 py-1 hover:opacity-90 ${tone}`}
                  title={`Part of nationwide ${c.name}. Click for the full operation.`}
                >
                  🕸 {emoji} {c.name.split("—")[0].trim().split("(")[0].trim()} · {c.bill_count}
                </Link>
              );
            })}
          </div>
        )}

        <div className="mt-3 flex flex-wrap gap-2 text-xs">
          {totalSignals === 0 && (
            <span className="rounded border border-amber-700/40 bg-amber-950/15 px-3 py-1 text-amber-300">
              ⚠ No active signals in {codeUpper} right now — quiet is good.
            </span>
          )}
          {briefing?.generated_at && (
            <a
              href="#briefing"
              className="rounded border border-emerald-700/40 bg-emerald-950/15 px-3 py-1 text-emerald-300 hover:border-emerald-500"
            >
              📋 Full briefing
            </a>
          )}
          <Link
            href={`/states/${codeUpper}/briefing`}
            className="rounded border border-emerald-500 bg-emerald-950/20 px-3 py-1 font-semibold text-emerald-300 hover:bg-emerald-950/40"
            data-event="open_state_briefing"
          >
            ◉ Intel briefing
          </Link>
          <Link
            href={`/intel/threat-matrix?state=${codeUpper}`}
            className="rounded border border-amber-500 bg-amber-950/20 px-3 py-1 font-semibold text-amber-300 hover:bg-amber-950/40"
            data-event="open_state_threat_matrix"
          >
            🎯 Threat matrix
          </Link>
          <Link
            href={`/calendar?state=${codeUpper}`}
            className="rounded border border-zinc-800 bg-zinc-950/40 px-3 py-1 hover:border-emerald-500"
          >
            📅 Calendar
          </Link>
          <Link
            href={`/pulse?state=${codeUpper}`}
            className="rounded border border-zinc-800 bg-zinc-950/40 px-3 py-1 hover:border-emerald-500"
          >
            🚨 Live pulse
          </Link>
          <Link
            href={`/calls?state=${codeUpper}`}
            className="rounded border border-zinc-800 bg-zinc-950/40 px-3 py-1 hover:border-emerald-500"
          >
            📞 Call targets
          </Link>
          <Link
            href={`/calendar/feed.ics?state=${codeUpper}`}
            className="rounded border border-zinc-800 bg-zinc-950/40 px-3 py-1 hover:border-emerald-500"
          >
            🔔 Subscribe to {codeUpper} calendar
          </Link>
        </div>
      </header>

    </>
  );
}