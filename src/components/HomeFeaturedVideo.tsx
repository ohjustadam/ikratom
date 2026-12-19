import { unstable_cache } from "next/cache";
import Link from "@/components/Link";
import { createAnonClient } from "@/lib/supabase/anon";
import { FeaturedVideoPlayer } from "./FeaturedVideoPlayer";

type FeaturedVideo = { video_id: string; title: string; channel_name: string | null; feature_blurb: string; feature_href: string | null };

/**
 * The video the owner features on the home page (0361): the newest
 * community_videos row with featured = true and a blurb. It plays right here,
 * and the button opens our own write-up, not YouTube. One cached, cookieless
 * read shared by every visitor; nothing featured renders nothing.
 */
const getFeaturedVideo = unstable_cache(
  async (): Promise<FeaturedVideo | null> => {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) return null;
    const { data, error } = await createAnonClient()
      .from("community_videos")
      .select("video_id, title, channel_name, feature_blurb, feature_href")
      .eq("featured", true)
      .eq("moderation_status", "approved")
      .not("feature_blurb", "is", null)
      .order("published_at", { ascending: false })
      .limit(1);
    // Throw rather than cache "nothing featured" for a failed read.
    if (error) throw new Error(`featured video read failed: ${error.message}`);
    return (data?.[0] as FeaturedVideo | undefined) ?? null;
  },
  ["home-featured-video"],
  { revalidate: 900, tags: ["home-featured-video"] },
);

export async function HomeFeaturedVideo() {
  const v = await getFeaturedVideo().catch(() => null);
  if (!v) return null;
  const href = v.feature_href ?? `/videos?v=${v.video_id}`;

  return (
    <section aria-label="Featured video" className="mb-8 rounded-xl border-2 border-emerald-600 bg-gradient-to-br from-emerald-950/50 to-zinc-950 p-4 sm:p-5">
      <div className="grid gap-4 md:grid-cols-2 md:items-center">
        <FeaturedVideoPlayer id={v.video_id} title={v.title} />
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-emerald-300">▶ Featured video</p>
          <h2 className="mt-2 text-xl font-bold leading-tight text-zinc-50 sm:text-2xl">
            <Link href={href} className="hover:underline">{v.title}</Link>
          </h2>
          {v.channel_name && <p className="mt-1 text-xs text-zinc-400">Video by {v.channel_name}</p>}
          <p className="mt-3 text-base text-zinc-200">{v.feature_blurb}</p>
          <Link href={href} className="mt-4 inline-block rounded-md bg-emerald-500 px-4 py-2 text-sm font-bold text-zinc-950 hover:bg-emerald-400">
            Read our analysis →
          </Link>
        </div>
      </div>
    </section>
  );
}
