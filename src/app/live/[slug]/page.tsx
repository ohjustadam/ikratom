import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "@/components/Link";
import { Markdown } from "@/components/Markdown";
import { PageShareWithAttribution } from "@/components/PageShareWithAttribution";
import { safeEmbedUrl, formatEventTime } from "@/lib/live-events";
import { getCommitteeOfficials, getLiveEvent } from "@/lib/live-events-data";
import { LiveBadge } from "./LiveBadge";
import { CallScript } from "./CallScript";
import { CommitteeCallList } from "./CommitteeCallList";
import { LiveChat } from "./LiveChat";

/**
 * /live/<slug>: one hearing or meeting, streamed on our own page. The official
 * player is embedded (allowlisted hosts only), the officials to call sit right
 * under it, and the write-up follows. The watch-party chat (0357) sits beside the
 * video on a wide screen and under it on a phone, like YouTube's live chat. Everything comes from one live_events row,
 * so a new hearing, or the recap of this one, needs no build.
 */

export const revalidate = 300;

// ISR for a dynamic segment needs this (memory: nextjs-isr-needs-generatestaticparams).
export function generateStaticParams() {
  return [];
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{2,80}$/;

type Params = Promise<{ slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug } = await params;
  const ev = SLUG_RE.test(slug) ? await getLiveEvent(slug).catch(() => null) : null;
  if (!ev) return { title: "Live hearing" };
  const description = ev.summary ?? `Watch ${ev.title} on iKratom, and call the officials who decide.`;
  return {
    title: ev.title,
    description,
    alternates: { canonical: `/live/${ev.slug}` },
    openGraph: { type: "article", title: ev.title, description, url: `/live/${ev.slug}`, siteName: "iKratom" },
  };
}

const CHAMBER_LABEL: Record<string, string> = {
  us_senate: "senators",
  us_house: "representatives",
  state_senate: "state senators",
  state_house: "state representatives",
};

export default async function LiveEventPage({ params }: { params: Params }) {
  const { slug } = await params;
  if (!SLUG_RE.test(slug)) notFound();
  const ev = await getLiveEvent(slug);
  if (!ev) notFound();

  const officials = ev.committee_name
    ? await getCommitteeOfficials(ev.committee_name, ev.official_role).catch(() => [])
    : [];
  const embed = safeEmbedUrl(ev.embed_url);
  const chamberLabel = CHAMBER_LABEL[ev.official_role ?? ""] ?? "officials";

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex items-center justify-between gap-3">
        <Link href="/live" className="text-xs text-zinc-500 hover:text-emerald-400">
          ← All live hearings
        </Link>
        <PageShareWithAttribution path={`/live/${ev.slug}`} title={ev.title} summary={ev.summary ?? ev.title} />
      </div>

      <header className="mt-3">
        <LiveBadge timing={{ starts_at: ev.starts_at, ends_at: ev.ends_at }} />
        <h1 className="mt-3 text-2xl font-bold sm:text-3xl">{ev.title}</h1>
        <p className="mt-2 text-sm text-zinc-400">
          {[ev.host_body, formatEventTime(ev.starts_at), ev.location].filter(Boolean).join(" · ")}
        </p>
        {ev.summary && <p className="mt-3 text-base text-zinc-300">{ev.summary}</p>}
      </header>

      <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <section aria-label="Video">
        {embed ? (
          <div className="aspect-video w-full overflow-hidden rounded-lg border border-zinc-800 bg-black">
            <iframe
              src={embed}
              title={`Video: ${ev.title}`}
              className="h-full w-full"
              allow="fullscreen; picture-in-picture"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
            />
          </div>
        ) : (
          <p className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-4 text-sm text-zinc-300">
            The video player for this one is not on our page yet.
          </p>
        )}
        {ev.watch_url && (
          <p className="mt-2 text-xs text-zinc-500">
            Official page, with the witness list and written testimony:{" "}
            <a href={ev.watch_url} target="_blank" rel="noopener noreferrer" className="text-emerald-400 hover:underline">
              {new URL(ev.watch_url).hostname} ↗
            </a>
          </p>
        )}
      </section>
        {/* Absolute on a wide screen, so a long chat scrolls instead of growing the row past the video. */}
        <div className="relative h-96 lg:h-auto">
          <div className="h-full lg:absolute lg:inset-0">
            <LiveChat eventId={ev.id} slug={ev.slug} startsAt={ev.starts_at} featureUntil={ev.feature_until} />
          </div>
        </div>
      </div>

      <section aria-label="Take action" className="mt-6 grid gap-3 sm:grid-cols-2">
        {ev.campaign_slug && (
          <Link
            href={`/campaigns/${ev.campaign_slug}`}
            className="flex flex-col justify-center rounded-lg border border-emerald-600 bg-emerald-950/40 p-4 hover:border-emerald-400"
          >
            <span className="text-xs font-bold uppercase tracking-widest text-emerald-300">One click</span>
            <span className="mt-1 text-lg font-semibold text-zinc-100">Email your own {chamberLabel} →</span>
            <span className="mt-1 text-xs text-zinc-400">We fill in who yours are from your address.</span>
          </Link>
        )}
        {ev.call_script && <CallScript text={ev.call_script} />}
      </section>

      {officials.length > 0 && <CommitteeCallList officials={officials} chamberLabel={chamberLabel} />}

      {ev.body_md && (
        <article className="mt-8 max-w-4xl rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
          <Markdown>{ev.body_md}</Markdown>
        </article>
      )}
    </div>
  );
}
