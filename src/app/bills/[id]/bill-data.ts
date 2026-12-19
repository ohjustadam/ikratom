import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { getBillOfficialGroups, type BillOfficialGroups } from "@/modules/compose/bill-officials";
import { findSimilarBillsCached } from "@/lib/bill-similarity";
import { dedupNews, type NewsItem } from "@/lib/news-dedup";
import { computeBillMomentum } from "@/lib/bill-momentum";
import { billSessionTexts } from "@/lib/bill-sessions";
import type { LocalOfficial } from "./BillLocalActionCard";
import type { BillRow, StakeholderRow } from "./bill-types";
import {
  aggregateSponsorIndustries,
  buildClusterMemberships,
  buildResearchAlignments,
  shapeSponsors,
  type BillAlertRow,
  type CampaignRow,
  type SimilarBillRow,
  type ForumThreadSummary,
} from "./bill-data-shape";

// ── Cached public snapshot ──────────────────────────────────────────────
// /bills/[id] is the biggest remaining crawl surface (676 pages). It mixes a
// large PUBLIC read-set (bill + sponsors + committee leverage + donors +
// clusters + research + news + campaigns + stakeholders + similar bills) with a
// few PER-VIEWER reads (auth, bill_subscriptions, the viewer's civic profile for
// federal delegation targeting, the self-scoped action count, translations).
// Only the public read-set is snapshotted here — ONE cached cookieless
// service-role read-set per bill id (the #827/#831/#832 egress pattern) instead
// of ~20 live DB reads on every visit/crawl. Per-viewer reads stay on the
// request-bound cookie client (bill-page-data.ts and the /api/bills/[id]/viewer route), uncached.
//
// Service-role bypasses RLS, so every public-visibility filter the cookie
// client relied on is re-applied here EXPLICITLY: approved policy_alerts +
// forum_threads, active campaigns + news_items, active research_papers. No
// profiles PII is placed in the snapshot (legislator/stakeholder contact fields
// are public records). unstable_cache keys on the id arg so each bill gets its
// own entry. generateMetadata shares the exact same snapshot.
export async function loadBillPublic(id: string) {
  const sb = createServiceRoleClient();

  // TWO ROUNDS, not sixteen (2026-10-04). This loader awaited ~16 queries
  // one after another and bill pages averaged ~3 s per origin render (7% of
  // all compute; sweeps hit them once per URL, where no cache helps). Ten of
  // the reads need only the id, so they run WITH the bill row; the six that
  // need bill fields or round-one results run together after it. Supabase
  // builders only start on await, so each round is a single Promise.all.
  // Every filter that replicates public RLS is unchanged.
  const [
    billRes,
    extraRes,
    stakeholdersRes,
    similarBills,
    campaignsRes,
    billAlertsRes,
    linkedAlertsRes,
    sponsorsRes,
    membershipsRes,
    alignmentRes,
  ] = await Promise.all([
    sb
      .from("bills")
      .select(
        "id, state, bill_number, title, summary, summary_ai, advocacy_callout, " +
        "status, kratom_relevance, relevance_confidence, last_action, last_action_at, " +
        "source_url, official_url, session_id, scope, locality, active, session_sine_die, " +
        "enriched_at, last_synced_at, " +
        "journey_narrative, amendments_count, journey_analyzed_at, " +
        "substance_targeting, substance_targeting_analyzed_at, " +
        "summary_long, bill_text_versions, text_synced_at, " +
        "local_meta, local_meta_extracted_at, " +
        "opposition_summary_md, repeal_plan_md, " +
        "forum_thread_id",
      )
      .eq("id", id)
      .single(),
    // current_committee_* is a separate read so environments without
    // migration 0123 degrade gracefully (error -> null, no throw).
    sb.from("bills").select("current_committee_name").eq("id", id).single(),
    // Bill stakeholders: public records (RLS using(true)); pre-migration -> empty.
    sb
      .from("bill_stakeholders")
      .select("id, name, title, organization, role_type, reasoning, leaf_stance, seven_oh_stance, leaf_evidence_url, seven_oh_evidence_url, stance_summary, email, phone, website, twitter_handle, linkedin_url")
      .eq("bill_id", id)
      .order("role_type", { ascending: true }),
    // Phase 3 D6 cross-state similarity: self-cached (own unstable_cache, 24h).
    findSimilarBillsCached(id, { limit: 5, minSimilarity: 0.6 }).catch(
      () => [] as Awaited<ReturnType<typeof findSimilarBillsCached>>,
    ),
    // Linked campaigns: active-only replicates the campaigns public RLS.
    // (The admin-only inactive list is never rendered on the cached page.)
    sb
      .from("campaigns")
      .select("id, slug, title, active, auto_generated, created_at")
      .eq("bill_id", id)
      .eq("active", true)
      .order("created_at", { ascending: false }),
    // Alerts linked to this bill: approved-only replicates public RLS.
    sb
      .from("policy_alerts")
      .select("id, title, severity, kind, source_url, occurs_at, created_at")
      .eq("bill_id", id)
      .eq("moderation_status", "approved")
      .order("created_at", { ascending: false })
      .limit(3),
    // Ids of every approved alert on this bill, for the news union below.
    sb.from("policy_alerts").select("id").eq("bill_id", id).eq("moderation_status", "approved"),
    // Sponsors (synced into bill_sponsors, public read).
    sb
      .from("bill_sponsors")
      .select("legislator_id, name, classification, party, district, legislators(full_name, portrait_url, role, party)")
      .eq("bill_id", id)
      .order("classification", { ascending: true }),
    // Coordinated-operation patterns this bill matches (pre-0151 -> error -> empty).
    sb
      .from("bill_cluster_members")
      .select("cluster_id, confidence, match_reason, bill_clusters!inner(slug, name, posture, bill_count, state_count)")
      .eq("bill_id", id),
    // Scientific basis: research_papers.is_active=true replicates public RLS.
    sb
      .from("bill_research_alignment")
      .select("paper_id, relevance_score, match_reason, alignment, research_papers!inner(title, journal, publication_year, pubmed_id, doi, ai_evidence_strength, ai_key_findings_md, is_active)")
      .eq("bill_id", id)
      .eq("research_papers.is_active", true)
      .order("relevance_score", { ascending: false })
      .limit(6),
  ]);

  // .single() reports "no row" as PGRST116: a missing bill, not a failing
  // database. Any other error throws, so the last good snapshot serves.
  if (billRes.error && billRes.error.code !== "PGRST116") throw new Error(`bill ${id}: ${billRes.error.message}`);
  const billRaw = billRes.data;
  if (!billRaw) return { data: null, cacheable: false };
  const bill = billRaw as unknown as BillRow;
  const campaignsRaw = campaignsRes.data;
  const billAlertsRaw = billAlertsRes.data;
  const linkedAlerts = linkedAlertsRes.data;
  const sponsorsRaw = sponsorsRes.data;

  const extra = extraRes.data as { current_committee_name?: unknown } | null;
  const currentCommitteeName: string | null =
    extra && typeof extra.current_committee_name === "string" ? extra.current_committee_name : null;

  const stakeholders = (stakeholdersRes.data ?? []) as StakeholderRow[];

  const campaigns = (campaignsRaw ?? []) as CampaignRow[];

  const isLocalScope = bill.scope === "municipal" || bill.scope === "county";
  const isFederalBill = bill.scope === "federal" || bill.state === "US";

  const billAlerts = (billAlertsRaw ?? []) as BillAlertRow[];
  const alertSourceUrl: string | null = isLocalScope
    ? (billAlerts[0]?.source_url ?? null)
    : null;

  const sponsors = shapeSponsors(sponsorsRaw);
  const sponsorLegIds = sponsors
    .map((s) => s.legislator_id)
    .filter((legId): legId is string => !!legId);

  // News coverage: union of direct bill_id linkage + the policy_alert_id
  // chain. Alert ids (approved) and news (active) replicate public RLS.
  const linkedAlertIds = (linkedAlerts ?? []).map((a: { id: string }) => a.id);
  const orClauses = [`bill_id.eq.${bill.id}`];
  if (linkedAlertIds.length > 0) {
    orClauses.push(`policy_alert_id.in.(${linkedAlertIds.join(",")})`);
  }

  // Similar bills: same stance + active + last 365 days, excluding this bill.
  // The 365-day window anchors to snapshot-fill time (<=15-min drift).
  const since = new Date(Date.now() - 365 * 86400_000).toISOString().slice(0, 10);
  const none = Promise.resolve({ data: null, error: null });

  // Round two: the reads that needed the bill row or round-one results.
  const [forumRes, legsRes, newsRes, donorRes, similarRes, officialGroups, [sessionLabel]] = await Promise.all([
    // Forum thread: approved-only replicates the forum_threads public RLS.
    bill.forum_thread_id
      ? sb
          .from("forum_threads")
          .select("id, state, title, post_count, last_activity_at")
          .eq("id", bill.forum_thread_id)
          .eq("moderation_status", "approved")
          .maybeSingle()
      : none,
    // For municipal/county bills: the full slate of local officials.
    isLocalScope && bill.locality
      ? sb
          .from("legislators")
          .select("id, full_name, role, title, district, party, email, phone, website")
          .eq("state", bill.state)
          .eq("locality", bill.locality)
          .in("role", ["city_council", "mayor", "county_executive", "county_commissioner"])
          .eq("active", true)
          .order("role", { ascending: true })
      : none,
    sb
      .from("news_items")
      .select("id, title, source_name, url, published_at, summary")
      .or(orClauses.join(","))
      .eq("active", true)
      .order("published_at", { ascending: false })
      .limit(80),
    // Donor industries across this bill's sponsors (legislator_donors public
    // read). Federal only in practice: state legislators lack donor data.
    sponsorLegIds.length > 0
      ? sb
          .from("legislator_donors")
          .select("legislator_id, top_industries, resolved_status")
          .in("legislator_id", sponsorLegIds)
          .eq("resolved_status", "matched")
      : none,
    bill.kratom_relevance
      ? sb
          .from("bills")
          .select("id, state, bill_number, title, status, session_sine_die, last_action_at, scope")
          .eq("kratom_relevance", bill.kratom_relevance)
          .eq("active", true)
          .neq("id", bill.id)
          .gte("last_action_at", since)
          .order("last_action_at", { ascending: false })
          .limit(8)
      : none,
    // Bill-level "email your officials" targeting is viewer-INDEPENDENT for
    // state/exec bills, so it's snapshotted here. Federal bills need the
    // viewer's delegation (request-bound in the page body); local scope uses
    // BillLocalActionCard -> null here.
    !isLocalScope && !isFederalBill
      ? getBillOfficialGroups(sb, { state: bill.state, scope: bill.scope }, null)
      : Promise.resolve(null as BillOfficialGroups | null),
    billSessionTexts([bill]),
  ]);
  bill.session_text = sessionLabel;

  const forumThread = (forumRes.data as unknown as ForumThreadSummary | null) ?? null;
  const localOfficials = (legsRes.data ?? []) as LocalOfficial[];
  const newsCoverage: NewsItem[] = dedupNews((newsRes.data ?? []) as NewsItem[], 12);

  const { sponsorIndustryAgg, sponsorsWithDonorData } = aggregateSponsorIndustries(donorRes.data, sponsorLegIds);

  // Committee leverage is computed REQUEST-BOUND in the page body (cookie
  // client), NOT here: legislator_stance is RLS-gated to verified/creator
  // viewers, so a service-role read would leak stance-derived per-person
  // tiers to anon/unverified. See the page body below.

  const billClusterMemberships = buildClusterMemberships(membershipsRes.data);

  const researchAlignments = buildResearchAlignments(alignmentRes.data);

  // Momentum: pure heuristic over the snapshot's own aggregates.
  const momentum = computeBillMomentum({
    last_action_at: bill.last_action_at ?? null,
    status: bill.status ?? null,
    current_committee_name: currentCommitteeName,
    sponsor_count: sponsors.length,
    cluster_count: billClusterMemberships.length,
    recent_news_mentions: newsCoverage.length,
    active: bill.active !== false,
  });

  const similar = (similarRes.data ?? []) as SimilarBillRow[];

  const parts = [billRes, extraRes, stakeholdersRes, campaignsRes, billAlertsRes, linkedAlertsRes, sponsorsRes,
    membershipsRes, alignmentRes, forumRes, legsRes, newsRes, donorRes, similarRes];
  return {
    data: {
      bill,
      currentCommitteeName,
      stakeholders,
      similarBills,
      forumThread,
      campaigns,
      localOfficials,
      billAlerts,
      alertSourceUrl,
      newsCoverage,
      sponsors,
      sponsorIndustryAgg,
      sponsorsWithDonorData,
      billClusterMemberships,
      researchAlignments,
      similar,
      momentum,
      officialGroups,
    },
    // Any failed part may mean missing rows: serve it, never store it.
    cacheable: parts.every((p) => !p.error),
  };
}

export type BillSnapshot = NonNullable<Awaited<ReturnType<typeof loadBillPublic>>["data"]>;
