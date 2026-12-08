import Link from "@/components/Link";
import { notFound } from "next/navigation";
import { unstable_cache } from "next/cache";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { publicSnapshot, type SnapshotLoad } from "@/lib/public-snapshots";
import { jsonLdSafe } from "@/lib/jsonld";
import { SignUpNudge } from "@/components/SignUpNudge";
import { EnablePushNudge } from "@/components/EnablePushNudge";
import { dedupNews, type NewsItem } from "@/lib/news-dedup";
import { StatusHeader, type StateStatusData } from "./StatusHeader";
import { StateOfficials } from "./StateOfficials";
import { StateHQLocalReps } from "./StateHQLocalReps";
import { VotesComing, type VoteWatchRow } from "./VotesComing";
import { AudioReader } from "@/components/AudioReader";
import { SharePageButton } from "@/components/SharePageButton";
import { renderMarkdown, mdToPlainText } from "@/lib/markdown";
import { STATE_NAMES } from "@/lib/state-names";
import { publishedStance } from "@/lib/published-stance";
import { newsAboutState } from "@/lib/news-state-filter";
import { billDisplayStatus } from "@/lib/bill-status";

/**
 * Static + ISR, 15 minutes — matching the snapshot's own revalidate window.
 *
 * WHY (2026-09-08 egress emergency). The page's whole public read set was
 * already a cookieless service-role snapshot inside unstable_cache, so the
 * force-dynamic here was the only thing left forcing 51 crawlable state pages
 * to re-render (and re-query) on every hit. Two child server components were
 * also reading cookies and would have kept it dynamic regardless:
 *   - StateOfficials  -> now uses the anon client; it only ever read public
 *     record (officials + votes), and anon RLS returns identical rows.
 *   - StateHQLocalReps -> now a CLIENT component fetching
 *     /api/states/[code]/my-reps. It shows one visitor's own district
 *     representatives, so it could never be baked into a shared cached page;
 *     it is fetched, never rendered-then-hidden.
 *
 * generateStaticParams is MANDATORY here, not optional: on a dynamic segment
 * `export const revalidate` alone leaves the route server-rendered on demand.
 * Returning an empty array means "render on first request, then cache", which
 * avoids fanning out 51 renders at build time.
 *
 * And the reason this matters beyond egress: exceeding the free-tier cap
 * RESTRICTS the Supabase project rather than billing for it. Dynamic routes
 * 500 in that state; a prerendered one is a file on the CDN and keeps serving.
 */
export const revalidate = 900;

export function generateStaticParams() {
  return [];
}

type Props = { params: Promise<{ code: string }> };

const SITE = process.env.NEXT_PUBLIC_APP_URL || "https://www.ikratom.org";

export async function generateMetadata({ params }: Props) {
  const { code } = await params;
  const codeUpper = code.toUpperCase();
  const stateName = STATE_NAMES[codeUpper];
  if (!stateName) return { title: "State" };
  return {
    title: `${stateName} kratom policy — bills, meetings, calls`,
    alternates: { canonical: `/states/${codeUpper}` },
    description: `Every kratom-policy event in ${stateName}: bills, hearings, municipal meetings, recent alerts. Take action with one-click calls + emails.`,
    openGraph: {
      title: `${stateName} kratom advocacy hub`,
      description: `Every kratom-policy event in ${stateName} — bills, hearings, municipal meetings, news.`,
      url: `${SITE}/states/${codeUpper}`,
      siteName: "iKratom",
    },
  };
}

// ── Cached public snapshot ──────────────────────────────────────────────
// Everything the page itself reads is public + identical for every visitor
// (bills, meetings, alerts, campaigns, briefing, news, threat stats,
// clusters, operators), so the whole read set is snapshotted per state
// (15-min revalidate) instead of ~16 live DB reads on every visit/crawl —
// same pattern as / + /states + /status: a COOKIELESS service-role client
// inside unstable_cache, selecting only public-safe columns. unstable_cache
// keys on the codeUpper arg, so each state gets its own entry. User-specific
// content on this page lives in child components (StateHQLocalReps, the
// nudges) and stays on the request-bound path, uncached.

