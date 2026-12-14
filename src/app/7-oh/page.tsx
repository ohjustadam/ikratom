import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { unstable_cache } from "next/cache";
import { createAnonClient } from "@/lib/supabase/anon";
import { Markdown } from "@/components/Markdown";
import { PageShareWithAttribution } from "@/components/PageShareWithAttribution";
import { effectiveLeafStatus } from "@/lib/leaf-status-note";
import { StateLeafCheck, type StateLeaf } from "./StateLeafCheck";

/**
 * /7-oh: the step-down guide for people coming off 7-OH, with a pick-your-state
 * box on top. The text lives in one library_items row, so an edit (the medical
 * review, a new helpline) needs no build: change full_text there and this page
 * follows within the cache window. Decision: docs/DECISIONS.md (2026-12-11).
 */
const TAPER_ITEM_ID = "039a2285-42f0-438c-93a9-73d28b84f1a7";

export const revalidate = 600;

const TITLE = "Coming off 7-OH: a step-down plan with plain leaf, and where to get help";
const DESCRIPTION =
  "How people step down from 7-OH to plain kratom leaf, when a doctor and buprenorphine are the safer route, what the DEA order covers, and where to get help today.";

export const metadata: Metadata = {
  title: "Coming off 7-OH",
  description: DESCRIPTION,
  alternates: { canonical: "/7-oh" },
  openGraph: { type: "article", title: TITLE, description: DESCRIPTION, url: "/7-oh", siteName: "iKratom" },
};

type TaperData = { title: string; description: string | null; fullText: string; updated: string | null; states: StateLeaf[] };

const getTaperData = unstable_cache(
  async (): Promise<TaperData> => {
    const sb = createAnonClient();
    const [itemRes, statusRes, statesRes] = await Promise.all([
      sb.from("library_items").select("title, description, full_text, published_at").eq("id", TAPER_ITEM_ID).eq("active", true).maybeSingle(),
      sb.from("state_status").select("state, admin_leaf_status, derived_leaf_status"),
      sb.from("states").select("abbr, name"),
    ]);
    const item = itemRes.data as { title: string; description: string | null; full_text: string | null; published_at: string | null } | null;
    // Throw rather than return null: a failed read must not be cached as a 404.
    if (!item?.full_text) throw new Error("7-OH taper text unavailable");
    const status = new Map(
      ((statusRes.data ?? []) as { state: string; admin_leaf_status: string | null; derived_leaf_status: string | null }[]).map((r) => [
        r.state,
        effectiveLeafStatus(r),
      ]),
    );
    const states = ((statesRes.data ?? []) as { abbr: string; name: string }[])
      // The 50 states + DC (drops the federal row). If the status read failed, keep
      // every state: the box then says the status is unconfirmed instead of going empty.
      .filter((s) => statusRes.error || status.has(s.abbr))
      .map((s) => ({ code: s.abbr, name: s.name, status: status.get(s.abbr) ?? null }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { title: item.title, description: item.description, fullText: item.full_text, updated: item.published_at, states };
  },
  ["7oh-taper-page"],
  { revalidate: 600 },
);

export default async function SevenOhPage() {
  const data = await getTaperData().catch(() => null);
  if (!data) notFound();

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="flex justify-end">
        <PageShareWithAttribution path="/7-oh" title={data.title} summary={DESCRIPTION} />
      </div>
      <header className="mb-6 mt-2">
        <h1 className="text-3xl font-bold sm:text-4xl">{data.title}</h1>
        {data.description && <p className="mt-3 text-base text-zinc-300">{data.description}</p>}
        {data.updated && <p className="mt-2 text-xs text-zinc-500">Updated {data.updated}</p>}
      </header>

      <StateLeafCheck states={data.states} />

      <article className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
        <Markdown>{data.fullText}</Markdown>
      </article>
    </div>
  );
}
