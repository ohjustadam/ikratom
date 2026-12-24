import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { signedMemberPhotoUrl } from "@/lib/media-store";
import { publicHandle } from "@/lib/public-handle";
import { HeldImageActions } from "./HeldImageActions";

type Row = {
  photo_id: string;
  thread_id: string;
  post_id: string | null;
  author_id: string;
  group: { slug: string; name: string } | null;
  photo: { r2_key: string; content_type: string } | null;
};

/**
 * Pictures on group posts from accounts under three days old (migration 0372),
 * waiting for an admin. The page renders this for admins only: a group's posts
 * are private, so an advocate leader who moderates the forum doesn't see them,
 * and the group's name shows only here.
 */
export async function HeldGroupImages() {
  const sr = createServiceRoleClient();
  const { data } = await sr
    .from("coalition_post_images")
    .select("photo_id, thread_id, post_id, author_id, group:coalitions(slug, name), photo:member_photos(r2_key, content_type)")
    .eq("status", "held")
    .order("created_at", { ascending: true })
    .limit(40);
  const rows = (data ?? []) as unknown as Row[];
  if (rows.length === 0) return null;

  const { data: authors } = await sr.rpc("get_public_profiles", { p_ids: [...new Set(rows.map((r) => r.author_id))] });
  const handle = new Map(((authors ?? []) as { id: string; username: string | null }[]).map((a) => [a.id, publicHandle(a)]));
  const urls = await Promise.all(
    rows.map((r) => (r.photo ? signedMemberPhotoUrl(r.photo.r2_key, r.photo.content_type).catch(() => null) : null)),
  );

  return (
    <section className="mb-8 mt-8">
      <h2 className="mb-1 text-lg font-semibold">Group images waiting for review ({rows.length})</h2>
      <p className="mb-3 text-xs text-zinc-500">From accounts under three days old. The group doesn&apos;t see them until you approve.</p>
      <ul className="grid gap-3 sm:grid-cols-2">
        {rows.map((r, i) => (
          <li key={r.photo_id} className="rounded-lg border border-amber-700/40 bg-amber-950/10 p-3 text-xs">
            {urls[i] ? (
              <a href={urls[i]!} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={urls[i]!} alt="Held group image" className="max-h-64 w-auto max-w-full rounded border border-zinc-800" />
              </a>
            ) : (
              <p className="text-zinc-500">Image storage unavailable.</p>
            )}
            <p className="mt-2 text-zinc-400">
              {handle.get(r.author_id) ?? "A member"} in{" "}
              <a href={`/coalitions/${r.group?.slug ?? ""}/t/${r.thread_id}${r.post_id ? `#post-${r.post_id}` : ""}`} className="text-emerald-400 hover:underline">
                {r.group?.name ?? "a group"}
              </a>
              {r.post_id ? " (reply)" : ""}
            </p>
            <HeldImageActions photoId={r.photo_id} from="group" />
          </li>
        ))}
      </ul>
    </section>
  );
}