type BillRow = {
  id: string; bill_number: string; title: string | null; status: string | null;
  session_sine_die: boolean | null;
  kratom_relevance: string | null; last_action: string | null; last_action_at: string | null;
  scope: string | null; locality: string | null;
};
type MeetingRow = {
  id: string; locality: string | null; body_name: string | null;
  meeting_at: string; zoom_url: string | null; agenda_url: string | null;
};
type PastMeetingRow = {
  id: string; locality: string | null; body_name: string | null;
  meeting_at: string; kratom_relevance: string | null; agenda_url: string | null;
};
type AlertRow = {
  id: string; kind: string; severity: string; title: string; body: string | null;
  locality: string; created_at: string; occurs_at: string | null;
  bill_id: string | null; source_url: string | null;
  /** Resolved real-event date (occurs_at → linked news → bill action → created_at). */
  event_at: string;
};
type CampaignRow = { id: string; slug: string; title: string; blurb: string | null };
type BriefingRow = {
  state: string; generated_at: string | null; generated_by_provider: string | null;
  body_md: string | null; manual_addendum_md: string | null;
};
type StateClusterRow = { slug: string; name: string; posture: string; bill_count: number };
type StateOperator = {
  legislator_id: string;
  full_name: string;
  role: string;
  party: string | null;
  cluster_slugs: string[];
  bill_count: number;
};

type HubFast = {
  stateStatus: StateStatusData | null;
  statusBillHrefs: Record<string, string>;
  allBills: BillRow[];
  meetings: MeetingRow[];
  pastMeetings: PastMeetingRow[];
  /** Before the Vote: pending local votes whose state the story proves (0341/0343). */
  votes: VoteWatchRow[];
  alerts: AlertRow[];
  campaigns: CampaignRow[];
  briefing: BriefingRow | null;
  news: NewsItem[];
  takebackBill: { id: string; status: string; bill_number: string } | null;
};
type ThreatStats = {
  active_opponent: number; hostile_decision_maker: number; flippable_target: number; champion: number;
  sympathetic_ally: number; education_target: number; low_priority: number;
};
type HubLegislative = { threatStats: ThreatStats; stateClusters: StateClusterRow[]; stateOperators: StateOperator[] };

const emptyThreatStats = (): ThreatStats => ({
  active_opponent: 0, hostile_decision_maker: 0, flippable_target: 0, champion: 0,
  sympathetic_ally: 0, education_target: 0, low_priority: 0,
});

/**
 * The hub's public reads, in TWO snapshots with different lifetimes
 * (2026-10-13). What moves by the hour (bills, meetings, alerts, news, the
 * briefing, the status header) keeps the 15-minute window it always had. The
 * legislative aggregates (threat tiers, coordinated operations, operators)
 * come from roster, stance, sponsor and committee tables that only change when
 * the syncs run; they were about half of every render's bytes, re-read every
 * 15 minutes for nothing, and now refresh every 6 hours.
 *
 * Both go through publicSnapshot (R2), so the last good copy survives deploys
 * and is served if Supabase is failing (a loader THROWS on its core query
 * rather than caching an empty page). Bump a "v1" if that part's shape changes.
 */
