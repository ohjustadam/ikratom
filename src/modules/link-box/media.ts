import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { checkRateLimit } from "@/lib/rate-limit";
import { assertNotReadOnly } from "@/lib/read-only-mode";
import { looksKratomRelated } from "@/lib/link-box";
import { readLink } from "./classify";
import { youtubeId, podcastShow, topicFor } from "../../../scripts/lib/video-library.mjs";

/**
 * Video and podcast links in the Share it box (video library v2, 0346). A
 * YouTube link is checked against the library, not the news; a new one waits
 * for an admin at /admin/videos (one from a channel we already follow goes
 * straight in). An Apple Podcasts or Spotify show link is checked against the
 * shows we follow; a new one becomes a suggested show, off until an admin
 * follows it. Only fixed hosts are fetched (YouTube oEmbed, Apple's keyless
 * lookup and search, Spotify oEmbed), so there is no SSRF surface. Returns null
 * for any other link, which then takes the normal path.
 */
export type MediaState = "have" | "pending" | "seen" | "new" | "added" | "live" | "not_kratom" | "gone";
export type MediaAnswer = { status: "media"; media: "video" | "podcast"; state: MediaState; title: string | null; href: string | null };
export type MediaOutcome = "video_existing" | "video_added" | "podcast_existing" | "podcast_added" | "existing_pending" | "existing_seen" | "looked_new" | "not_kratom" | "busy" | "error_read_only" | "error_save" | "invalid";
type Out = { outcome: MediaOutcome; answer: MediaAnswer | { status: "busy" | "error"; message: string } };

