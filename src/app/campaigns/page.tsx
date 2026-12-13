import { unstable_cache } from "next/cache";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { CampaignBrowser } from "./CampaignBrowser";
import { RecentWinsStrip } from "@/components/RecentWinsStrip";
import { campaignHiddenReason } from "../../../scripts/lib/dated-expiry.mjs";

export const metadata = { alternates: { canonical: "/campaigns" }, title: "Campaigns" };
/**
 * Static + ISR, 15 minutes.
 *
 * WHY (2026-09-08 egress emergency). This was force-dynamic and opened a
 * cookie-bound Supabase client on every request for three per-user values —
 * home state, signed-in, and whether email is connected. The campaign DATA was
 * already behind unstable_cache; the cookie read was what kept the ROUTE
 * dynamic, so every crawler hit still cost a render.
 *
 * All three now come from the /api/me chrome read that real browsers already
 * make and crawlers never do.
 *
 * The second reason matters more than egress: a STATIC page keeps serving even
 * if Supabase stops answering. On the free plan, exceeding the egress cap
 * RESTRICTS the project rather than billing for it — every dynamic route 500s,
 * while a prerendered one is just a file on the CDN. Making the public pages
 * static is outage insurance, not only a saving.
 */
export const revalidate = 900;

type EnrichedCampaign = {
  id: string;
  slug: string;
  title: string;
  blurb: string | null;
  state: string | null;
  target_locality: string | null;
  active: boolean;
  auto_generated: boolean;
  mobilization_type: string | null;
  created_at: string;
  scope: "state" | "federal" | "municipal" | "county" | "unknown";
  stance: "anti" | "pro" | "neutral" | "unknown";
  bill_status: string | null;
  severity: string | null;
  is_standing: boolean;
};

