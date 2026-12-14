import { notFound, redirect } from "next/navigation";
import { readLegislatorRouteId, stateListHref } from "@/lib/legislator-route-id";
import { unstable_cache } from "next/cache";
import { cache } from "react";
import { publicSnapshot } from "@/lib/public-snapshots";
import { BriefingHeader } from "./sections/BriefingHeader";
import { PressureAndMoney } from "./sections/PressureAndMoney";
import { StanceAndLeverage } from "./sections/StanceAndLeverage";
import { PosturePlan } from "./sections/PosturePlan";
import { DecidingAndClusters } from "./sections/DecidingAndClusters";
import { SponsorshipAndVotes } from "./sections/SponsorshipAndVotes";
import { NewsAndCommittees } from "./sections/NewsAndCommittees";
import { ActorsAndDonors } from "./sections/ActorsAndDonors";
import { TradesAndGaps } from "./sections/TradesAndGaps";
import { buildBriefingCtx } from "./briefing-ctx";
import { loadBriefingPublic } from "./briefing-data";

export const dynamic = "force-dynamic";

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }) {
  const { id: raw } = await params;
  const route = readLegislatorRouteId(raw);
  if (route.kind !== "id") return { title: "Intel briefing — legislator not found", robots: { index: false, follow: false } };
  const id = route.id;
  // Same cached snapshot as the page: no extra query per hit.
  const leg = (await getBriefingPublic(id))?.leg ?? null;
  if (!leg) return { title: "Intel briefing — legislator not found" };
  return {
    title: `${(leg as { full_name: string }).full_name} — kratom intel briefing`,
    description: `Kratom-policy intel briefing for ${(leg as { full_name: string }).full_name}: stance, committee leverage, sponsorship history, donor signals, and a constituent action plan.`,
    robots: { index: false }, // briefings are advocate-facing, not SEO
  };
}

/**
 * Layered like the profile page: unstable_cache (this deploy) over an R2 copy
 * (12 h, survives deploys and instances) over Supabase. Bump "v1" if
 * loadBriefingPublic's shape changes.
 */
const getBriefingPublic = cache(unstable_cache(
  (id: string) => publicSnapshot("briefing-public", "v1", id, 12 * 3600, () => loadBriefingPublic(id)),
  ["legislator-briefing-public"],
  // 6 hours: sponsorships, votes, committees and news mentions sync daily, and
  // the CDN cannot cache this page (it reads cookies). The legislator-detail
  // tag refreshes it on demand through /api/revalidate.
  { revalidate: 21600, tags: ["legislator-detail"] },
));
// React cache(): generateMetadata and the page share one snapshot per request
// instead of each running a cold miss (see ../page.tsx).

/**
 * /legislators/[id]/briefing
 *
 * Phase 1 intel briefing per legislator. Combines everything we know
 * about a person's kratom posture into one page, plus a rule-based
 * action plan for advocates contacting them.
 *
 * Sections:
 *   1. Header — name, role, district, party, at-a-glance stance chip
 *   2. Posture summary — stance rationale + evidence URL (if drafted)
 *   3. Leverage flags — chip-style signals (committee chair, anti-sponsor,
 *      donor conflicts, "this is YOUR rep" etc.)
 *   4. Action plan — primary channel, talking points, watch-outs
 *      (all rule-based — see src/lib/legislator-action-plan.ts)
 *   5. Currently deciding — bills in their committees right now
 *   6. Sponsorship history — bills they've authored or cosponsored
 *   6b. Voting record — Phase 3 D1; roll-call history on kratom bills
 *   6c. News mentions — Phase 3 D4; per-legislator hits in news_items
 *   7. Committee positions — full assignment list, kratom-relevant flagged
 *   8. Donor profile — federal only (matched_status='matched')
 *   9. Intel gaps — honest "we don't have X yet" with admin-request links
 *
 * Public — anyone can read. Signed-in users with this person as their
 * rep get a "📍 Your representative" flag and one-click action buttons.
 */

export default async function BriefingPage({ params }: { params: Params }) {
  const { id: raw } = await params;
  const route = readLegislatorRouteId(raw);
  if (route.kind === "state") redirect(stateListHref(route.state));
  if (route.kind === "none") notFound();
  const id = route.id;
  // Everything the same for every viewer comes from the per-id cache above.
  const pub = await getBriefingPublic(id);
  if (!pub) notFound();
  const ctx = await buildBriefingCtx({ id, pub });

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
      <BriefingHeader ctx={ctx} />
      <PressureAndMoney ctx={ctx} />
      <StanceAndLeverage ctx={ctx} />
      <PosturePlan ctx={ctx} />
      <DecidingAndClusters ctx={ctx} />
      <SponsorshipAndVotes ctx={ctx} />
      <NewsAndCommittees ctx={ctx} />
      <ActorsAndDonors ctx={ctx} />
      <TradesAndGaps ctx={ctx} />
    </div>
  );
}