const BUSY = "You've shared a lot today. Thank you! Please try again a little later.";
const getJson = async (url: string) => {
  try { const r = await fetch(url, { signal: AbortSignal.timeout(5000) }); return r.ok ? await r.json() : null; } catch { return null; }
};
const https = (u: unknown, max: number) => (typeof u === "string" && /^https:\/\/[^\s"'<>(),]+$/.test(u) && u.length <= max ? u : null);

/** Same limits as any new link: 6 an hour, 20 a day per member; and never in read-only mode. */
async function canAdd(userId: string): Promise<Out | null> {
  const ro = await assertNotReadOnly();
  if (ro) return { outcome: "error_read_only", answer: { status: "error", message: ro } };
  if (!(await checkRateLimit(`link-box:new:user:${userId}`, 6, 3_600)) || !(await checkRateLimit(`link-box:new:day:${userId}`, 20, 86_400))) {
    return { outcome: "busy", answer: { status: "busy", message: BUSY } };
  }
  return null;
}

async function isKratom(url: string, title: string, by: string | null) {
  if (looksKratomRelated(`${title} ${by ?? ""}`)) return true;
  return (await readLink({ url, title, description: null, siteName: by })).kratom;
}

export async function lookMedia(sb: SupabaseClient, url: string, mode: "check" | "share", userId: string): Promise<Out | null> {
  const id = youtubeId(url);
  if (id) return lookVideo(sb, id, mode, userId);
  const show = podcastShow(url);
  return show ? lookPodcast(sb, show, mode, userId) : null;
}

async function lookVideo(sb: SupabaseClient, id: string, mode: "check" | "share", userId: string): Promise<Out> {
  const a = (state: MediaState, outcome: MediaOutcome, title: string | null = null, href: string | null = null): Out =>
    ({ outcome, answer: { status: "media", media: "video", state, title, href } });
  const { data: v } = await sb.from("community_videos").select("title, moderation_status, hidden").eq("video_id", id).maybeSingle();
  if (v?.moderation_status === "approved" && !v.hidden) return a("have", "video_existing", v.title, `/videos?v=${id}`);
  if (v?.moderation_status === "pending") return a("pending", "existing_pending", v.title);
  if (v) return a("seen", "existing_seen", v.title);
  if (mode === "check") return a("new", "looked_new");

  const blocked = await canAdd(userId);
  if (blocked) return blocked;
  const watch = `https://www.youtube.com/watch?v=${id}`;
  const meta = await getJson(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`);
  const title = typeof meta?.title === "string" ? meta.title.trim().slice(0, 300) : "";
  if (!title) return a("gone", "invalid"); // private, removed, or not embeddable
  const author = typeof meta.author_name === "string" ? meta.author_name.trim().slice(0, 120) : null;
  const authorUrl = https(meta.author_url, 300);
  // ilike = case-insensitive equal ("@KratomRealTalk" vs "@kratomrealtalk"); % and _ are escaped.
  const { data: tracked } = authorUrl
    ? await sb.from("external_communities").select("id").eq("category", "youtube").eq("is_active", true)
      .ilike("href", authorUrl.replace(/[\\%_]/g, (c) => `\\${c}`)).limit(1).maybeSingle()
    : { data: null };
  if (!tracked && !(await isKratom(watch, title, author))) return a("not_kratom", "not_kratom", title);

  const live = !!tracked; // a channel we already follow is trusted, like its own uploads
  const { error } = await sb.from("community_videos").insert({
    video_id: id, title, community_id: tracked?.id ?? null,
    channel_name: tracked ? null : (author ?? "YouTube"), channel_url: tracked ? null : authorUrl,
    published_at: new Date().toISOString(), topic: topicFor(title),
    moderation_status: live ? "approved" : "pending", submitted_by_user_id: userId,
  });
  if (error) return { outcome: "error_save", answer: { status: "error", message: "We couldn't save that video. Please try again." } };
  return live ? a("live", "video_added", title, `/videos?v=${id}`) : a("added", "video_added", title);
}

async function lookPodcast(sb: SupabaseClient, show: { host: "apple" | "spotify"; id: string }, mode: "check" | "share", userId: string): Promise<Out | null> {
  let found: { name: string; by: string | null; feed: string; view: string } | null = null;
  const pick = (r: Record<string, unknown> | undefined) => {
    const feed = https(r?.feedUrl, 500), view = https(r?.collectionViewUrl, 500);
    return feed && view && typeof r?.collectionName === "string"
      ? { name: r.collectionName.slice(0, 100), by: typeof r.artistName === "string" ? r.artistName : null, feed, view } : null;
  };
  if (show.host === "apple") found = pick((await getJson(`https://itunes.apple.com/lookup?entity=podcast&id=${show.id}`))?.results?.[0]);
  else {
    const name = (await getJson(`https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/show/${show.id}`)}`))?.title;
    if (typeof name === "string" && name.trim()) {
      const hits = (await getJson(`https://itunes.apple.com/search?media=podcast&limit=5&term=${encodeURIComponent(name.trim())}`))?.results ?? [];
      found = pick(hits.find((h: Record<string, unknown>) => String(h.collectionName).toLowerCase() === name.trim().toLowerCase()));
    }
  }
  if (!found) return null; // no feed to follow: the normal link path takes it

  const a = (state: MediaState, outcome: MediaOutcome): Out => ({ outcome, answer: { status: "media", media: "podcast", state, title: found!.name, href: state === "have" ? "/videos#podcasts" : null } });
  const pods = () => sb.from("external_communities").select("is_active").eq("category", "podcast");
  const [byFeed, byHref] = await Promise.all([pods().eq("feed_url", found.feed).limit(1), pods().eq("href", found.view).limit(1)]);
  const row = byFeed.data?.[0] ?? byHref.data?.[0];
  if (row) return row.is_active ? a("have", "podcast_existing") : a("pending", "existing_pending");
  if (mode === "check") return a("new", "looked_new");
  const blocked = await canAdd(userId);
  if (blocked) return blocked;
  if (!(await isKratom(found.view, found.name, found.by))) return a("not_kratom", "not_kratom");
  const { error } = await sb.from("external_communities").insert({
    category: "podcast", name: found.name, href: found.view, feed_url: found.feed, is_active: false, sort_order: 100,
    created_by: userId, description: "Suggested by a member through Share it.",
  });
  if (error) return { outcome: "error_save", answer: { status: "error", message: "We couldn't save that show. Please try again." } };
  return a("added", "podcast_added");
}