async function loadStateHubFast(codeUpper: string): Promise<SnapshotLoad<HubFast>> {
  const supabase = createServiceRoleClient();
  const now = new Date();
  const since30d = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const horizon = new Date(now.getTime() + 90 * 86_400_000).toISOString();
  // Past meetings within 14 days are still the live fight (the Suffolk County
  // vote two days after it happened was the centre of NY organising).
  const pastMeetingWindow = new Date(now.getTime() - 14 * 86_400_000).toISOString();
  // News: 60 days, wider than alerts, because coverage stays useful longer.
  const newsSince = new Date(now.getTime() - 60 * 86_400_000).toISOString();

  // Round one fires every independent read at once (Supabase builders only
  // start on await, so they must sit in the same Promise.all).
  const [bills, meetings, pastMeetings, alerts, campaigns, briefing, newsRaw, takebackBill, statusRes, votes] = await Promise.all([
    supabase
      .from("bills")
      .select("id, bill_number, title, status, session_sine_die, kratom_relevance, last_action, last_action_at, scope, locality")
      // The `active` flag (LegiScan session hygiene) is the currency signal; a
      // wall-clock window hid live carryover bills.
      .eq("state", codeUpper)
      .eq("active", true)
      .in("kratom_relevance", ["anti", "pro"])
      .neq("status", "dead")
      .order("last_action_at", { ascending: false, nullsFirst: false })
      .limit(40),
    supabase
      .from("municipal_meetings")
      .select("id, locality, body_name, meeting_at, zoom_url, agenda_url")
      .eq("state", codeUpper)
      .eq("moderation_status", "approved")
      .gte("meeting_at", now.toISOString())
      .lte("meeting_at", horizon)
      .order("meeting_at", { ascending: true })
      .limit(15),
    supabase
      .from("municipal_meetings")
      .select("id, locality, body_name, meeting_at, kratom_relevance, agenda_url")
      .eq("state", codeUpper)
      .eq("moderation_status", "approved")
      .eq("kratom_relevance", "confirmed")
      .gte("meeting_at", pastMeetingWindow)
      .lt("meeting_at", now.toISOString())
      .order("meeting_at", { ascending: false })
      .limit(5),
    supabase
      .from("policy_alerts")
      .select("id, kind, severity, title, body, locality, created_at, occurs_at, bill_id, source_url")
      // The value MUST be double-quoted: its comma otherwise splits the or()
      // list and PostgREST rejects the whole filter (every state page once
      // showed zero alerts because of it).
      .or(`locality.eq.${codeUpper},locality.ilike."%, ${codeUpper}"`)
      .eq("moderation_status", "approved")
      .in("severity", ["critical", "alert"])
      .gte("created_at", since30d)
      .order("created_at", { ascending: false })
      .limit(30), // larger pull — many drop after the real-event-date filter
    supabase
      .from("campaigns")
      .select("id, slug, title, blurb")
      .eq("state", codeUpper)
      .eq("active", true)
      .order("created_at", { ascending: false })
      .limit(5),
    supabase
      .from("state_briefings")
      .select("state, generated_at, generated_by_provider, body_md, manual_addendum_md")
      .eq("state", codeUpper)
      .eq("is_active", true)
      .maybeSingle(),
    supabase
      .from("news_items")
      .select("id, title, source_name, url, published_at, summary")
      // Filed here, or filed elsewhere and about this state too (0301).
      .or(newsAboutState(codeUpper))
      .eq("active", true)
      .not("body_has_kratom_keyword", "is", false)
      .gte("published_at", newsSince)
      .order("published_at", { ascending: false })
      .limit(40),
    // Takeback status: an enacted (or imminent) state ban with curated
    // opposition intel gets a link to its takeback plan in the header.
    supabase
      .from("bills")
      .select("id, status, bill_number")
      .eq("state", codeUpper)
      .eq("active", true)
      .eq("scope", "state")
      .eq("kratom_relevance", "anti")
      .in("status", ["enacted", "passed_chamber"])
      .not("opposition_summary_md", "is", null)
      .order("status", { ascending: true })
      .limit(1)
      .maybeSingle(),
    // Canonical status (Mission Control). maybeSingle() → null when no row.
    supabase
      .from("state_status")
      .select(
        "derived_leaf_status, derived_7oh_status, basis, admin_leaf_status, admin_7oh_status, admin_note, confirmed_at, leaf_evidence_bill, sevenoh_evidence_bill",
      )
      .eq("state", codeUpper)
      .maybeSingle(),
    supabase
      .from("local_vote_watches")
      .select("id, place, stage, next_vote_date, first_alert_id, last_alert_id, meeting_id, last_seen_at")
      .eq("state", codeUpper)
      .eq("status", "pending")
      // A likely-but-unproven state never goes on a public page (0343).
      .eq("state_pinned", true)
      .order("last_seen_at", { ascending: false })
      .limit(10),
  ]);
  if (bills.error) throw new Error(`state hub ${codeUpper}: ${bills.error.message}`);

  const stateStatus = (statusRes.data as StateStatusData | null) ?? null;
  const statusNums = stateStatus
    ? (Array.from(new Set([stateStatus.leaf_evidence_bill, stateStatus.sevenoh_evidence_bill].filter(Boolean))) as string[])
    : [];
  const rawAlerts = (alerts.data ?? []) as Array<Omit<AlertRow, "event_at">>;
  const alertIds = rawAlerts.map((a) => a.id);
  const alertBillIds = rawAlerts.map((a) => a.bill_id).filter(Boolean) as string[];
  const none = Promise.resolve({ data: null, error: null });

  // Round two: the reads that need round one, in parallel.
  const [hrefRes, newsLinksRes, alertBillsRes] = await Promise.all([
    // Inlined resolveBillHrefs (src/modules/state-status/evidence.ts) — that
    // helper builds the cookie-bound request client. Same query, same shape.
    statusNums.length
      ? supabase.from("bills").select("id, bill_number").eq("state", codeUpper).in("bill_number", statusNums)
      : none,
    alertIds.length
      ? supabase.from("news_items").select("policy_alert_id, published_at").in("policy_alert_id", alertIds)
      : none,
    alertBillIds.length
      ? supabase.from("bills").select("id, last_action_at").in("id", alertBillIds)
      : none,
  ]);

  const statusBillHrefs: Record<string, string> = {};
  for (const b of (hrefRes.data as { id: string; bill_number: string | null }[] | null) ?? []) {
    if (b.bill_number && !statusBillHrefs[b.bill_number]) statusBillHrefs[b.bill_number] = `/bills/${b.id}`;
  }

  // Real-event date for each alert (occurs_at → linked news → bill action →
  // created_at), matching PRs #199 + #203, so 100-day-old news doesn't read as
  // a recent alert just because it was classified today. The freshness cut
  // itself runs per request in the page, against live now().
  const newsByAlertId = new Map<string, string>();
  for (const n of (newsLinksRes.data ?? []) as Array<{ policy_alert_id: string; published_at: string }>) {
    if (n.policy_alert_id && !newsByAlertId.has(n.policy_alert_id)) newsByAlertId.set(n.policy_alert_id, n.published_at);
  }
  const billLastActionByBillId = new Map<string, string>();
  for (const b of (alertBillsRes.data ?? []) as Array<{ id: string; last_action_at: string | null }>) {
    if (b.last_action_at) billLastActionByBillId.set(b.id, b.last_action_at);
  }
  const alertsWithEvent: AlertRow[] = rawAlerts.map((a) => {
    const at = a.occurs_at
      ?? newsByAlertId.get(a.id)
      ?? (a.bill_id ? billLastActionByBillId.get(a.bill_id) : undefined)
      ?? a.created_at;
    return { ...a, event_at: new Date(at).toISOString() };
  });

  const parts = [bills, meetings, pastMeetings, alerts, campaigns, briefing, newsRaw, takebackBill, statusRes, hrefRes, newsLinksRes, alertBillsRes, votes];
  return {
    data: {
      stateStatus,
      statusBillHrefs,
      allBills: (bills.data ?? []) as BillRow[],
      meetings: (meetings.data ?? []) as MeetingRow[],
      pastMeetings: (pastMeetings.data ?? []) as PastMeetingRow[],
      votes: (votes.data ?? []) as VoteWatchRow[],
      alerts: alertsWithEvent,
      campaigns: (campaigns.data ?? []) as CampaignRow[],
      briefing: (briefing.data as BriefingRow | null) ?? null,
      // Shared dedup (src/lib/news-dedup.ts): strips outlet suffixes and keeps
      // the earliest copy of each story.
      news: dedupNews((newsRaw.data ?? []) as NewsItem[], 12),
      takebackBill: (takebackBill.data as HubFast["takebackBill"]) ?? null,
    },
    // Any failed part may mean missing rows: serve it, never store it.
    cacheable: parts.every((p) => !p.error),
  };
}

