import type { LocalMeta } from "./BillLocalActionCard";

export type BillRow = {
  id: string;
  state: string;
  bill_number: string;
  title: string | null;
  summary: string | null;
  summary_ai: string | null;
  advocacy_callout: string | null;
  status: string | null;
  kratom_relevance: string | null;
  relevance_confidence: number | null;
  last_action: string | null;
  last_action_at: string | null;
  current_committee_name: string | null;
  active: boolean | null;
  session_sine_die: boolean | null;
  source_url: string | null;
  official_url: string | null;
  session_id: string | null;
  /** "2025-2026 session": session_id in words, set by loadBillPublic. */
  session_text: string | null;
  scope: string | null;
  locality: string | null;
  enriched_at: string | null;
  last_synced_at: string | null;
  journey_narrative: string | null;
  amendments_count: number | null;
  journey_analyzed_at: string | null;
  substance_targeting: SubstanceTargeting | null;
  substance_targeting_analyzed_at: string | null;
  summary_long: string | null;
  bill_text_versions: Array<{ label: string; date: string | null; text: string; source_url: string }> | null;
  text_synced_at: string | null;
  local_meta: LocalMeta | null;
  local_meta_extracted_at: string | null;
  opposition_summary_md: string | null;
  repeal_plan_md: string | null;
  forum_thread_id: string | null;
};

export type Stance = "bans" | "restricts" | "schedules" | "preserves" | "neutral" | "unaddressed";
export type SubstanceEntry = {
  stance: Stance;
  scope: string | null;
  schedule: string | null;
  confidence: number;
  notes: string;
};
export type SubstanceTargeting = {
  natural_leaf: SubstanceEntry;
  mitragynine: SubstanceEntry;
  seven_oh: SubstanceEntry;
  pseudoindoxyl: SubstanceEntry;
  synthetic: SubstanceEntry;
};

// Bill stakeholders — people of interest beyond gov officials. Neutral tracker
// (mig 0243): each figure's documented position on the natural leaf and on 7-OH,
// with evidence. Public records (RLS "Public read bill stakeholders" = using(true)).
// Module-scoped so both the snapshot fetch and the render use one shape.
export type StakeholderRow = {
  id: string;
  name: string;
  title: string | null;
  organization: string | null;
  role_type: string;
  reasoning: string;
  leaf_stance: string | null;
  seven_oh_stance: string | null;
  leaf_evidence_url: string | null;
  seven_oh_evidence_url: string | null;
  stance_summary: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  twitter_handle: string | null;
  linkedin_url: string | null;
};