// Public campaign list + derived chip metadata (bill scope/stance/status,
// alert severity) + per-campaign action counts. Identical for every visitor,
// so it's cached across requests instead of 4 table reads per view — the
// biggest egress saver on this page. Service-role client because the data is
// public and unstable_cache can't use the cookie-bound request client.
const getCampaignData = unstable_cache(
  async (): Promise<{ campaigns: EnrichedCampaign[]; counts: Record<string, number>; members: Record<string, number> }> => {
    const supabase = createServiceRoleClient();

    const { data: campaigns } = await supabase
      .from("campaigns")
      .select("id, slug, title, blurb, state, target_locality, bill_id, mobilization_type, auto_generated, created_at, ends_at, active, is_standing")
      .eq("active", true)
      .order("created_at", { ascending: false });

    const ids = (campaigns ?? []).map((c) => c.id);
    const billIds = Array.from(new Set(
      (campaigns ?? []).map((c) => c.bill_id).filter(Boolean) as string[],
    ));

    const [{ data: sendRows }, { data: billRows }, { data: alertRows }] = await Promise.all([
      // Per-campaign letters + distinct members (social proof), counted in the
      // database (0348): a row read stopped at 1000 of 1,627 sends, and a row
      // is a letter, not a member.
      ids.length > 0
        ? supabase.rpc("campaign_send_counts", { ids })
        : Promise.resolve({ data: [] as { campaign_id: string; members: number; letters: number }[] }),
      // Pull linked-bill metadata for scope (state/federal/municipal/county)
      // and stance (anti/pro/neutral). Used to drive filter chips so the
      // user can tell at a glance what kind of action each campaign is.
      billIds.length > 0
        ? supabase.from("bills").select("id, scope, title, kratom_relevance, status").in("id", billIds)
        : Promise.resolve({ data: [] as { id: string; scope: string | null; title: string | null; kratom_relevance: string | null; status: string | null }[] }),
      // Pull linked-alert severity so urgent campaigns can rise to the top.
      ids.length > 0
        ? supabase.from("policy_alerts").select("campaign_id, severity, occurs_at").in("campaign_id", ids).eq("moderation_status", "approved")
        : Promise.resolve({ data: [] as { campaign_id: string; severity: string; occurs_at: string | null }[] }),
    ]);

    const counts: Record<string, number> = {};
    const members: Record<string, number> = {};
    for (const r of (sendRows ?? []) as { campaign_id: string; members: number; letters: number }[]) {
      counts[r.campaign_id] = r.letters;
      members[r.campaign_id] = r.members;
    }

    const billMeta: Record<string, { scope: string | null; title: string | null; kratom_relevance: string | null; status: string | null }> = {};
    for (const b of billRows ?? []) {
      billMeta[(b as { id: string }).id] = {
        scope: (b as { scope: string | null }).scope,
        title: (b as { title: string | null }).title,
        kratom_relevance: (b as { kratom_relevance: string | null }).kratom_relevance,
        status: (b as { status: string | null }).status,
      };
    }

    const campaignToSeverity: Record<string, string> = {};
    const eventDates: Record<string, string[]> = {};
    for (const r of alertRows ?? []) {
      const cid = (r as { campaign_id: string }).campaign_id;
      const sev = (r as { severity: string }).severity;
      const at = (r as { occurs_at: string | null }).occurs_at;
      if (at) (eventDates[cid] ??= []).push(at);
      // Keep the highest severity per campaign
      const existing = campaignToSeverity[cid];
      if (!existing || sevRank(sev) > sevRank(existing)) {
        campaignToSeverity[cid] = sev;
      }
    }

    // A campaign whose dated event is over, or whose end date has passed,
    // leaves the list and the urgency sort (PJ round 5: a May 12 vote still
    // listed as Critical in December). The janitor retires the same rows
    // daily; filtering here too means the list is right the moment the date
    // passes. Rule: scripts/lib/dated-expiry.mjs.
    const now = Date.now();
    const listed = (campaigns ?? []).filter((c) => !campaignHiddenReason({
      campaign: c,
      bill: c.bill_id ? billMeta[c.bill_id] ?? null : null,
      eventDates: eventDates[c.id] ?? [],
      now,
    }));

    // Decorate the campaigns with derived fields the browser uses for chips
    const enriched: EnrichedCampaign[] = listed.map((c) => {
      const bm = c.bill_id ? billMeta[c.bill_id] : null;
      const scope: "state" | "federal" | "municipal" | "county" | "unknown" =
        bm?.scope === "municipal" ? "municipal" :
        bm?.scope === "county" ? "county" :
        bm?.scope === "federal" || c.state === null ? "federal" :
        bm?.scope === "state" || c.state ? "state" :
        "unknown";
      const stance: "anti" | "pro" | "neutral" | "unknown" =
        bm?.kratom_relevance === "anti" ? "anti" :
        bm?.kratom_relevance === "pro" ? "pro" :
        bm?.kratom_relevance === "neutral" ? "neutral" :
        "unknown";
      return {
        id: c.id,
        slug: c.slug,
        title: c.title,
        blurb: c.blurb,
        state: c.state,
        target_locality: c.target_locality ?? null,
        active: c.active,
        auto_generated: !!c.auto_generated,
        mobilization_type: c.mobilization_type ?? null,
        created_at: c.created_at,
        scope,
        stance,
        bill_status: bm?.status ?? null,
        severity: campaignToSeverity[c.id] ?? null,
        is_standing: !!(c as { is_standing?: boolean }).is_standing,
      };
    });

    return { campaigns: enriched, counts, members };
  },
  // v2: the cached value gained `members` (0348); an old entry must not be read as the new shape.
  ["campaigns-index-v2"],
  { revalidate: 600, tags: ["campaigns-index"] },
);

export default async function CampaignsPage() {
  const { campaigns: enriched, counts, members } = await getCampaignData();
  return (
    <>
      {/* Recent wins (PJ round 6), above the campaign list. */}
      <div className="mx-auto max-w-6xl px-4 pt-6 sm:px-6 lg:px-8">
        <RecentWinsStrip />
      </div>
      <CampaignBrowser campaigns={enriched} actionCounts={counts} memberCounts={members} />
    </>
  );
}

function sevRank(s: string): number {
  if (s === "critical") return 4;
  if (s === "alert") return 3;
  if (s === "watch") return 2;
  if (s === "routine") return 1;
  return 0;
}
