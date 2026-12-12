import type { ClusterInvolvement, VotingRecord, VoteMemberJoined, NewsMentionItem, NewsMentionJoined } from "./briefing-types";
import type { BriefingStage1 } from "./briefing-ctx-1";
export function briefingCtx2(prev: BriefingStage1) {
  const { pub, votingRaw, newsMentionsRaw, primary } = prev;
  // Coordinated operations this legislator primary-sponsors bills for (see
  // briefing-types.ts); multi-cluster involvement is the strongest network signal.
  const clusterInvolvement: ClusterInvolvement[] = [];
  if (primary.length > 0) {
    try {
      const clusterMembers = pub.clusterMembers;
      type ClusterJoined = { slug: string; name: string; posture: string };
      const agg = new Map<string, ClusterInvolvement>();
      for (const m of (clusterMembers ?? []) as Array<{
        bill_id: string; bill_clusters: ClusterJoined | ClusterJoined[] | null;
      }>) {
        const c = Array.isArray(m.bill_clusters) ? m.bill_clusters[0] : m.bill_clusters;
        if (!c) continue;
        const cur = agg.get(c.slug) ?? { slug: c.slug, name: c.name, posture: c.posture, bills: 0 };
        cur.bills += 1;
        agg.set(c.slug, cur);
      }
      clusterInvolvement.push(...[...agg.values()].sort((a, b) => b.bills - a.bills));
    } catch { /* pre-migration */ }
  }
  const votingRecord: VotingRecord[] = [];
  try {
    for (const row of ((votingRaw?.data ?? []) as VoteMemberJoined[])) {
      const bv = Array.isArray(row.bill_votes) ? row.bill_votes[0] : row.bill_votes;
      if (!bv) continue;
      const b = Array.isArray(bv.bills) ? bv.bills[0] : bv.bills;
      if (!b) continue;
      votingRecord.push({
        bill_id: b.id,
        bill_number: b.bill_number,
        bill_title: b.title,
        bill_state: b.state,
        kratom_relevance: b.kratom_relevance,
        vote_text: row.vote_text,
        vote_value: row.vote_value,
        vote_date: bv.vote_date,
        chamber: bv.chamber,
        motion: bv.motion,
        passed: bv.passed,
        yea_count: bv.yea_count,
        nay_count: bv.nay_count,
      });
    }
  } catch {
    // Pre-migration deploy — silently empty.
  }
  const FIELD_PRIORITY: Record<string, number> = { title: 3, summary: 2, body: 1 };
  const newsMentionsByArticle = new Map<string, NewsMentionItem>();
  try {
    for (const row of ((newsMentionsRaw?.data ?? []) as NewsMentionJoined[])) {
      const n = Array.isArray(row.news_items) ? row.news_items[0] : row.news_items;
      if (!n) continue;
      const existing = newsMentionsByArticle.get(n.id);
      const newPriority = FIELD_PRIORITY[row.matched_field] ?? 0;
      const oldPriority = existing ? FIELD_PRIORITY[existing.matched_field] ?? 0 : -1;
      if (newPriority > oldPriority) {
        newsMentionsByArticle.set(n.id, {
          news_id: n.id,
          news_title: n.title,
          source_name: n.source_name,
          url: n.url,
          published_at: n.published_at,
          matched_field: row.matched_field,
          mention_context: row.mention_context,
          match_confidence: row.match_confidence,
        });
      }
    }
  } catch {
    // Pre-migration deploy — silently empty.
  }
  const newsMentions = [...newsMentionsByArticle.values()].sort((a, b) => {
    const ad = a.published_at ? new Date(a.published_at).getTime() : 0;
    const bd = b.published_at ? new Date(b.published_at).getTime() : 0;
    return bd - ad;
  });
  return { ...prev, clusterInvolvement, votingRecord, newsMentionsByArticle, newsMentions };
}
export type BriefingStage2 = Awaited<ReturnType<typeof briefingCtx2>>;