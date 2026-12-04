import { createAnonClient } from "@/lib/supabase/anon";

/**
 * Public reads for /videos (migrations 0260 + 0346). Anon client on purpose:
 * the page is identical for every visitor, so it can be ISR-cached and
 * edge-cached. Descriptions are NOT selected — the page doesn't show them, and
 * every byte here is Supabase egress on each revalidation (about 35 KB a
 * render at 150 videos + 24 episodes, 48 renders a day at most).
 */

export type VideoChannel = {
  id: string;
  name: string;
  href: string;
  description: string | null;
  youtube_channel_id: string | null;
};

export type CommunityVideo = {
  video_id: string;
  community_id: string | null;
  channel_name: string | null;
  channel_url: string | null;
  title: string;
  published_at: string;
  is_upcoming: boolean;
  scheduled_start_at: string | null;
  topic: string;
  featured: boolean;
};

export type PodcastShow = { id: string; name: string; href: string; description: string | null };

export type PodcastEpisode = {
  id: number;
  community_id: string;
  title: string;
  link: string | null;
  audio_url: string | null;
  published_at: string;
  duration_s: number | null;
  topic: string;
};

const VIDEO_COLS = "video_id, community_id, channel_name, channel_url, title, published_at, is_upcoming, scheduled_start_at, topic, featured";

/**
 * Channels and shows, plus videos split into "Live soon" (scheduled, starting
 * within the last 2h or later — soonest first), "Featured" (admin picks) and
 * "Latest" (newest uploads, channel filler left out).
 */
export async function loadVideoPage(limit = 150): Promise<{
  channels: VideoChannel[]; shows: PodcastShow[]; upcoming: CommunityVideo[]; featured: CommunityVideo[];
  latest: CommunityVideo[]; episodes: PodcastEpisode[];
}> {
  const sb = createAnonClient();
  const [ch, shows, vids, feat, eps] = await Promise.all([
    sb.from("external_communities")
      .select("id, name, href, description, youtube_channel_id")
      .eq("category", "youtube").eq("is_active", true)
      .order("sort_order", { ascending: true }),
    sb.from("external_communities")
      .select("id, name, href, description")
      .eq("category", "podcast").eq("is_active", true).not("feed_url", "is", null)
      .order("sort_order", { ascending: true }),
    sb.from("community_videos").select(VIDEO_COLS)
      .neq("topic", "promo")
      .order("published_at", { ascending: false })
      .limit(limit),
    sb.from("community_videos").select(VIDEO_COLS)
      .eq("featured", true)
      .order("published_at", { ascending: false })
      .limit(6),
    sb.from("podcast_episodes")
      .select("id, community_id, title, link, audio_url, published_at, duration_s, topic")
      .order("published_at", { ascending: false })
      .limit(24),
  ]);
  const videos = (vids.data ?? []) as CommunityVideo[];
  const cutoff = Date.now() - 2 * 3600_000;
  const isSoon = (v: CommunityVideo) => v.is_upcoming && !!v.scheduled_start_at && Date.parse(v.scheduled_start_at) > cutoff;
  return {
    channels: (ch.data ?? []) as VideoChannel[],
    shows: (shows.data ?? []) as PodcastShow[],
    upcoming: videos.filter(isSoon).sort((a, b) => Date.parse(a.scheduled_start_at!) - Date.parse(b.scheduled_start_at!)),
    featured: (feat.data ?? []) as CommunityVideo[],
    latest: videos.filter((v) => !isSoon(v)),
    episodes: (eps.data ?? []) as PodcastEpisode[],
  };
}

/** Subscribe link that opens YouTube's own confirm dialog on the real channel. */
export function subscribeUrl(c: Pick<VideoChannel, "href" | "youtube_channel_id">): string {
  return c.youtube_channel_id
    ? `https://www.youtube.com/channel/${c.youtube_channel_id}?sub_confirmation=1`
    : c.href;
}
