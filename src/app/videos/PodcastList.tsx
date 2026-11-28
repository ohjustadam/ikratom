import type { PodcastEpisode, PodcastShow } from "@/modules/community-videos/queries";

/**
 * Podcast episodes on /videos (video library v2, 0346). The audio plays
 * straight from the show's own host (preload="none", so nothing loads until a
 * visitor presses play); no bytes touch our infrastructure. Server component.
 */
const minutes = (s: number | null) => (s ? `${Math.max(1, Math.round(s / 60))} min` : null);

export function PodcastList({ shows, episodes, day }: { shows: PodcastShow[]; episodes: PodcastEpisode[]; day: (iso: string) => string }) {
  if (episodes.length === 0) return null;
  const byId = new Map(shows.map((s) => [s.id, s]));
  const row = (e: PodcastEpisode) => {
    const show = byId.get(e.community_id);
    return (
      <li key={e.id} className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-3">
        <p className="text-sm font-semibold text-zinc-100">{e.title}</p>
        <p className="mt-1 text-xs text-zinc-500">
          {[show?.name, day(e.published_at), minutes(e.duration_s)].filter(Boolean).join(" · ")}
        </p>
        {e.audio_url && <audio controls preload="none" src={e.audio_url} className="mt-2 w-full" />}
        {e.link && (
          <a href={e.link} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-xs text-emerald-400 hover:underline">
            Episode page ↗
          </a>
        )}
      </li>
    );
  };
  return (
    <section id="podcasts" className="mb-12 scroll-mt-20">
      <h2 className="mb-1 text-sm font-semibold uppercase tracking-wider text-zinc-500">🎙 Podcasts</h2>
      <p className="mb-3 text-xs text-zinc-500">
        New episodes from {shows.map((s) => s.name).join(", ")}. Know a kratom podcast we should follow? Share its Apple
        Podcasts link with the Share it box.
      </p>
      <ul className="grid gap-3 sm:grid-cols-2">{episodes.slice(0, 6).map(row)}</ul>
      {episodes.length > 6 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm text-zinc-400 hover:text-emerald-300">More episodes ({episodes.length - 6})</summary>
          <ul className="mt-3 grid gap-3 sm:grid-cols-2">{episodes.slice(6).map(row)}</ul>
        </details>
      )}
    </section>
  );
}
