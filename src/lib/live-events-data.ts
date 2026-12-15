import { unstable_cache } from "next/cache";
import { createAnonClient } from "@/lib/supabase/anon";
import { sortCommittee, type CommitteeOfficial } from "@/lib/live-events";

/**
 * Cookieless, cached reads for /live and the site-wide live bar. Public rows
 * only (RLS: active = true), so the anon client is enough and no read here ever
 * touches a session cookie: the bar renders in the root layout, and a cookie
 * read there would make every page dynamic (memory: root-layout-forces-dynamic).
 */

export type LiveEvent = {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  body_md: string | null;
  jurisdiction: string;
  host_body: string | null;
  location: string | null;
  starts_at: string;
  ends_at: string | null;
  embed_url: string | null;
  watch_url: string | null;
  committee_name: string | null;
  official_role: string | null;
  campaign_slug: string | null;
  call_script: string | null;
  feature_until: string | null;
};

export type LiveBarEvent = Pick<LiveEvent, "slug" | "title" | "summary" | "host_body" | "starts_at" | "ends_at" | "feature_until">;

const EVENT_COLS =
  "id, slug, title, summary, body_md, jurisdiction, host_body, location, starts_at, ends_at, embed_url, watch_url, committee_name, official_role, campaign_slug, call_script, feature_until";

/**
 * Events the bar may show: starting within a week, or started in the last 30
 * days (the client decides, by its own clock, whether each one shows now).
 * 15-minute window, the same as the emergency banner beside it, so the root
 * layout's revalidate does not get shorter.
 */
export const getLiveBarEvents = unstable_cache(
  async (): Promise<LiveBarEvent[]> => {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) return [];
    try {
      const now = Date.now();
      const { data } = await createAnonClient()
        .from("live_events")
        .select("slug, title, summary, host_body, starts_at, ends_at, feature_until")
        .gte("starts_at", new Date(now - 30 * 86_400_000).toISOString())
        .lte("starts_at", new Date(now + 7 * 86_400_000).toISOString())
        .order("starts_at", { ascending: true })
        .limit(10);
      return (data ?? []) as LiveBarEvent[];
    } catch {
      return [];
    }
  },
  ["live-bar-events"],
  { revalidate: 900, tags: ["live-events"] },
);

export const getLiveEvent = unstable_cache(
  async (slug: string): Promise<LiveEvent | null> => {
    const { data, error } = await createAnonClient().from("live_events").select(EVENT_COLS).eq("slug", slug).maybeSingle();
    // Throw rather than return null: a failed read must not be cached as a 404.
    if (error) throw new Error(`live event read failed: ${error.message}`);
    return (data as LiveEvent | null) ?? null;
  },
  ["live-event"],
  { revalidate: 300, tags: ["live-events"] },
);

export const getLiveEventList = unstable_cache(
  async (): Promise<LiveEvent[]> => {
    const { data, error } = await createAnonClient()
      .from("live_events")
      .select(EVENT_COLS)
      .order("starts_at", { ascending: false })
      .limit(40);
    if (error) throw new Error(`live event list failed: ${error.message}`);
    return (data ?? []) as LiveEvent[];
  },
  ["live-event-list"],
  { revalidate: 300, tags: ["live-events"] },
);

/**
 * The officials who sit on the event's committee, with the contact fields the
 * call list needs. Exact committee name match (rows are written by the same
 * job that writes the event), narrowed to one chamber when the event names it.
 */
export const getCommitteeOfficials = unstable_cache(
  async (committee: string, officialRole: string | null): Promise<CommitteeOfficial[]> => {
    const sb = createAnonClient();
    const { data: rows, error } = await sb
      .from("legislator_committees")
      .select("legislator_id, role")
      .eq("committee_name", committee)
      .limit(200);
    if (error) throw new Error(`committee read failed: ${error.message}`);
    const roleById = new Map<string, string>();
    for (const r of (rows ?? []) as { legislator_id: string; role: string }[]) roleById.set(r.legislator_id, r.role);
    if (roleById.size === 0) return [];

    let q = sb
      .from("legislators")
      .select("id, full_name, party, state, district, role, phone, email, website, portrait_url")
      .in("id", [...roleById.keys()])
      .eq("active", true);
    if (officialRole) q = q.eq("role", officialRole);
    const { data: legs, error: e2 } = await q;
    if (e2) throw new Error(`committee officials read failed: ${e2.message}`);

    const out = ((legs ?? []) as Omit<CommitteeOfficial, "committee_role">[]).map((l) => ({
      ...l,
      committee_role: roleById.get(l.id) ?? "member",
    }));
    return sortCommittee(out);
  },
  ["live-committee-officials"],
  { revalidate: 3600, tags: ["live-events"] },
);
