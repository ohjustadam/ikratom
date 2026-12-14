import { unstable_cache } from "next/cache";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { publicSnapshot, type SnapshotLoad } from "@/lib/public-snapshots";
import { publishedStance } from "@/lib/published-stance";
import { StateClusterRow, StateOperator, ThreatStats, HubLegislative, emptyThreatStats } from "./state-hub-types";
import { loadStateHubFast } from "./state-hub-fast";

import { TRACKED_RELEVANCE } from "@/lib/kratom-stance";
export async function loadStateHubLegislative(codeUpper: string): Promise<SnapshotLoad<HubLegislative>> {
  const supabase = createServiceRoleClient();
  const [stateLegs, stateStances, stateSponsors, stateKratomCommittees, clustersRes, opBillsRes] = await Promise.all([
    supabase
      .from("legislators")
      .select("id, role")
      .eq("state", codeUpper)
      .eq("active", true)
      // Legislators only: county boards (whole states since 2026-10-09) have
      // no sponsorships or committee seats and would flood the tiers.
      .in("level", ["state", "federal"])
      .limit(2000),
    // Scoped to THIS state via the FK join; unscoped, the 1000-row cap dropped
    // stances (and, below, committee chairs) for most states.
    supabase.from("legislator_stance").select("legislator_id, stance, legislators!inner(state)").eq("topic", "kratom").eq("legislators.state", codeUpper),
    supabase
      .from("bill_sponsors")
      .select("legislator_id, classification, bills!inner(state, kratom_relevance, active)")
      .eq("bills.state", codeUpper)
      .eq("bills.active", true)
      .in("bills.kratom_relevance", [...TRACKED_RELEVANCE]),
    supabase
      .from("legislator_committees")
      .select("legislator_id, role, legislators!inner(state)")
      .eq("is_kratom_relevant", true)
      .eq("legislators.state", codeUpper),
    // Active coordinated operations: cluster memberships of this state's bills.
    supabase
      .from("bill_cluster_members")
      .select("bill_clusters!inner(slug, name, posture), bills!inner(state, active)")
      .eq("bills.state", codeUpper)
      .eq("bills.active", true),
    // Operator inputs: this state's active bill ids (500 is above any real count).
    supabase.from("bills").select("id").eq("state", codeUpper).eq("active", true).limit(500),
  ]);
  if (stateLegs.error) throw new Error(`state hub legislative ${codeUpper}: ${stateLegs.error.message}`);

  const opBillIds = ((opBillsRes.data ?? []) as Array<{ id: string }>).map((b) => b.id);
  const none = Promise.resolve({ data: null, error: null });
  const [sponsorsRes, membersRes] = await Promise.all([
    opBillIds.length
      ? supabase
          .from("bill_sponsors")
          .select("legislator_id, bill_id, classification, legislators!inner(id, full_name, role, party, active)")
          .in("bill_id", opBillIds)
          .eq("classification", "primary")
          .eq("legislators.active", true)
      : none,
    opBillIds.length
      ? supabase.from("bill_cluster_members").select("bill_id, bill_clusters!inner(slug)").in("bill_id", opBillIds)
      : none,
  ]);

  // ── Threat-tier counts, using the same composite scorer as /intel/threat-matrix.
  const threatStats = emptyThreatStats();
  let complete = true;
  try {
    const { assessThreat } = await import("@/lib/legislator-threat-score");
    const legs = (stateLegs.data ?? []) as Array<{ id: string; role: string }>;
    const legIds = new Set(legs.map((l) => l.id));
    const stanceByLeg = new Map<string, string>();
    for (const r of (stateStances.data ?? []) as Array<{ legislator_id: string; stance: string }>) {
      if (legIds.has(r.legislator_id)) stanceByLeg.set(r.legislator_id, publishedStance(r.stance));
    }
    type SpAgg = { has_anti: boolean; has_pro: boolean; anti_primary: number; primary_count: number; cosponsor_count: number };
    const spByLeg = new Map<string, SpAgg>();
    for (const s of (stateSponsors.data ?? []) as Array<{ legislator_id: string; classification: string; bills: { kratom_relevance: string | null } | Array<{ kratom_relevance: string | null }> | null }>) {
      const b = Array.isArray(s.bills) ? s.bills[0] : s.bills;
      if (!b) continue;
      const agg = spByLeg.get(s.legislator_id) ?? { has_anti: false, has_pro: false, anti_primary: 0, primary_count: 0, cosponsor_count: 0 };
      if (s.classification === "primary") {
        agg.primary_count++;
        if (b.kratom_relevance === "anti") agg.anti_primary++;
      } else agg.cosponsor_count++;
      if (b.kratom_relevance === "anti") agg.has_anti = true;
      if (b.kratom_relevance === "pro") agg.has_pro = true;
      spByLeg.set(s.legislator_id, agg);
    }
    const onKratomCmtLegs = new Set<string>();
    const chairKratomLegs = new Set<string>();
    for (const c of (stateKratomCommittees.data ?? []) as Array<{ legislator_id: string; role: string }>) {
      if (!legIds.has(c.legislator_id)) continue;
      onKratomCmtLegs.add(c.legislator_id);
      if (c.role === "chair") chairKratomLegs.add(c.legislator_id);
    }
    for (const l of legs) {
      const stance = (stanceByLeg.get(l.id) ?? "unknown") as "champion" | "sympathetic" | "neutral" | "hostile" | "unknown";
      const sp = spByLeg.get(l.id);
      const a = assessThreat({
        stance,
        has_anti_sponsorship: !!sp?.has_anti,
        has_pro_sponsorship: !!sp?.has_pro,
        primary_sponsorship_count: sp?.anti_primary ?? 0,
        cosponsorship_count: sp?.cosponsor_count ?? 0,
        is_chair_of_kratom_relevant: chairKratomLegs.has(l.id),
        is_member_of_kratom_relevant: onKratomCmtLegs.has(l.id),
        bills_in_their_committees: 0,
        pharma_usd: null, alcohol_usd: null, tobacco_usd: null,
        addiction_treatment_usd: null, cannabis_usd: null, gaming_usd: null, hospital_health_usd: null,
        kratom_adjacent_trade_count: null,
      });
      threatStats[a.tier as keyof ThreatStats] += 1;
    }
  } catch {
    complete = false; // scorer unavailable: show zeros, don't store them
  }

  // Coordinated operations with bills here (bill_cluster_members → bills).
  const counts = new Map<string, StateClusterRow>();
  type Cluster = { slug: string; name: string; posture: string };
  for (const m of (clustersRes.data ?? []) as Array<{ bill_clusters: Cluster | Cluster[] | null }>) {
    const c = Array.isArray(m.bill_clusters) ? m.bill_clusters[0] : m.bill_clusters;
    if (!c) continue;
    const cur = counts.get(c.slug) ?? { slug: c.slug, name: c.name, posture: c.posture, bill_count: 0 };
    cur.bill_count += 1;
    counts.set(c.slug, cur);
  }
  const stateClusters = [...counts.values()].sort((a, b) => b.bill_count - a.bill_count);

  // Top operators: legislators who primary-sponsor cluster-membered bills here,
  // i.e. who runs the local arm of each coordinated operation.
  const billToSlugs = new Map<string, Set<string>>();
  for (const m of (membersRes.data ?? []) as Array<{ bill_id: string; bill_clusters: { slug: string } | Array<{ slug: string }> | null }>) {
    const c = Array.isArray(m.bill_clusters) ? m.bill_clusters[0] : m.bill_clusters;
    if (!c) continue;
    if (!billToSlugs.has(m.bill_id)) billToSlugs.set(m.bill_id, new Set());
    billToSlugs.get(m.bill_id)!.add(c.slug);
  }
  type LegInfo = { id: string; full_name: string; role: string; party: string | null };
  const byLeg = new Map<string, { leg: LegInfo; bills: Set<string>; clusters: Set<string> }>();
  for (const s of (sponsorsRes.data ?? []) as Array<{ legislator_id: string; bill_id: string; legislators: LegInfo | LegInfo[] | null }>) {
    const leg = Array.isArray(s.legislators) ? s.legislators[0] : s.legislators;
    const slugs = billToSlugs.get(s.bill_id);
    if (!leg || !slugs || slugs.size === 0) continue;
    const agg = byLeg.get(s.legislator_id) ?? { leg, bills: new Set<string>(), clusters: new Set<string>() };
    agg.bills.add(s.bill_id);
    for (const slug of slugs) agg.clusters.add(slug);
    byLeg.set(s.legislator_id, agg);
  }
  const stateOperators: StateOperator[] = [...byLeg.entries()]
    .map(([id, v]) => ({
      legislator_id: id,
      full_name: v.leg.full_name,
      role: v.leg.role,
      party: v.leg.party,
      cluster_slugs: [...v.clusters],
      bill_count: v.bills.size,
    }))
    .sort((a, b) => b.cluster_slugs.length - a.cluster_slugs.length || b.bill_count - a.bill_count);

  const parts = [stateLegs, stateStances, stateSponsors, stateKratomCommittees, clustersRes, opBillsRes, sponsorsRes, membersRes];
  return {
    data: { threatStats, stateClusters, stateOperators },
    cacheable: complete && parts.every((p) => !p.error),
  };
}

export const getStateHub = unstable_cache(
  async (codeUpper: string) => {
    const [fast, legislative] = await Promise.all([
      publicSnapshot("state-hub", "v1", codeUpper, 900, () => loadStateHubFast(codeUpper)),
      // The aggregates are extras: with no snapshot and Supabase failing, the
      // page still renders without them.
      publicSnapshot("state-hub-legislative", "v1", codeUpper, 6 * 3600, () => loadStateHubLegislative(codeUpper))
        .catch(() => null),
    ]);
    if (!fast) throw new Error(`state hub ${codeUpper}: no data`);
    return { ...fast, ...(legislative ?? { threatStats: emptyThreatStats(), stateClusters: [], stateOperators: [] }) };
  },
  ["state-hub"],
  { revalidate: 900, tags: ["state-hub"] },
);
