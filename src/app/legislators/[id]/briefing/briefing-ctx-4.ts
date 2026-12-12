import { getUserLegislators } from "@/lib/legislators";
import { buildActionPlan, STANCE_META, type LeverageSignal } from "@/lib/legislator-action-plan";
import { computeIntelVerdict, industriesFromDonor } from "@/lib/legislator-intel";
import { getAdminContext } from "@/modules/admin/actions";
import type { BriefingStage3 } from "./briefing-ctx-3";
export async function briefingCtx4(prev: BriefingStage3) {
  const { leg, sb, viewerData, stance, isChairOfKratomRelevant, isMemberOfKratomRelevant, currentlyDeciding, primary, cosponsor, has_anti_sponsorship, has_pro_sponsorship, donor, donorMatched, addiction_usd, cannabis_usd, gaming_usd, pharma_usd, alcohol_usd, tobacco_usd, kratomAdjacentTradeCount } = prev;
  // ── Viewer-rep status
  const viewerUser = viewerData?.data?.user ?? null;
  let isUserRep = false;
  if (viewerUser) {
    const { data: prof } = await sb
      .from("profiles")
      .select("state, congressional_district, state_senate_district, state_house_district, city, county")
      .eq("id", viewerUser.id)
      .maybeSingle();
    if (prof) {
      const reps = await getUserLegislators(sb, prof as Parameters<typeof getUserLegislators>[1]);
      isUserRep = reps.some((r) => r.id === leg.id);
    }
  }
  // ── Build the action plan
  const signal: LeverageSignal = {
    isChairOfKratomRelevant,
    isMemberOfKratomRelevant,
    bills_in_their_committees_count: currentlyDeciding.length,
    primary_sponsorships: primary.length,
    cosponsorships: cosponsor.length,
    has_anti_sponsorship,
    has_pro_sponsorship,
    pharma_donations_usd: pharma_usd,
    alcohol_donations_usd: alcohol_usd,
    tobacco_donations_usd: tobacco_usd,
    addiction_treatment_donations_usd: addiction_usd,
    cannabis_donations_usd: cannabis_usd,
    gaming_donations_usd: gaming_usd,
    kratom_adjacent_trade_count: kratomAdjacentTradeCount,
    is_user_rep: isUserRep,
  };
  const plan = buildActionPlan(stance, signal);
  // Admin-only gate for the "Intel gaps" section. Public visitors
  // shouldn't see our roadmap of missing data — that telegraphs to
  // adversaries exactly where the platform is weakest. Internal
  // value preserved for owner/admin viewing.
  const adminCtx = await getAdminContext();
  const isAdminOrOwner = adminCtx.ok && (adminCtx.isAdmin || adminCtx.isOwner);
  const stanceMeta = STANCE_META[stance];
  // Intel verdict — threat tier (the /intel/threat-matrix scorer) · pressure
  // index · follow-the-money. Computed by the shared lib so the briefing memo
  // and the canonical dossier always agree (src/lib/legislator-intel.ts).
  // Pressure Index is the geometric mean of stakes (threat) × movability
  // (vulnerability) — high only when BOTH are — and is account-gated below.
  const {
    threat: threatAssessment,
    pressureIndex,
    pressureBand,
    moneyConflict,
  } = computeIntelVerdict({
    stance,
    donorMatched,
    industries: industriesFromDonor(donor, donorMatched),
    hasAntiSponsorship: has_anti_sponsorship,
    hasProSponsorship: has_pro_sponsorship,
    primaryAntiCount: primary.filter((p) => p.kratom_relevance === "anti").length,
    cosponsorCount: cosponsor.length,
    isChairOfKratomRelevant,
    isMemberOfKratomRelevant,
    currentlyDecidingCount: currentlyDeciding.length,
    kratomAdjacentTradeCount,
  });
  const signedIn = !!viewerUser;
  // Display helpers
  const displayRole = leg.role.replace(/_/g, " ");
  const tel = leg.phone?.replace(/[^\d+]/g, "");
  return { ...prev, signal, plan, isAdminOrOwner, stanceMeta, threatAssessment, pressureIndex, pressureBand, moneyConflict, signedIn, displayRole, tel };
}
export type BriefingStage4 = Awaited<ReturnType<typeof briefingCtx4>>;