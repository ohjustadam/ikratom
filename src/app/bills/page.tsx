import { Suspense } from "react";
import { unstable_cache } from "next/cache";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { BillsView } from "./BillsView";
import { collapseBillTwins } from "@/lib/bill-status";
import { billSessionTexts } from "@/lib/bill-sessions";
import { BopWatchSummary } from "@/modules/bop/BopWatchSummary";

export const metadata = { alternates: { canonical: "/bills" }, title: "Bill tracker" };

export const revalidate = 900;

// Shape returned by the page query. Supabase generated types lag the
// migration that added summary_ai/advocacy_callout/relevance_confidence,
// so we declare the row shape here and cast at the boundary.
type BillRow = {
  id: string;
  state: string;
  bill_number: string;
  title: string | null;
  summary: string | null;
  summary_ai: string | null;
  advocacy_callout: string | null;
  status: string | null;
  session_sine_die: boolean | null;
  kratom_relevance: string | null;
  relevance_confidence: number | null;
  last_action: string | null;
  last_action_at: string | null;
  source_url: string | null;
  official_url: string | null;
  session_id: string | null;
  scope: string | null;
  locality: string | null;
  active: boolean | null;
};

// Public bill list snapshot, cached across requests (15-min revalidate)
// instead of a 1500-row table scan on every /bills view. Service-role client
// because the data is public and unstable_cache can't use the cookie-bound
// request client; explicit public-safe columns only — never select("*") here.
//
// Both current AND past-session bills: the browser sections them by the
// truthful `active` flag (current session / enacted vs concluded attempts).
// Filtering active-only here made the "Past sessions" view impossible and
// recency windows rendered states like OK as "0 bills" while holding 8.
const getBillsSnapshot = unstable_cache(
  async (): Promise<BillRow[]> => {
    const supabase = createServiceRoleClient();
    const { data: billsRaw } = await supabase
      .from("bills")
      .select(
        "id, state, bill_number, title, summary, summary_ai, advocacy_callout, " +
        "status, kratom_relevance, relevance_confidence, last_action, last_action_at, " +
        "source_url, official_url, session_id, scope, locality, active, session_sine_die"
      )
      .order("active", { ascending: false })
      .order("last_action_at", { ascending: false, nullsFirst: false })
      .limit(1500);
    return (billsRaw ?? []) as unknown as BillRow[];
  },
  ["bills-index-snapshot"],
  { revalidate: 900, tags: ["bills-index-snapshot"] },
);

export default async function BillsPage() {
  const rows = collapseBillTwins(await getBillsSnapshot());
  // session_id is the syncs' key, not text; the reader gets the years instead.
  const texts = await billSessionTexts(rows);
  const allBills = rows.map(({ session_id, ...b }, i) => { void session_id; return { ...b, session_text: texts[i] }; });

  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
      <header className="mb-6">
        <h1 className="text-3xl font-bold">Bill tracker</h1>
        <p className="mt-2 text-sm text-zinc-400">
          Every kratom + 7-OH bill across all 50 states — full timelines synced from LegiScan
          {" "}+ OpenStates. Current bills on top; past sessions &amp; closed attempts in their own
          section below. Pro/anti relevance auto-classified, human review recommended.
        </p>
      </header>

      {/* BoP-watch summary belongs next to the legislative bill tracker —
          they're the two parallel paths to a kratom ban. Bills = legislative
          (votes), BoP = administrative (rulemaking). Side-by-side gives
          advocates the full picture of where threats can come from.
          National scope here: this page is the all-50-states tracker, and the
          state-scoped view lives on the State HQ. */}
      <div className="mb-6">
        <BopWatchSummary />
      </div>

      {/* Suspense is REQUIRED: BillsView calls useSearchParams(), and Next
          refuses to prerender a page that reads them outside a boundary. */}
      <Suspense fallback={<div className="h-64 animate-pulse rounded-lg bg-zinc-900/50" />}>
        <BillsView bills={allBills} />
      </Suspense>
    </div>
  );
}
