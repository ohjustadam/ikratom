import { notFound } from "next/navigation";
import { jsonLdSafe } from "@/lib/jsonld";
import { STATE_NAMES } from "@/lib/state-names";
import { StateHeader } from "./sections/StateHeader";
import { TakebackAndNudges } from "./sections/TakebackAndNudges";
import { BriefingSection } from "./sections/BriefingSection";
import { BillsAndFights } from "./sections/BillsAndFights";
import { CampaignsAndOfficials } from "./sections/CampaignsAndOfficials";
import { MeetingsAndVotes } from "./sections/MeetingsAndVotes";
import { OperatorsAlertsNews } from "./sections/OperatorsAlertsNews";
import { buildStateCtx } from "./state-ctx";
import { SITE } from "./state-hub-types";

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
  const ctx = await buildStateCtx({ code, codeUpper, stateName });

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdSafe(ctx.jsonLd) }}
      />
      <StateHeader ctx={ctx} />
      <TakebackAndNudges ctx={ctx} />
      <BriefingSection ctx={ctx} />
      <BillsAndFights ctx={ctx} />
      <CampaignsAndOfficials ctx={ctx} />
      <MeetingsAndVotes ctx={ctx} />
      <OperatorsAlertsNews ctx={ctx} />
    </div>
  );
}
