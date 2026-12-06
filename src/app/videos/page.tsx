import Link from "@/components/Link";
import { loadVideoPage, subscribeUrl, type CommunityVideo } from "@/modules/community-videos/queries";
import { VideoCard } from "./VideoCard";
import { VideoLibrary, type LibItem } from "./VideoLibrary";
import { PodcastList } from "./PodcastList";

export const metadata = {
  alternates: { canonical: "/videos" },
  title: "Kratom videos and podcasts",
  description: "Kratom advocacy videos and podcasts in one library: hearings, science, members' stories and conversations, searchable by topic.",
};

// Same for every visitor: anon reads, ISR, and edge-cacheable (see
// scripts/cloudflare-cache-setup.mjs). 48 renders a day at most. Search and
// topic filters run in the browser, so they never add a render.
export const revalidate = 1800;

const ET = "America/New_York";
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { timeZone: ET, month: "short", day: "numeric", year: "numeric" });
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: ET, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
const grid = "grid gap-4 sm:grid-cols-2 lg:grid-cols-3";
const h2 = "mb-3 text-sm font-semibold uppercase tracking-wider";

export default async function VideosPage() {
  const { channels, shows, upcoming, featured, latest, episodes } = await loadVideoPage();
  const byId = new Map(channels.map((c) => [c.id, c]));

  /** Channel name + subscribe link for a tracked-channel video or a single one. */
  const who = (v: CommunityVideo) => {
    const c = v.community_id ? byId.get(v.community_id) : null;
    if (c) return { channel: c.name, subscribeHref: subscribeUrl(c) };
    if (v.community_id) return null; // its channel was turned off
    return { channel: v.channel_name ?? "YouTube", subscribeHref: v.channel_url ?? `https://www.youtube.com/watch?v=${v.video_id}` };
  };
  const card = (v: CommunityVideo, badge?: string) => {
    const w = who(v);
    if (!w) return null;
    return (
      <VideoCard key={v.video_id} id={v.video_id} title={v.title} channelName={w.channel} subscribeHref={w.subscribeHref}
        badge={badge} dateLabel={badge === "Upcoming" && v.scheduled_start_at ? when(v.scheduled_start_at) : day(v.published_at)} />
    );
  };
  const items: LibItem[] = latest.flatMap((v) => {
    const w = who(v);
    return w ? [{ id: v.video_id, title: v.title, ...w, dateLabel: day(v.published_at), topic: v.topic }] : [];
  });

  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:px-8">
      <header className="mb-8">
        <p className="text-xs font-semibold uppercase tracking-widest text-emerald-400">Watch &amp; listen</p>
        <h1 className="mt-2 text-4xl font-bold">Kratom videos and podcasts</h1>
        <p className="mt-3 max-w-2xl text-zinc-400">
          Hearings, science, members&apos; stories and conversations from kratom advocacy organizations and independent
          creators. New uploads arrive on their own. Videos play right here; likes and subscriptions go to each
          creator&apos;s own channel. iKratom is independent and doesn&apos;t endorse any organization.
        </p>
      </header>

      {upcoming.length > 0 && (
        <section className="mb-10">
          <h2 className={`${h2} text-red-400`}>🔴 Live soon</h2>
          <ul className={grid}>{upcoming.map((v) => card(v, "Upcoming"))}</ul>
        </section>
      )}

      {featured.length > 0 && (
        <section className="mb-10">
          <h2 className={`${h2} text-amber-300`}>⭐ Featured</h2>
          <ul className={grid}>{featured.map((v) => card(v, "Featured"))}</ul>
        </section>
      )}

      <VideoLibrary items={items} />

      <PodcastList shows={shows} episodes={episodes} day={day} />

      <section>
        <h2 className={`${h2} text-zinc-500`}>Channels</h2>
        <ul className="grid gap-3 sm:grid-cols-2">
          {channels.map((c) => (
            <li key={c.id} className="flex items-start justify-between gap-3 rounded-lg border border-zinc-800 bg-zinc-950/40 p-4">
              <div>
                <a href={c.href} target="_blank" rel="noopener noreferrer" className="font-semibold text-zinc-100 hover:text-emerald-300">{c.name}</a>
                {c.description && <p className="mt-1 text-sm text-zinc-400">{c.description}</p>}
              </div>
              <a href={subscribeUrl(c)} target="_blank" rel="noopener noreferrer"
                className="shrink-0 rounded-md bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500">Subscribe</a>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-xs text-zinc-500">
          Know a video or channel we should include? Share its link with the <Link href="/alerts/submit" className="text-emerald-400 hover:underline">Share it box</Link>.
        </p>
      </section>
    </div>
  );
}
