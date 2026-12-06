import { redirect } from "next/navigation";
import { getAdminContext } from "@/modules/admin/actions";
import { createClient } from "@/lib/supabase/server";
import { ReviewButtons, VideoFlags, FollowPodcastButton } from "./controls";

export const metadata = { title: "Admin" };
export const dynamic = "force-dynamic";

/**
 * /admin/videos — the video and podcast library (video library v2, 0346):
 * members' suggestions, Featured / topic / hide, and podcasts to follow.
 * Access is checked first: a layout cannot protect a page (AGENTS.md pitfall 9).
 */
type Video = { video_id: string; title: string; channel_name: string | null; channel_url: string | null; community_id: string | null; topic: string; featured: boolean; hidden: boolean; published_at: string };
type Show = { id: string; name: string; href: string; feed_url: string | null; is_active: boolean };
type Found = { collectionName: string; artistName: string; trackCount: number; releaseDate?: string; feedUrl?: string; collectionViewUrl: string };

const COLS = "video_id, title, channel_name, channel_url, community_id, topic, featured, hidden, published_at";
const day = (iso?: string) => (iso ? new Date(iso).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric" }) : "");

/** Kratom podcasts on Apple Podcasts (keyless search), cached a day. */
async function findPodcasts(): Promise<Found[]> {
  try {
    const r = await fetch("https://itunes.apple.com/search?term=kratom&media=podcast&limit=25", { next: { revalidate: 86400 }, signal: AbortSignal.timeout(6000) });
    return r.ok ? (((await r.json()).results ?? []) as Found[]).filter((f) => f.feedUrl?.startsWith("https://")) : [];
  } catch { return []; }
}

export default async function AdminVideosPage() {
  const ctx = await getAdminContext({ require: "edit_site_content" });
  if (!ctx.ok) redirect("/dashboard");
  const sb = await createClient();
  const [pending, recent, chans, shows, found] = await Promise.all([
    sb.from("community_videos").select(COLS).eq("moderation_status", "pending").order("first_seen_at", { ascending: false }).limit(50),
    sb.from("community_videos").select(COLS).eq("moderation_status", "approved").order("published_at", { ascending: false }).limit(40),
    sb.from("external_communities").select("id, name").eq("category", "youtube"),
    sb.from("external_communities").select("id, name, href, feed_url, is_active").eq("category", "podcast").order("name"),
    findPodcasts(),
  ]);
  const chanName = new Map(((chans.data ?? []) as { id: string; name: string }[]).map((c) => [c.id, c.name]));
  const allShows = (shows.data ?? []) as Show[];
  const known = new Set(allShows.map((s) => s.feed_url).filter(Boolean));
  const suggested = allShows.filter((s) => !s.is_active && s.feed_url);
  const thumb = (id: string) => (
    // eslint-disable-next-line @next/next/no-img-element -- YouTube's CDN serves it
    <img src={`https://i.ytimg.com/vi/${id}/mqdefault.jpg`} alt="" className="h-16 w-28 shrink-0 rounded object-cover" loading="lazy" />
  );
  const who = (v: Video) => (v.community_id ? chanName.get(v.community_id) : v.channel_name) ?? "YouTube";

  return (
    <div className="mx-auto max-w-4xl space-y-10 px-4 py-10 sm:px-6">
      <header>
        <a href="/admin" className="text-xs text-zinc-500 hover:text-emerald-400">← Admin</a>
        <h1 className="mt-1 text-3xl font-bold">Videos &amp; podcasts</h1>
        <p className="mt-1 text-sm text-zinc-400">Tracked channels and followed podcasts update on their own. Members&apos; suggestions wait here; whatever you decide, the member is told.</p>
      </header>

      <section>
        <h2 className="text-xl font-semibold">Shared by members ({(pending.data ?? []).length})</h2>
        {(pending.data ?? []).length === 0 ? <p className="mt-2 text-sm text-zinc-500">Nothing waiting.</p> : (
          <ul className="mt-3 space-y-3">{((pending.data ?? []) as Video[]).map((v) => (
            <li key={v.video_id} className="flex gap-3 rounded-lg border border-zinc-800 p-3">
              {thumb(v.video_id)}
              <div className="min-w-0 flex-1 space-y-1">
                <a href={`https://www.youtube.com/watch?v=${v.video_id}`} target="_blank" rel="noopener noreferrer" className="block text-sm font-semibold hover:text-emerald-300">{v.title}</a>
                <p className="text-xs text-zinc-500">{who(v)} · {day(v.published_at)}</p>
                <ReviewButtons id={v.video_id} canFollow={!v.community_id && !!v.channel_url} />
              </div>
            </li>
          ))}</ul>
        )}
      </section>

      <section>
        <h2 className="text-xl font-semibold">Newest in the library</h2>
        <ul className="mt-3 space-y-2">{((recent.data ?? []) as Video[]).map((v) => (
          <li key={v.video_id} className={`flex gap-3 rounded border border-zinc-900 p-2 ${v.hidden ? "opacity-50" : ""}`}>
            {thumb(v.video_id)}
            <div className="min-w-0 flex-1 space-y-1">
              <p className="truncate text-sm">{v.title}</p>
              <p className="text-xs text-zinc-500">{who(v)} · {day(v.published_at)}</p>
              <VideoFlags id={v.video_id} topic={v.topic} featured={v.featured} hidden={v.hidden} />
            </div>
          </li>
        ))}</ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Podcasts</h2>
        <ul className="space-y-1 text-sm">{allShows.filter((s) => s.is_active).map((s) => (
          <li key={s.id}>{s.feed_url ? "✓" : "○"} <a href={s.href} className="hover:text-emerald-300">{s.name}</a>{s.feed_url ? "" : <span className="text-xs text-zinc-500"> · no feed, link only</span>}</li>
        ))}</ul>
        {suggested.length > 0 && (<>
          <h3 className="text-sm font-semibold text-zinc-300">Suggested by members</h3>
          <ul className="space-y-1 text-sm">{suggested.map((s) => (
            <li key={s.id} className="flex items-center gap-2"><a href={s.href} target="_blank" rel="noopener noreferrer" className="hover:text-emerald-300">{s.name}</a><FollowPodcastButton id={s.id} /></li>
          ))}</ul>
        </>)}
        <h3 className="text-sm font-semibold text-zinc-300">Kratom podcasts on Apple Podcasts</h3>
        <p className="text-xs text-zinc-500">Search results, not a list we picked: some are shop ads. Follow only shows that fit iKratom.</p>
        <ul className="space-y-1 text-sm">{found.filter((f) => !known.has(f.feedUrl!)).map((f) => (
          <li key={f.feedUrl} className="flex flex-wrap items-center gap-2">
            <a href={f.collectionViewUrl} target="_blank" rel="noopener noreferrer" className="hover:text-emerald-300">{f.collectionName}</a>
            <span className="text-xs text-zinc-500">{f.artistName} · {f.trackCount} episodes · last {day(f.releaseDate)}</span>
            <FollowPodcastButton name={f.collectionName} feedUrl={f.feedUrl!} href={f.collectionViewUrl} />
          </li>
        ))}</ul>
      </section>
    </div>
  );
}
