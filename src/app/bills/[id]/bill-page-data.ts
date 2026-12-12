import { fetchOpenStatesBillDetail } from "@/lib/openstates-bill";
import { billDisplayStatus, billSessionEnded, effectiveBillStatus } from "@/lib/bill-status";
import { briefingDeniesKratom, calloutContradictsBriefing } from "@/lib/bill-guards";
import type { BillSnapshot } from "./bill-data";
import { RELEVANCE_STYLE } from "./bill-styles";

// Everything the page derives from the cached snapshot (plus the live OpenStates
// lookup), computed once and handed to the section components.
export async function buildBillPageCtx(snap: BillSnapshot) {
  const {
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
    officialGroups: officialGroupsPublic,
  } = snap;

  // Per-viewer reads now live in /api/bills/[id]/viewer, fetched client-side
  // (see BillViewerSections). Keeping them here is what forced this page to
  // re-render against Supabase on every crawler hit.
  const billStance: "oppose" | "support" | "neutral" =
    bill.kratom_relevance === "anti" ? "oppose" : bill.kratom_relevance === "pro" ? "support" : "neutral";

  // Live fetch from OpenStates — cached 1 hour in its own lib (external API,
  // not Supabase egress). Skip for non-state scopes (no county/municipal cover).
  const isLocal = bill.scope === "county" || bill.scope === "municipal";
  const detail = isLocal
    ? null
    : await fetchOpenStatesBillDetail(bill.state, bill.bill_number);

  // Staleness assessment — live now() so the "closed session" warning is
  // accurate regardless of the snapshot's revalidate window.
  const lastActionMs = bill.last_action_at ? new Date(bill.last_action_at).getTime() : null;
  const daysSinceAction = lastActionMs
    ? Math.floor((Date.now() - lastActionMs) / 86400_000)
    : null;
  const isStale = daysSinceAction != null && daysSinceAction > 365;

  const relevance = RELEVANCE_STYLE[bill.kratom_relevance ?? "neutral"] ?? RELEVANCE_STYLE.neutral;
  const sessionEnded = billSessionEnded(bill);
  const status = billDisplayStatus(bill);

  // schema.org Legislation — when AI agents answer 'what's NY S 1234?',
  // this gives them a structured record (jurisdiction, status, last
  // action, dates) to cite rather than paraphrasing the page text.
  const SITE = process.env.NEXT_PUBLIC_APP_URL || "https://www.ikratom.org";
  const stanceLabel = bill.kratom_relevance === "anti"
    ? "Restrictive"
    : bill.kratom_relevance === "pro"
    ? "Supportive"
    : "Neutral";
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Legislation",
    "@id": `${SITE}/bills/${bill.id}`,
    name: `${bill.state} ${bill.bill_number}`,
    legislationIdentifier: `${bill.state} ${bill.bill_number}`,
    legislationJurisdiction: {
      "@type": "AdministrativeArea",
      name: bill.state,
      addressCountry: "US",
    },
    ...(bill.title ? { headline: bill.title } : {}),
    ...(bill.title ? { description: bill.title.slice(0, 500) } : {}),
    ...(bill.last_action_at ? { datePublished: bill.last_action_at } : {}),
    ...(bill.last_action_at ? { dateModified: bill.last_action_at } : {}),
    ...(bill.status ? { legislationType: effectiveBillStatus(bill) } : {}),
    isAccessibleForFree: true,
    keywords: ["kratom", "policy", bill.state, bill.kratom_relevance, stanceLabel.toLowerCase()].filter(Boolean).join(", "),
    publisher: { "@type": "Organization", name: "iKratom", url: SITE },
    url: `${SITE}/bills/${bill.id}`,
    mainEntityOfPage: { "@type": "WebPage", "@id": `${SITE}/bills/${bill.id}` },
  };

  // Never show a "For advocates" call to action that the bill's own
  // text-based briefing contradicts (MN HF 4223, Paul 10-28; NY S 8925A, PJ 11-14).
  const showCallout = !!bill.advocacy_callout
    && !briefingDeniesKratom(bill.summary_long)
    && !calloutContradictsBriefing(bill.advocacy_callout, bill.summary_long);

  return {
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
    billStance,
    isLocal,
    detail,
    daysSinceAction,
    isStale,
    relevance,
    sessionEnded,
    status,
    showCallout,
    jsonLd,
    officialGroupsPublic,
  };
}

export type BillPageCtx = Awaited<ReturnType<typeof buildBillPageCtx>>;
