import type { BriefingPublic } from "./briefing-data";
import { createClient } from "@/lib/supabase/server";
import type { Stance } from "@/lib/legislator-action-plan";
import { STANCE_LABELS_RETIRED, publishedStance } from "@/lib/published-stance";
import type { SponsorshipLite, Cmt } from "./briefing-types";
export async function briefingCtx1(input: { id: string; pub: BriefingPublic }) {
  const { id, pub } = input;
  const leg = pub.leg;
  // Per-viewer reads only. Stances are visible to verified members and
  // creators under RLS, so a signed-out visitor (every crawler) would read
  // nothing: skip both stance queries for them.
  const sb = await createClient();
  const viewerData = await sb.auth.getUser();
  const viewerSignedIn = !!viewerData.data.user;
  // Champion/hostile labels are retired (published-stance.ts): nothing to read.
  const [stanceRow, allStanceRes]: [{ data: unknown }, { data: unknown }] = viewerSignedIn && !STANCE_LABELS_RETIRED
    ? await Promise.all([
        sb.from("legislator_stance")
          .select("stance, rationale_md, last_evidence_url, last_updated_at")
          .eq("topic", "kratom")
          .eq("legislator_id", id)
          .maybeSingle(),
        sb.from("legislator_stance")
          .select("topic, stance")
          .eq("legislator_id", id),
      ])
    : [{ data: null }, { data: [] }];
  // The shapes the code below already reads.
  const sponsorshipsRaw = { data: pub.sponsorships };
  const committeesRaw = { data: pub.committees };
  const donorRow = { data: pub.donor };
  const votingRaw = { data: pub.voting };
  const newsMentionsRaw = { data: pub.newsMentions };
  const personalTradesRaw = pub.trades
    ? [{ data: pub.trades.adjacent }, { data: pub.trades.other }, { count: pub.trades.total }]
    : null;
  const stance: Stance = publishedStance((stanceRow.data as { stance?: string } | null)?.stance);
  const stanceRationale = (stanceRow.data as { rationale_md?: string | null } | null)?.rationale_md ?? null;
  const stanceEvidence = (stanceRow.data as { last_evidence_url?: string | null } | null)?.last_evidence_url ?? null;
  const stanceUpdated = (stanceRow.data as { last_updated_at?: string | null } | null)?.last_updated_at ?? null;
  // Multi-issue stance grid — every topic we track this official across.
  // Same RLS as the kratom read (verified/creator), so unverified viewers
  // see the coverage framework but no positions. Topics without a row are
  // honestly shown as "not yet assessed" (real-data-only).
  const allStanceRows = allStanceRes.data;
  const stanceByTopic = new Map<string, Stance>();
  for (const r of (allStanceRows ?? []) as Array<{ topic: string; stance: Stance }>) {
    stanceByTopic.set(r.topic, r.stance);
  }
  const assessedTopicCount = [...stanceByTopic.values()].filter((s) => s !== "unknown").length;
  const sponsorships: SponsorshipLite[] = [];
  for (const s of (sponsorshipsRaw.data ?? []) as Array<{
    bill_id: string;
    classification: string;
    bills: { id: string; bill_number: string; title: string | null; kratom_relevance: string | null; status: string | null; last_action_at: string | null; state: string; current_committee_name: string | null } | Array<unknown> | null;
  }>) {
    const b = Array.isArray(s.bills) ? (s.bills[0] as typeof s.bills) : s.bills;
    if (!b || Array.isArray(b)) continue;
    const bill = b as { id: string; bill_number: string; title: string | null; kratom_relevance: string | null; status: string | null; last_action_at: string | null; current_committee_name: string | null };
    sponsorships.push({
      bill_id: s.bill_id,
      classification: s.classification,
      bill_number: bill.bill_number,
      title: bill.title,
      kratom_relevance: bill.kratom_relevance,
      status: bill.status,
      last_action_at: bill.last_action_at,
      current_committee_name: bill.current_committee_name,
    });
  }
  const committees: Cmt[] = (committeesRaw.data ?? []) as Cmt[];
  const kratomCommittees = committees.filter((c) => c.is_kratom_relevant);
  const isChairOfKratomRelevant = kratomCommittees.some((c) => c.role === "chair");
  const isMemberOfKratomRelevant = kratomCommittees.length > 0;
  // ── "Currently deciding" cross-reference: which active bills in
  // this person's state are in committees they sit on right now?
  const currentlyDeciding = pub.currentlyDeciding;
  // ── Sponsorship signal aggregation
  const primary = sponsorships.filter((s) => s.classification === "primary");
  const cosponsor = sponsorships.filter((s) => s.classification !== "primary");
  const has_anti_sponsorship = sponsorships.some((s) => s.kratom_relevance === "anti");
  const has_pro_sponsorship = sponsorships.some((s) => s.kratom_relevance === "pro");
  return { id, pub, leg, sb, viewerData, donorRow, votingRaw, newsMentionsRaw, personalTradesRaw, stance, stanceRationale, stanceEvidence, stanceUpdated, stanceByTopic, assessedTopicCount, sponsorships, committees, isChairOfKratomRelevant, isMemberOfKratomRelevant, currentlyDeciding, primary, cosponsor, has_anti_sponsorship, has_pro_sponsorship };
}
export type BriefingStage1 = Awaited<ReturnType<typeof briefingCtx1>>;