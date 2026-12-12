// Pure reshaping of the raw rows loadBillPublic reads (bill-data.ts). Split out
// so the loader stays under the size limit; the logic is unchanged.

export type AggregatedIndustry = {
  industry: string;
  label: string;
  advocate_flag: boolean;
  amount: number;
  legislator_count: number;
};

/** Donor industries summed across this bill's sponsors (federal only in practice). */
export function aggregateSponsorIndustries(
  donorData: unknown,
  sponsorLegIds: string[],
): { sponsorIndustryAgg: AggregatedIndustry[]; sponsorsWithDonorData: number } {
  let sponsorIndustryAgg: AggregatedIndustry[] = [];
  let sponsorsWithDonorData = 0;
  {
    const donorRows = donorData;
    if (sponsorLegIds.length > 0) {
      type IndustryRow = {
        industry: string;
        label?: string;
        advocate_flag?: boolean;
        amount: number;
      };
      const byIndustry = new Map<string, AggregatedIndustry>();
      for (const row of (donorRows ?? []) as Array<{
        legislator_id: string;
        top_industries: IndustryRow[] | null;
      }>) {
        if (!Array.isArray(row.top_industries) || row.top_industries.length === 0) {
          continue;
        }
        sponsorsWithDonorData++;
        const seenThisSponsor = new Set<string>();
        for (const ind of row.top_industries) {
          if (!ind.industry || typeof ind.amount !== "number") continue;
          const cur = byIndustry.get(ind.industry) ?? {
            industry: ind.industry,
            label: ind.label ?? ind.industry,
            advocate_flag: !!ind.advocate_flag,
            amount: 0,
            legislator_count: 0,
          };
          cur.amount += ind.amount;
          if (!seenThisSponsor.has(ind.industry)) {
            cur.legislator_count += 1;
            seenThisSponsor.add(ind.industry);
          }
          byIndustry.set(ind.industry, cur);
        }
      }
      sponsorIndustryAgg = [...byIndustry.values()]
        .sort((a, b) => b.amount - a.amount)
        .slice(0, 12);
    }
  }
  return { sponsorIndustryAgg, sponsorsWithDonorData };
}

// Cluster memberships: coordinated-operation patterns this bill matches.
export type ClusterMembership = {
  cluster_id: string;
  confidence: number;
  match_reason: string | null;
  slug: string;
  name: string;
  posture: string;
  bill_count: number;
  state_count: number;
};

export function buildClusterMemberships(membershipsData: unknown): ClusterMembership[] {
  const billClusterMemberships: ClusterMembership[] = [];
  {
    type M = {
      cluster_id: string; confidence: number; match_reason: string | null;
      bill_clusters: { slug: string; name: string; posture: string; bill_count: number; state_count: number }
                   | Array<{ slug: string; name: string; posture: string; bill_count: number; state_count: number }>
                   | null;
    };
    for (const m of (membershipsData ?? []) as M[]) {
      const c = Array.isArray(m.bill_clusters) ? m.bill_clusters[0] : m.bill_clusters;
      if (!c) continue;
      billClusterMemberships.push({
        cluster_id: m.cluster_id,
        confidence: m.confidence,
        match_reason: m.match_reason,
        slug: c.slug,
        name: c.name,
        posture: c.posture,
        bill_count: c.bill_count,
        state_count: c.state_count,
      });
    }
    billClusterMemberships.sort((a, b) => b.confidence - a.confidence);
  }
  return billClusterMemberships;
}

export type ResearchAlignment = {
  paper_id: string;
  relevance_score: number;
  match_reason: string;
  alignment: "aligned" | "contradictory" | "context";
  title: string;
  journal: string | null;
  publication_year: number | null;
  pubmed_id: string | null;
  doi: string | null;
  ai_evidence_strength: string | null;
  ai_key_findings_md: string | null;
};

export function buildResearchAlignments(alignmentData: unknown): ResearchAlignment[] {
  const researchAlignments: ResearchAlignment[] = [];
  {
    type Row = {
      paper_id: string; relevance_score: number; match_reason: string;
      alignment: "aligned" | "contradictory" | "context";
      research_papers: { title: string; journal: string | null; publication_year: number | null; pubmed_id: string | null; doi: string | null; ai_evidence_strength: string | null; ai_key_findings_md: string | null }
                     | Array<{ title: string; journal: string | null; publication_year: number | null; pubmed_id: string | null; doi: string | null; ai_evidence_strength: string | null; ai_key_findings_md: string | null }>
                     | null;
    };
    for (const r of (alignmentData ?? []) as Row[]) {
      const p = Array.isArray(r.research_papers) ? r.research_papers[0] : r.research_papers;
      if (!p) continue;
      researchAlignments.push({
        paper_id: r.paper_id,
        relevance_score: r.relevance_score,
        match_reason: r.match_reason,
        alignment: r.alignment,
        title: p.title,
        journal: p.journal,
        publication_year: p.publication_year,
        pubmed_id: p.pubmed_id,
        doi: p.doi,
        ai_evidence_strength: p.ai_evidence_strength,
        ai_key_findings_md: p.ai_key_findings_md,
      });
    }
  }
  return researchAlignments;
}

export type ForumThreadSummary = {
  id: string;
  state: string | null;
  title: string;
  post_count: number;
  last_activity_at: string | null;
};

export type CampaignRow = {
  id: string;
  slug: string;
  title: string;
  active: boolean;
  auto_generated: boolean;
  created_at: string;
};

export type BillAlertRow = {
  id: string; title: string; severity: string; kind: string;
  source_url: string | null; occurs_at: string | null; created_at: string;
};

type SponsorLeg = { full_name: string | null; portrait_url: string | null; role: string | null; party: string | null };
export type SponsorRow = {
  legislator_id: string | null;
  name: string;
  classification: string;
  party: string | null;
  district: string | null;
  legislator: SponsorLeg | null;
};

/** bill_sponsors rows with the joined legislator flattened to one object. */
export function shapeSponsors(sponsorsRaw: Array<object> | null): SponsorRow[] {
  return (sponsorsRaw ?? []).map((s) => {
    const r = s as typeof s & { legislators: SponsorLeg | SponsorLeg[] | null };
    return { ...r, legislator: Array.isArray(r.legislators) ? r.legislators[0] ?? null : r.legislators };
  }) as unknown as SponsorRow[];
}

export type SimilarBillRow = {
  id: string; state: string; bill_number: string; title: string | null;
  status: string | null; session_sine_die: boolean | null;
  last_action_at: string | null; scope: string | null;
};
