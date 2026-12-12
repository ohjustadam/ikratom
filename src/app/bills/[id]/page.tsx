import { notFound } from "next/navigation";
import { unstable_cache } from "next/cache";
import { cache } from "react";
import { jsonLdSafe } from "@/lib/jsonld";
import { publicSnapshot } from "@/lib/public-snapshots";
import { billDisplayStatus } from "@/lib/bill-status";
import { loadBillPublic, type BillSnapshot } from "./bill-data";
import { buildBillPageCtx } from "./bill-page-data";
import { BillHeader } from "./sections/BillHeader";
import { BattleHero } from "./sections/BattleHero";
import { TakebackPlaybook } from "./sections/TakebackPlaybook";
import { StatusNotices } from "./sections/StatusNotices";
import { SubstanceImpact } from "./sections/SubstanceImpact";
import { BillBriefing } from "./sections/BillBriefing";
import { BillActions } from "./sections/BillActions";
import { BillSummaries } from "./sections/BillSummaries";
import { SimilarBills } from "./sections/SimilarBills";
import { NewsAndDiscussion } from "./sections/NewsAndDiscussion";
import { PatternsMomentum } from "./sections/PatternsMomentum";
import { PeopleAndHistory } from "./sections/PeopleAndHistory";

export const revalidate = 900;

export function generateStaticParams() {
  return [];
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Snapshot layers: this deploy's unstable_cache, then R2 (survives deploys,
// serves the last good copy if Supabase fails), then Supabase. Same 15-min
// window as before. Bump "v1" if loadBillPublic's shape changes.
// React cache(): generateMetadata and the page share ONE read per request.
// unstable_cache does not share an in-flight miss, so without it a cold
// render ran this chain twice (see #1149).
const getBillPublicSnapshot = cache(unstable_cache(
  (id: string) => publicSnapshot<BillSnapshot>("bill-public", "v1", id, 900, () => loadBillPublic(id)),
  ["bill-detail"],
  { revalidate: 900, tags: ["bill-detail"] },
));

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!UUID_RE.test(id)) return { title: "Bill" };
  const snap = await getBillPublicSnapshot(id);
  if (!snap) return { title: "Bill" };
  const data = snap.bill;
  const stance = data.kratom_relevance === "anti"
    ? "kratom-hostile" : data.kratom_relevance === "pro" ? "kratom-supportive" : "kratom-neutral";
  const title = `${data.state} ${data.bill_number} — ${data.title?.slice(0, 80) ?? ""}`;
  const description = (data.summary_ai ?? data.summary ?? "").slice(0, 200) ||
    `${data.state} bill ${data.bill_number}, ${stance}. Status: ${billDisplayStatus(data) ?? "tracking"}. Tracked live on iKratom.`;
  const url = `${(process.env.APP_URL ?? "https://www.ikratom.org").replace(/\/+$/, "")}/bills/${id}`;

  return {
    title,
    description,
    openGraph: {
      type: "article",
      title,
      description,
      url,
      siteName: "iKratom",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
    alternates: { canonical: url },
  };
}

export default async function BillDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  // Validate the id BEFORE touching the cache so random-uuid crawls can't
  // seed junk cache entries.
  if (!UUID_RE.test(id)) notFound();
  const snap = await getBillPublicSnapshot(id);
  if (!snap) notFound();
  const ctx = await buildBillPageCtx(snap);
  const { bill, detail, jsonLd } = ctx;

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 lg:px-8">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdSafe(jsonLd) }}
      />
      <BillHeader ctx={ctx} />
      <BattleHero ctx={ctx} />
      <TakebackPlaybook ctx={ctx} />
      <StatusNotices ctx={ctx} />
      <SubstanceImpact ctx={ctx} />
      <BillBriefing ctx={ctx} />
      <BillActions ctx={ctx} />
      <BillSummaries ctx={ctx} />
      <SimilarBills ctx={ctx} />
      <NewsAndDiscussion ctx={ctx} />
      <PatternsMomentum ctx={ctx} />
      <PeopleAndHistory ctx={ctx} />

      {/* Sync metadata footer */}
      <p className="mt-8 text-center text-xs text-zinc-600">
        Bill data last synced{" "}
        {bill.last_synced_at ? new Date(bill.last_synced_at).toLocaleString() : "unknown"}.
        {detail
          ? " Live OpenStates lookup successful (cached 1 hour)."
          : " Live OpenStates lookup unavailable — showing cached fields only."}
      </p>
    </div>
  );
}
