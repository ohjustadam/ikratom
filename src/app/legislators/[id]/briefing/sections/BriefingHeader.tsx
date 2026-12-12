import type { BriefingCtx } from "../briefing-ctx";
import Link from "@/components/Link";
import { RemindMeButton } from "@/components/RemindMeButton";
import { OfficialAvatar } from "@/components/OfficialAvatar";
import { ThreatScorePair } from "@/components/ThreatScorePair";
export function BriefingHeader({ ctx }: { ctx: BriefingCtx }) {
  const { leg, stance, stanceMeta, threatAssessment, displayRole } = ctx;
  return (
    <>
      <div className="text-xs">
        <Link href={`/legislators/${leg.id}`} className="text-zinc-500 hover:text-emerald-400">
          ← {leg.full_name} profile
        </Link>
      </div>

      {/* ── Header ─────────────────────────────────────────────── */}
      <header className="mt-2 mb-8">
        <p className="text-xs font-semibold uppercase tracking-[0.3em] text-emerald-400">
          ◉ Intel briefing
        </p>
        <div className="mt-2 flex items-center gap-4">
          <OfficialAvatar name={leg.full_name} portraitUrl={leg.portrait_url} size="lg" />
          <h1 className="text-3xl font-bold sm:text-4xl">{leg.full_name}</h1>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded bg-zinc-900 px-2 py-0.5 font-mono uppercase">{displayRole}</span>
          {leg.party && <span className="rounded bg-zinc-900 px-2 py-0.5 font-mono">{leg.party}</span>}
          <span className="rounded bg-zinc-900 px-2 py-0.5 font-mono">{leg.state}</span>
          {leg.district && <span className="rounded bg-zinc-900 px-2 py-0.5">District {leg.district}</span>}
          {stance !== "unknown" && (
            <span className={`ml-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${stanceMeta.tone}`}>
              {stanceMeta.emoji} {stanceMeta.label}
            </span>
          )}
          {/* Threat-matrix tier chip — surfaces /intel/threat-matrix's
              composite ranking so users coming from the matrix see the
              tier + scores in context. Click navigates back to that
              tier's filtered slice. */}
          <Link
            href={`/intel/threat-matrix?tier=${threatAssessment.tier}`}
            className={`ml-1 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider hover:opacity-80 ${threatAssessment.tier_color}`}
            title={threatAssessment.rationale}
          >
            {threatAssessment.tier_emoji} {threatAssessment.tier_label}
            <ThreatScorePair threat={threatAssessment.threat_score} vulnerability={threatAssessment.vulnerability_score} className="ml-1" />
          </Link>
        </div>
        <p className="mt-3 text-sm text-zinc-400">
          One-page memo on this person&apos;s kratom posture, the leverage windows that exist right now, and what to do about them.
        </p>
        <p className="mt-2 text-[11px] text-zinc-500">
          <span className="font-semibold text-zinc-300">Targeting tier:</span>{" "}
          {threatAssessment.rationale}
        </p>
        {/* Custom reminder — set a follow-up about THIS legislator.
            Use case: "remind me to follow up Sen. Smith next Tuesday
            after committee" or "ping me when their session resumes." */}
        <div className="mt-4">
          <RemindMeButton
            targetKind="legislator"
            targetId={leg.id}
            defaultTitle={`Follow up: ${leg.full_name} (${leg.state})`}
            defaultMessage="Check stance, contact info, or recent bill votes."
          />
        </div>
      </header>

    </>
  );
}