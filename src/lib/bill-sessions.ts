import "server-only";
import { unstable_cache } from "next/cache";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { sessionText } from "../../scripts/lib/session-label.mjs";

/**
 * Every state's legislative sessions, for turning bills.session_id into years
 * (scripts/lib/session-label.mjs says why the stored value can't be shown).
 * About 1,000 small public rows that change a few times a year, so they are read
 * once a day. Paged, because PostgREST stops at 1,000 rows.
 */
export type SessionRow = {
  state: string;
  legiscan_session_id: number | null;
  session_name: string | null;
  year_start: number | null;
  year_end: number | null;
  special: boolean | null;
};

const PAGE = 1000;

const loadSessions = unstable_cache(
  async (): Promise<SessionRow[]> => {
    const sb = createServiceRoleClient();
    const out: SessionRow[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await sb
        .from("legislative_sessions")
        .select("state, legiscan_session_id, session_name, year_start, year_end, special")
        .order("id")
        .range(from, from + PAGE - 1);
      if (error) throw new Error(`legislative_sessions: ${error.message}`);
      out.push(...((data ?? []) as SessionRow[]));
      if ((data ?? []).length < PAGE) return out;
    }
  },
  ["legislative-sessions"],
  { revalidate: 86400, tags: ["legislative-sessions"] },
);

type Labelled = { state: string; scope?: string | null; session_id: string | null; last_action_at: string | null };

/**
 * "2025-2026 session" for each bill, in order. If the sessions can't be read,
 * the label falls back to the year of the last action, never the raw number.
 */
export async function billSessionTexts(bills: Labelled[]): Promise<(string | null)[]> {
  const rows = await loadSessions().catch(() => [] as SessionRow[]);
  const byState = new Map<string, SessionRow[]>();
  for (const r of rows) byState.set(r.state, [...(byState.get(r.state) ?? []), r]);
  return bills.map((b) => sessionText(b, byState.get(b.state)));
}
