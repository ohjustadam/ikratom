import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { assembleBreakdown, type Breakdown, type BreakdownInput } from "@/lib/link-breakdown";

/**
 * The lookups behind the link report. At most five small reads, each a few
 * rows of short columns, so a share costs almost no egress. Any read that
 * fails just leaves its part as "not yet": the report never blocks the answer.
 */
const LOCAL_ROLES = ["city_council", "mayor", "county_executive", "county_commissioner"];

export type BreakdownContext = {
  mode: BreakdownInput["mode"];
  story?: { id: string; title: string } | null;
  alert?: { id: string; approved: boolean } | null;
  bill?: { id: string; label: string; status: string | null } | null;
  billId?: string | null;
  state?: string | null;
  /** A town or county ("Whatcom County"), when the item names one. */
  place?: string | null;
  campaigns: { slug: string; title: string }[];
  campaignAsked?: boolean;
};

const cleanPlace = (p: string | null | undefined) => String(p ?? "").replace(/,\s*[A-Za-z]{2}\s*$/, "").trim() || null;

export async function loadBreakdown(sb: SupabaseClient, c: BreakdownContext): Promise<Breakdown> {
  const billId = c.bill?.id ?? c.billId ?? null;
  let state = c.state && /^[A-Z]{2}$/.test(c.state) ? c.state : null;
  let place = cleanPlace(c.place);
  let local = false;
  let officials = 0;
  let discussion: BreakdownInput["discussion"] = null;

  try {
    if (billId) {
      const { data: b } = await sb.from("bills").select("state, scope, locality, forum_thread_id").eq("id", billId).maybeSingle();
      if (b) {
        state = state ?? (b.state as string);
        local = b.scope === "municipal" || b.scope === "county" || !!b.locality;
        place = place ?? cleanPlace(b.locality as string | null);
        const [cnt, thread] = await Promise.all([
          local && b.locality
            ? sb.from("legislators").select("id", { count: "exact", head: true })
                .eq("state", b.state).eq("locality", b.locality).in("role", LOCAL_ROLES).eq("active", true)
            : Promise.resolve({ count: 0 }),
          b.forum_thread_id
            ? sb.from("forum_threads").select("id, state, post_count").eq("id", b.forum_thread_id).eq("moderation_status", "approved").maybeSingle()
            : Promise.resolve({ data: null }),
        ]);
        officials = (cnt as { count: number | null }).count ?? 0;
        const t = (thread as { data: { id: string; state: string | null; post_count: number | null } | null }).data;
        if (t) discussion = { href: `/forum/${(t.state ?? "federal").toLowerCase()}/${t.id}`, posts: t.post_count ?? 0 };
      }
    }
  } catch { /* the report degrades, never fails */ }

  let meeting: BreakdownInput["meeting"] = null;
  let watch: BreakdownInput["watch"] = null;
  if (state && place) {
    try {
      const [m, w] = await Promise.all([
        sb.from("municipal_meetings").select("id, body_name, meeting_at")
          .eq("state", state).eq("moderation_status", "approved").ilike("locality", `${place}%`)
          .gte("meeting_at", new Date().toISOString()).order("meeting_at").limit(1).maybeSingle(),
        sb.from("local_vote_watches").select("place").eq("state", state).eq("status", "pending").ilike("place", place).limit(1).maybeSingle(),
      ]);
      if (m.data) {
        const when = new Date(m.data.meeting_at as string).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });
        meeting = { id: m.data.id as string, when, body: (m.data.body_name as string | null) ?? null };
      }
      if (w.data) watch = { place: `${w.data.place as string}, ${state}` };
    } catch { /* ditto */ }
  }

  return assembleBreakdown({
    mode: c.mode,
    story: c.story ?? null,
    alert: c.alert ?? null,
    bill: c.bill ? { ...c.bill, local, officials } : null,
    campaigns: c.campaigns,
    campaignAsked: c.campaignAsked,
    meeting,
    watch,
    discussion,
    state,
  });
}
