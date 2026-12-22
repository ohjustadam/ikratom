import type { NewsItem } from "@/lib/news-dedup";
import type { StateStatusData } from "./StatusHeader";
import type { VoteWatchRow } from "./VotesComing";

export const SITE = process.env.NEXT_PUBLIC_APP_URL || "https://www.ikratom.org";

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

export type BillRow = {
  id: string; bill_number: string; title: string | null; status: string | null;
  session_sine_die: boolean | null;
  kratom_relevance: string | null; last_action: string | null; last_action_at: string | null;
  scope: string | null; locality: string | null;
};
export type MeetingRow = {
  id: string; locality: string | null; body_name: string | null;
  meeting_at: string; time_tba?: boolean | null; zoom_url: string | null; agenda_url: string | null;
};
export type PastMeetingRow = {
  id: string; locality: string | null; body_name: string | null;
  meeting_at: string; kratom_relevance: string | null; agenda_url: string | null;
};
export type AlertRow = {
  id: string; kind: string; severity: string; title: string; body: string | null;
  locality: string; created_at: string; occurs_at: string | null;
  bill_id: string | null; source_url: string | null;
  /** Resolved real-event date (occurs_at → linked news → bill action → created_at). */
  event_at: string;
};
export type CampaignRow = { id: string; slug: string; title: string; blurb: string | null };
export type BriefingRow = {
  state: string; generated_at: string | null; generated_by_provider: string | null;
  body_md: string | null; manual_addendum_md: string | null;
};
export type StateClusterRow = { slug: string; name: string; posture: string; bill_count: number };
export type StateOperator = {
  legislator_id: string;
  full_name: string;
  role: string;
  party: string | null;
  cluster_slugs: string[];
  bill_count: number;
};

export type HubFast = {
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
export type ThreatStats = {
  active_opponent: number; hostile_decision_maker: number; flippable_target: number; champion: number;
  sympathetic_ally: number; education_target: number; low_priority: number;
};
export type HubLegislative = { threatStats: ThreatStats; stateClusters: StateClusterRow[]; stateOperators: StateOperator[] };

export const emptyThreatStats = (): ThreatStats => ({
  active_opponent: 0, hostile_decision_maker: 0, flippable_target: 0, champion: 0,
  sympathetic_ally: 0, education_target: 0, low_priority: 0,
});

