import "server-only";
import { unstable_cache } from "next/cache";
import { createAnonClient } from "@/lib/supabase/anon";
import { publicSnapshot } from "@/lib/public-snapshots";
import { TRACKED_RELEVANCE } from "@/lib/kratom-stance";
import { recentWins, type Win, type WinBillRow, type WinOutcomeRow } from "@/lib/recent-wins";

/**
 * Recent wins for the home page, /campaigns and /wins. Public data only (anon
 * client: RLS as a logged-out visitor), read from Supabase at most once an hour
 * across instances and deploys (R2 snapshot), and cached per instance for 15
 * minutes. Pages stay as static as they were: no cookies are read here.
 */
async function loadWins() {
  const sb = createAnonClient();
  const since = new Date(Date.now() - 400 * 86_400_000).toISOString().slice(0, 10);
  const [outcomes, bills] = await Promise.all([
    sb.from("local_vote_outcomes")
      .select("id, state, locality, vote_date, outcome, measure, measure_kind, instead_of_ban, source_url")
      .order("vote_date", { ascending: false })
      .limit(1000),
    sb.from("bills")
      .select("id, state, bill_number, title, status, kratom_relevance, targets_natural_leaf, last_action_at, signed_at, official_url, source_url, scope, verification_status, leaf_stance:substance_targeting->natural_leaf->>stance, mitragynine_stance:substance_targeting->mitragynine->>stance")
      // No active filter: a bill that died with its session is retired (active=false).
      .eq("scope", "state")
      .in("kratom_relevance", [...TRACKED_RELEVANCE])
      .gte("last_action_at", since)
      .limit(1000),
  ]);
  if (outcomes.error && bills.error) throw new Error(`recent wins: ${outcomes.error.message}`);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  return {
    data: recentWins((outcomes.data ?? []) as WinOutcomeRow[], (bills.data ?? []) as WinBillRow[], today),
    cacheable: !outcomes.error && !bills.error,
  };
}

const cachedWins = unstable_cache(
  async (): Promise<Win[]> => (await publicSnapshot("recent-wins", "v2", "all", 3600, loadWins)) ?? [],
  ["recent-wins-v2"],
  { revalidate: 900, tags: ["recent-wins"] },
);

/**
 * A strip must never take its page down: with Supabase unreachable and no
 * snapshot to fall back on (a CI build, an outage on a cold cache), show no
 * wins. The catch sits OUTSIDE the cache so the empty result is not stored.
 */
export async function getRecentWins(): Promise<Win[]> {
  try {
    return await cachedWins();
  } catch (e) {
    console.warn("[recent-wins] unavailable:", e instanceof Error ? e.message : e);
    return [];
  }
}