async function loadStateHubLegislative(codeUpper: string): Promise<SnapshotLoad<HubLegislative>> {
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
      .in("bills.kratom_relevance", ["anti", "pro"]),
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

const getStateHub = unstable_cache(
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

/**
 * /states/[code] — single-state aggregated landing page.
 *
 * Pulls everything relevant to a single state in one place:
 *   - Active bills (anti / pro)
 *   - Upcoming approved municipal_meetings (next 90d)
 *   - Recent approved policy_alerts (last 30d)
 *   - Active campaigns
 *   - Link to state briefing
 *   - Calendar / pulse cross-links scoped to this state
 *
 * Designed to be shareable: someone organizing in TX can send
 * https://www.ikratom.org/states/TX to allies and it's a full picture
 * of TX policy state.
 */
export default async function StatePage({ params }: Props) {
  const { code } = await params;
  const codeUpper = code.toUpperCase();
  const stateName = STATE_NAMES[codeUpper];
  if (!stateName) notFound();

  const {
    stateStatus,
    statusBillHrefs,
    allBills,
    meetings,
    pastMeetings,
    votes = [],
    alerts,
    campaigns,
    briefing,
    news,
    takebackBill,
    threatStats,
    stateClusters,
    stateOperators,
  } = await getStateHub(codeUpper);

  const actionableThreatCount =
    threatStats.active_opponent +
    threatStats.hostile_decision_maker +
    threatStats.flippable_target +
    threatStats.champion +
    threatStats.sympathetic_ally;

  // Freshness cut over the snapshot's resolved event dates — live now()
  // so a cached snapshot never holds an alert past its 30-day window.
  const STATE_FRESH_DAYS = 30;
  const STATE_FRESH_MS = STATE_FRESH_DAYS * 86_400_000;
  const freshAlerts = alerts.filter((a) =>
    Date.now() - new Date(a.event_at).getTime() <= STATE_FRESH_MS
  ).slice(0, 10);

  // Bucket bills: county/municipal-scope active fights surface FIRST
  // because they're concrete + actionable (a vote is happening soon
  // in your county vs an abstract state-bill-in-committee). State-scope
  // bills are split into "moving recently" (last 90 days) vs "tracked
  // but quiet" so the page doesn't drown a hot local fight under a
  // pile of stale state-scope bills.
  const RECENT_STATE_DAYS = 90;
  const recentCutoff = Date.now() - RECENT_STATE_DAYS * 86_400_000;
  const localFights = allBills.filter(b => b.scope === "county" || b.scope === "municipal");
  const movingStateBills = allBills.filter(b =>
    b.scope === "state"
    && b.last_action_at != null
    && new Date(b.last_action_at).getTime() >= recentCutoff
  );
  const quietStateBills = allBills.filter(b =>
    b.scope === "state"
    && (b.last_action_at == null || new Date(b.last_action_at).getTime() < recentCutoff)
  );

  const totalSignals = allBills.length
    + meetings.length
    + pastMeetings.length
    + freshAlerts.length
    + campaigns.length;

  // Schema.org WebPage with CollectionPage mainEntity — describes this
  // as a state-policy hub for AI summarizers and search engines. The
  // mainEntity carries the actual content classification so AI agents
  // can answer 'what's happening with kratom in TX?' by citing us.
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: `Kratom policy in ${stateName}`,
    description: `Every active kratom-policy signal we're tracking for ${stateName}: bills, hearings, municipal meetings, alerts, campaigns.`,
    url: `${SITE}/states/${codeUpper}`,
    inLanguage: "en-US",
    isAccessibleForFree: true,
    isPartOf: { "@type": "WebSite", name: "iKratom", url: SITE },
    about: {
      "@type": "AdministrativeArea",
      name: stateName,
      identifier: codeUpper,
      addressCountry: "US",
    },
    mainEntity: {
      "@type": "CollectionPage",
      numberOfItems: totalSignals,
      itemListElement: [
        ...(allBills.slice(0, 5).map((b: { id: string; bill_number: string; title: string | null }) => ({
          "@type": "Legislation",
          name: `${codeUpper} ${b.bill_number}`,
          description: b.title?.slice(0, 200),
          url: `${SITE}/bills/${b.id}`,
          legislationJurisdiction: { "@type": "AdministrativeArea", name: stateName },
        }))),
        ...(meetings.slice(0, 5).map((m: { id: string; locality: string | null; body_name: string | null; meeting_at: string }) => ({
          "@type": "Event",
          name: `${m.locality ?? codeUpper} ${m.body_name ?? "meeting"}`,
          startDate: m.meeting_at,
          url: `${SITE}/meetings/${m.id}`,
        }))),
      ],
    },
  };

  // Folded AI field briefing (state_briefings) — narrative prose + Kokoro
  // Listen, rendered inline so /briefings/state/[code] can redirect here.
  // The LIVE sections above/below are the actionable meat; this is context.
  const b = briefing;
  const briefingMd = b?.body_md
    ? (b.manual_addendum_md ? `${b.manual_addendum_md}\n\n---\n\n${b.body_md}` : b.body_md)
    : "";
  const briefingHtml = briefingMd ? renderMarkdown(briefingMd) : "";
  const briefingText = briefingMd ? mdToPlainText(briefingMd) : "";

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdSafe(jsonLd) }}
      />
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

      {/* Takeback intel banner — fires only for the 7 banning states
          (where opposition_summary_md is editorially populated). Surfaces
          the curated repeal plan directly from the state landing so an
          organizer in AL/AR/IN/RI/VT/WI/TN sees it without clicking
          through to /banned first. */}
      {takebackBill && (
        <Link
          href={`/bills/${takebackBill.id}`}
          className="mb-6 block rounded-lg border-2 border-amber-700/50 bg-amber-950/15 p-4 hover:border-amber-400"
        >
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-amber-300">
              🎯 Takeback plan
            </span>
            <span className="text-[10px] text-zinc-500">
              {takebackBill.status === "passed_chamber" ? "imminent ban" : "enacted ban"} · {takebackBill.bill_number}
            </span>
          </div>
          <p className="mt-1 text-sm font-semibold text-zinc-100">
            {stateName} has curated repeal intel — who pushed the ban + named legislators + phased action plan
          </p>
          <p className="mt-1 text-[11px] text-amber-300">Open the full plan →</p>
        </Link>
      )}

      {/* Signup nudge — only renders for anonymous visitors. The state
          hub is a high-intent surface (someone deliberately landed on
          /states/TX), so the value prop is concrete: be the first TX
          advocate notified when something happens. */}
      <SignUpNudge context="state" stateCode={codeUpper} className="mb-8" />
      <EnablePushNudge context="state" stateCode={codeUpper} className="mb-8" />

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

      {/* State bills MOVING — last 90 days of legislative activity. */}
      {movingStateBills.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-2 text-sm font-bold uppercase tracking-wider text-zinc-300">
            State bills moving · {movingStateBills.length}
          </h2>
          <p className="mb-3 text-[11px] text-zinc-500">
            State-scope bills with legislative activity in the last 90 days.
          </p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {movingStateBills.map((b) => {
              const daysAgo = b.last_action_at ? Math.floor((Date.now() - new Date(b.last_action_at).getTime()) / 86_400_000) : null;
              return (
                <li key={b.id}>
                  <Link
                    href={`/bills/${b.id}`}
                    className={`block rounded-md border p-3 hover:border-emerald-500 ${
                      b.kratom_relevance === "anti"
                        ? "border-red-700/40 bg-red-950/10"
                        : "border-emerald-700/40 bg-emerald-950/10"
                    }`}
                  >
                    <p className="flex items-baseline gap-2">
                      <span className="font-mono text-sm font-bold text-zinc-100">{b.bill_number}</span>
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                        b.kratom_relevance === "anti" ? "bg-red-950/40 text-red-300" : "bg-emerald-950/40 text-emerald-300"
                      }`}>
                        {b.kratom_relevance === "anti" ? "🚫 restrictive" : "✅ supportive"}
                      </span>
                      <span className="ml-auto text-[10px] text-zinc-500">{billDisplayStatus(b)}{daysAgo != null && ` · ${daysAgo}d`}</span>
                    </p>
                    {b.title && <p className="mt-1 line-clamp-2 text-xs text-zinc-400">{b.title}</p>}
                    {b.last_action && (
                      <p className="mt-1 text-[10px] text-zinc-600">{b.last_action}</p>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Local fights — county/municipal-scope active battles. Pinned at
          the top because they're concrete + actionable (e.g. Suffolk
          County Resolution 1279-2026 currently tabled; users in NY need
          to see this prominently). */}
      {localFights.length > 0 && (
        <section className="mb-8 rounded-lg border-2 border-red-700/40 bg-gradient-to-br from-red-950/20 to-zinc-950/40 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-bold uppercase tracking-wider text-red-300">
              🚨 Active local fights · {localFights.length}
            </h2>
            <span className="text-[10px] text-zinc-500">county + city ordinances</span>
          </div>
          <p className="mt-1 text-[11px] text-zinc-400">
            County and city-level kratom-ordinance fights happening in {stateName} right now. These are the moments where a small number of votes decides the outcome.
          </p>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {localFights.map((b) => {
              const daysAgo = b.last_action_at ? Math.floor((Date.now() - new Date(b.last_action_at).getTime()) / 86_400_000) : null;
              return (
                <li key={b.id}>
                  <Link
                    href={`/bills/${b.id}`}
                    className="block rounded-md border-2 border-red-700/40 bg-zinc-950/60 p-3 hover:border-red-400"
                  >
                    <p className="flex flex-wrap items-baseline gap-2">
                      <span className="rounded bg-red-950/40 px-1.5 py-0.5 text-[10px] font-bold uppercase text-red-300">
                        {b.scope}
                      </span>
                      <span className="font-mono text-xs font-bold text-zinc-100">{b.bill_number}</span>
                      {daysAgo != null && (
                        <span className="ml-auto text-[10px] text-zinc-500">{daysAgo}d ago</span>
                      )}
                    </p>
                    {b.locality && (
                      <p className="mt-1 text-xs font-semibold text-zinc-200">{b.locality}</p>
                    )}
                    {b.title && <p className="mt-1 line-clamp-2 text-[11px] text-zinc-400">{b.title}</p>}
                    {b.last_action && (
                      <p className="mt-1 text-[10px] text-zinc-600 line-clamp-1">{b.last_action}</p>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Active campaigns — after the bills sections per owner spec
          (state bills → local fights → campaigns). */}
      {campaigns.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-emerald-300">
            Active campaigns
          </h2>
          <ul className="space-y-2">
            {campaigns.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/campaigns/${c.slug}`}
                  className="block rounded-md border border-emerald-700/40 bg-emerald-950/15 p-4 hover:border-emerald-500"
                >
                  <p className="font-semibold text-zinc-100">{c.title}</p>
                  {c.blurb && <p className="mt-1 text-sm text-zinc-400">{c.blurb}</p>}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Your officials — collapsible directory with one-tap email/call
          (owner spec 2026-06-11: dropdowns inside the main dropdown). */}
      <StateOfficials state={codeUpper} stateName={stateName} />

      {/* State bills TRACKED but quiet — collapsed by default so the
          page leads with what's actually moving. */}
      {quietStateBills.length > 0 && (
        <section className="mb-8">
          <details className="rounded-md border border-zinc-800 bg-zinc-950/40 p-3">
            <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wider text-zinc-500 hover:text-zinc-300">
              Tracked but quiet (90+ days no action) · {quietStateBills.length}
            </summary>
            <p className="mt-2 text-[11px] text-zinc-500">
              These bills exist in the {stateName} legislature&apos;s system but haven&apos;t moved in 3+ months. Likely from a closed session or in a holding pattern. Useful context; not urgent.
            </p>
            <ul className="mt-3 grid gap-1 sm:grid-cols-2">
              {quietStateBills.map((b) => (
                <li key={b.id}>
                  <Link
                    href={`/bills/${b.id}`}
                    className="block rounded border border-zinc-800 bg-zinc-950/40 px-3 py-2 text-[11px] hover:border-zinc-600"
                  >
                    <span className="font-mono text-zinc-300">{b.bill_number}</span>
                    <span className={`ml-2 rounded px-1 py-0.5 text-[9px] uppercase ${
                      b.kratom_relevance === "anti" ? "text-red-400" : "text-emerald-400"
                    }`}>
                      {b.kratom_relevance}
                    </span>
                    {b.title && <span className="ml-2 text-zinc-500">— {b.title.slice(0, 60)}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          </details>
        </section>
      )}

      {/* Before the Vote: local votes still pending here. A snapshot stored
          before this field existed has no `votes`, hence the default above. */}
      <VotesComing votes={votes} meetings={meetings} stateName={stateName} />

      {/* Recent past meetings (last 14 days, kratom-confirmed). Critical
          for the Suffolk County case: vote happened 2 days ago. The page
          would otherwise miss it entirely (the "next 90 days" filter only
          shows future meetings). */}
      {pastMeetings.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-orange-300">
            Just happened · last 14 days
          </h2>
          <ul className="space-y-2">
            {pastMeetings.map((m: { id: string; locality: string | null; body_name: string | null; meeting_at: string; agenda_url: string | null }) => {
              const when = new Date(m.meeting_at);
              const daysAgo = Math.floor((Date.now() - when.getTime()) / 86_400_000);
              return (
                <li key={m.id}>
                  <Link
                    href={`/meetings/${m.id}`}
                    className="block rounded-md border border-orange-700/40 bg-orange-950/15 p-3 hover:border-orange-500"
                  >
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="rounded bg-orange-900/40 px-1.5 py-0.5 text-[10px] font-bold uppercase text-orange-300">
                        {daysAgo === 0 ? "today" : daysAgo === 1 ? "yesterday" : `${daysAgo}d ago`}
                      </span>
                      <span className="font-semibold text-zinc-100">
                        {m.locality}{m.body_name ? ` · ${m.body_name}` : ""}
                      </span>
                      <span className="ml-auto text-[10px] text-zinc-500">
                        {when.toLocaleString(undefined, { month: "short", day: "numeric" })}
                      </span>
                    </div>
                    <p className="mt-1 text-[10px] text-zinc-500">
                      Recent local meeting where kratom appeared on the agenda. Click for outcome + follow-up coverage.
                    </p>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Upcoming meetings */}
      {meetings.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-amber-300">
            Upcoming meetings · next 90 days
          </h2>
          <ul className="space-y-2">
            {meetings.map((m) => {
              const when = new Date(m.meeting_at);
              const days = Math.ceil((when.getTime() - Date.now()) / 86_400_000);
              return (
                <li key={m.id}>
                  <Link
                    href={`/meetings/${m.id}`}
                    className="block rounded-md border border-amber-700/30 bg-amber-950/10 p-3 hover:border-amber-500"
                  >
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="rounded bg-amber-900/40 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-300">
                        in {days}d
                      </span>
                      <span className="font-semibold text-zinc-100">
                        {m.locality}{m.body_name ? ` · ${m.body_name}` : ""}
                      </span>
                      <span className="ml-auto text-[10px] text-zinc-500">
                        {when.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                      </span>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* State operators — legislators primary-sponsoring cluster-
          membered bills here. Shows who's running the local arm of
          the coordinated operations. Sorted by cluster-count then
          bill-count; ≥1 cluster filter. Limit 8. */}
      {stateOperators.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-2 text-sm font-bold uppercase tracking-wider text-red-300">
            🕸 State operators · who&apos;s running the operations here
          </h2>
          <p className="mb-3 text-[11px] text-zinc-500">
            Legislators primary-sponsoring bills in {codeUpper} that match a detected coordinated
            operation. Multi-operation operators are the most networked actors locally.
          </p>
          <ul className="space-y-1.5">
            {stateOperators.slice(0, 8).map((o) => (
              <li key={o.legislator_id} className="rounded border border-red-700/30 bg-red-950/10 px-3 py-1.5 text-[11px]">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <Link href={`/legislators/${o.legislator_id}/briefing`} className="font-semibold text-red-100 hover:underline">
                    {o.full_name}
                  </Link>
                  <span className="rounded bg-zinc-900/60 px-1.5 py-0.5 font-mono text-[9px] uppercase text-zinc-300">
                    {o.role.replace(/_/g, " ")}
                  </span>
                  {o.party && (
                    <span className="text-[10px] text-zinc-500">{o.party}</span>
                  )}
                  <span className="ml-auto font-mono text-[10px] text-zinc-300">
                    <strong>{o.cluster_slugs.length}</strong> op{o.cluster_slugs.length === 1 ? "" : "s"} · <strong>{o.bill_count}</strong> bill{o.bill_count === 1 ? "" : "s"}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap gap-1 text-[10px]">
                  {o.cluster_slugs.slice(0, 4).map((slug) => (
                    <Link
                      key={slug}
                      href={`/intel/operations/${slug}`}
                      className="rounded bg-zinc-900/60 px-1.5 py-0.5 font-mono text-zinc-300 hover:text-emerald-400"
                    >
                      {slug.replace(/_/g, " ")}
                    </Link>
                  ))}
                  {o.cluster_slugs.length > 4 && (
                    <span className="text-zinc-500">+ {o.cluster_slugs.length - 4} more</span>
                  )}
                </div>
              </li>
            ))}
            {stateOperators.length > 8 && (
              <li className="pt-1 text-[10px] text-zinc-500">
                + {stateOperators.length - 8} more state operators not shown.
              </li>
            )}
          </ul>
        </section>
      )}

      {/* Recent alerts */}
      {freshAlerts.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-red-300">
            Recent alerts · last 30 days
          </h2>
          <ul className="space-y-2">
            {freshAlerts.map((a) => {
              const when = new Date(a.created_at);
              const daysAgo = Math.floor((Date.now() - when.getTime()) / 86_400_000);
              return (
                <li key={a.id} className={`rounded-md border p-3 ${
                  a.severity === "critical"
                    ? "border-red-700/40 bg-red-950/10"
                    : "border-amber-700/30 bg-amber-950/10"
                }`}>
                  <div className="flex items-baseline gap-2">
                    <span className={`text-xs ${a.severity === "critical" ? "text-red-300" : "text-amber-300"}`}>
                      {a.severity === "critical" ? "🚨" : "⚠️"}
                    </span>
                    <p className="flex-1 text-sm font-semibold text-zinc-100">{a.title}</p>
                    <span className="text-[10px] text-zinc-500">{daysAgo}d ago</span>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* News coverage in this state — last 60d, deduped across syndicates.
          Same chain logic as /bills/[id] but state-wide rather than bill-
          scoped. Owner directive 2026-05-14: 'we have so much information
          that has context to correlate to each other... putting them
          together and telling their stories.' */}
      {news.length > 0 && (
        <section className="mb-8">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-300">
              📰 News in {stateName} · {news.length}
            </h2>
            <span className="text-[10px] text-zinc-500">last 60 days, deduped</span>
          </div>
          <p className="mt-1 text-[11px] text-zinc-500">
            Every news article we&apos;ve indexed mentioning kratom + {stateName}. Collapsed across syndicates (News12 affiliates, AOL/MSN echoes) to one entry per real story.
          </p>
          <ul className="mt-3 space-y-2">
            {news.map((n) => (
              <li key={n.id}>
                {/* Internal-circle rule: state pages link to OUR news reader;
                    the original source link lives on /news/[id] only. */}
                <a
                  href={`/news/${n.id}`}
                  className="block rounded-md border border-zinc-800 bg-zinc-950/60 p-3 hover:border-emerald-500"
                >
                  <div className="flex flex-wrap items-baseline gap-2 text-[11px]">
                    {n.source_name && (
                      <span className="rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-zinc-300">
                        {n.source_name}
                      </span>
                    )}
                    {n.published_at && (
                      <span className="text-zinc-500">
                        {new Date(n.published_at).toLocaleDateString()}
                      </span>
                    )}
                    <span className="ml-auto text-emerald-400">read →</span>
                  </div>
                  <p className="mt-1 text-sm font-medium text-zinc-100 line-clamp-2">
                    {n.title}
                  </p>
                  {n.summary && (
                    <p className="mt-1 text-[11px] text-zinc-500 line-clamp-2">
                      {n.summary.slice(0, 200)}
                    </p>
                  )}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer className="mt-10 rounded-md border border-zinc-800 bg-zinc-950/40 p-4 text-xs text-zinc-400">
        <p className="font-semibold text-zinc-200">Want to organize in {stateName}?</p>
        <p className="mt-1">
          Sign up, pick &ldquo;{stateName}&rdquo; in your profile, and you&apos;ll get
          push notifications the moment a bill moves, a hearing is announced,
          or a city council puts kratom on the agenda.
          {" "}<Link href="/signup" className="font-semibold text-emerald-400 hover:underline">
            Join iKratom →
          </Link>
        </p>
      </footer>
    </div>
  );
}
