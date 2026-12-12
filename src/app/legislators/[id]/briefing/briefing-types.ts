

// Sponsorships — flatten + classify
export type SponsorshipLite = {
  bill_id: string;
  classification: string; // 'primary' | 'cosponsor' | other
  bill_number: string;
  title: string | null;
  kratom_relevance: string | null;
  status: string | null;
  last_action_at: string | null;
  current_committee_name: string | null;
};

// Committees
export type Cmt = { committee_name: string; role: string; is_kratom_relevant: boolean | null };

// ── Coordinated operations involvement. For every bill this
// legislator primary-sponsors, look up cluster membership. The
// result is the set of distinct coordinated operations they're
// running bills for. Multi-cluster involvement is the most damning
// network-coordination signal — visible on /intel/operations/network
// but it should also surface here on each individual's briefing.
export type ClusterInvolvement = { slug: string; name: string; posture: string; bills: number };

// ── Voting record (Phase 3 D1). Flatten the joined response into
// a clean shape. votingRaw.data may be null on pre-migration deploys
// (table doesn't exist yet) — wrap defensively.
export type VotingRecord = {
  bill_id: string;
  bill_number: string;
  bill_title: string | null;
  bill_state: string;
  kratom_relevance: string | null;
  vote_text: string;
  vote_value: number;
  vote_date: string | null;
  chamber: string | null;
  motion: string | null;
  passed: boolean | null;
  yea_count: number | null;
  nay_count: number | null;
};

export type BillVoteJoinedBill = {
  id: string;
  bill_number: string;
  kratom_relevance: string | null;
  title: string | null;
  state: string;
};

export type BillVoteJoined = {
  vote_date: string | null;
  chamber: string | null;
  motion: string | null;
  passed: boolean | null;
  yea_count: number | null;
  nay_count: number | null;
  bills: BillVoteJoinedBill | BillVoteJoinedBill[] | null;
};

export type VoteMemberJoined = {
  vote_text: string;
  vote_value: number;
  bill_votes: BillVoteJoined | BillVoteJoined[] | null;
};

// ── News mentions (Phase 3 D4 Phase 1). Dedupe by news_item_id —
// a legislator named in both title AND summary yields two rows in
// the table but we want one card per article. Keep the row with
// the richest context (title > summary > body in priority).
export type NewsMentionItem = {
  news_id: string;
  news_title: string;
  source_name: string | null;
  url: string | null;
  published_at: string | null;
  matched_field: string;
  mention_context: string | null;
  match_confidence: string;
};

export type NewsItemJoined = {
  id: string;
  title: string;
  source_name: string | null;
  url: string | null;
  published_at: string | null;
  state: string;
};

export type NewsMentionJoined = {
  matched_field: string;
  mention_context: string | null;
  match_confidence: string;
  news_items: NewsItemJoined | NewsItemJoined[] | null;
};

// News on bills this legislator sponsors. Implicit mention path:
// even if a legislator isn't named in an article, news linked to a
// bill they sponsor is still high-signal intel about their public
// posture. Uses the post-#326/#332/#333 news_items.bill_id linkage.
export type SponsoredBillNews = {
  news_id: string;
  news_title: string;
  source_name: string | null;
  url: string | null;
  published_at: string | null;
  bill_id: string;
  bill_number: string;
  classification: string;
};

// ── Donor signals (federal only)
export type DonorJsonKratomRelevant = { pharma?: number; alcohol?: number; tobacco?: number; retail?: number; hospital_health?: number; total?: number };

export type IndustryRow = {
  industry: string;
  label?: string;
  advocate_flag?: boolean;
  amount: number;
  count?: number;
  sample_employers?: string[];
};

// ── STOCK Act personal trades (federal only). Defensive in case the
// table doesn't exist yet (pre-0138 deploy) — null data is fine, we
// render nothing.
export type PersonalTrade = {
  id: string;
  transaction_date: string | null;
  filing_date: string | null;
  transaction_type: string | null;
  ticker: string | null;
  asset_description: string;
  asset_type: string | null;
  amount_range: string | null;
  amount_lower: number | null;
  amount_upper: number | null;
  owner: string | null;
  is_kratom_adjacent: boolean | null;
  kratom_relevance_note: string | null;
  ptr_link: string | null;
  chamber: string | null;
};
