import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { type SnapshotLoad } from "@/lib/public-snapshots";
import { dedupNews, type NewsItem } from "@/lib/news-dedup";
import type { StateStatusData } from "./StatusHeader";
import type { VoteWatchRow } from "./VotesComing";
import { newsAboutState } from "@/lib/news-state-filter";
import { BillRow, MeetingRow, PastMeetingRow, AlertRow, CampaignRow, BriefingRow, HubFast } from "./state-hub-types";

import { TRACKED_RELEVANCE } from "@/lib/kratom-stance";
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
export async function loadStateHubFast(codeUpper: string): Promise<SnapshotLoad<HubFast>> {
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
      .in("kratom_relevance", [...TRACKED_RELEVANCE])
      .neq("status", "dead")
      .order("last_action_at", { ascending: false, nullsFirst: false })
      .limit(40),
    supabase
      .from("municipal_meetings")
      .select("id, locality, body_name, meeting_at, time_tba, zoom_url, agenda_url")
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
