import type { SponsoredBillNews, DonorJsonKratomRelevant, IndustryRow, PersonalTrade } from "./briefing-types";
import type { BriefingStage2 } from "./briefing-ctx-2";
export function briefingCtx3(prev: BriefingStage2) {
  const { pub, leg, donorRow, personalTradesRaw, sponsorships, newsMentionsByArticle } = prev;
  let sponsoredBillNews: SponsoredBillNews[] = [];
  try {
    const sponsoredIds = [...new Set(sponsorships.map((s) => s.bill_id))];
    if (sponsoredIds.length > 0) {
      const sbnRaw = pub.sponsoredNews;
      const classByBill = new Map(sponsorships.map((s) => [s.bill_id, s.classification]));
      // De-dupe by news_id (an article might link to multiple sponsored bills).
      const seen = new Set<string>();
      for (const row of (sbnRaw ?? []) as Array<{
        id: string;
        title: string;
        source_name: string | null;
        url: string | null;
        published_at: string | null;
        bill_id: string;
        bills: { bill_number: string } | Array<{ bill_number: string }> | null;
      }>) {
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        const b = Array.isArray(row.bills) ? row.bills[0] : row.bills;
        if (!b) continue;
        // Skip if the legislator was already explicitly named in this
        // article — explicit takes precedence so we don't double-show.
        if (newsMentionsByArticle.has(row.id)) continue;
        sponsoredBillNews.push({
          news_id: row.id,
          news_title: row.title,
          source_name: row.source_name,
          url: row.url,
          published_at: row.published_at,
          bill_id: row.bill_id,
          bill_number: b.bill_number,
          classification: classByBill.get(row.bill_id) ?? "cosponsor",
        });
      }
    }
  } catch {
    // News bill_id column missing (pre-0149) or other transient — silent empty.
    sponsoredBillNews = [];
  }
  const donor = donorRow?.data as null | {
    cycle: number | null;
    total_receipts: number | null;
    top_industries: IndustryRow[] | null;
    top_employers: Array<{ employer: string; amount: number }> | null;
    kratom_relevant: DonorJsonKratomRelevant | null;
    resolved_status: string | null;
    synced_at: string | null;
  };
  const donorMatched = donor?.resolved_status === "matched";
  // Industry-derived donor totals. classify-donor-industries.mjs writes
  // top_industries as a ranked array of {industry, amount, ...}. Pull
  // the three new advocate-relevant categories (addiction treatment,
  // cannabis, gaming) here so they can flow into the leverage signal.
  function industryAmount(id: string): number | null {
    if (!donorMatched) return null;
    const row = (donor?.top_industries ?? []).find((i) => i.industry === id);
    return row ? row.amount : 0;
  }
  const addiction_usd = industryAmount("addiction_treatment");
  const cannabis_usd = industryAmount("cannabis");
  const gaming_usd = industryAmount("gaming_casino");
  const pharma_usd = donorMatched ? (donor!.kratom_relevant?.pharma ?? null) : null;
  const alcohol_usd = donorMatched ? (donor!.kratom_relevant?.alcohol ?? null) : null;
  const tobacco_usd = donorMatched ? (donor!.kratom_relevant?.tobacco ?? null) : null;
  let kratomAdjacentTrades: PersonalTrade[] = [];
  let otherTrades: PersonalTrade[] = [];
  let personalTradesTotalCount = 0;
  try {
    if (Array.isArray(personalTradesRaw)) {
      const [adjRes, otherRes, countRes] = personalTradesRaw as [
        { data: PersonalTrade[] | null },
        { data: PersonalTrade[] | null },
        { count: number | null },
      ];
      kratomAdjacentTrades = (adjRes?.data ?? []) as PersonalTrade[];
      otherTrades = (otherRes?.data ?? []) as PersonalTrade[];
      personalTradesTotalCount = countRes?.count ?? 0;
    }
  } catch {
    // Pre-migration deploy — silently empty.
  }
  const kratomAdjacentTradeCount =
    leg.role === "us_senate" || leg.role === "us_house" ? kratomAdjacentTrades.length : null;
  return { ...prev, sponsoredBillNews, donor, donorMatched, addiction_usd, cannabis_usd, gaming_usd, pharma_usd, alcohol_usd, tobacco_usd, kratomAdjacentTrades, otherTrades, personalTradesTotalCount, kratomAdjacentTradeCount };
}
export type BriefingStage3 = Awaited<ReturnType<typeof briefingCtx3>>;