import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

/**
 * Attach uploaded forum photos to a thread or reply (migration 0349). Runs
 * after the post is inserted. Service role on purpose: members have no write
 * on forum_post_images, so only photos the author OWNS, of kind 'forum', that
 * are not already on another post can be attached. A photo that fails those
 * checks is skipped, never an error, so the post itself still goes up.
 * Returns how many images were attached.
 */
export async function attachForumImages(input: {
  userId: string;
  threadId: string;
  postId: string | null;
  photoIds: string[];
  status: "active" | "held";
}): Promise<number> {
  if (input.photoIds.length === 0) return 0;
  const sr = createServiceRoleClient();
  const { data } = await sr
    .from("member_photos")
    .select("id")
    .in("id", input.photoIds)
    .eq("owner_id", input.userId)
    .eq("kind", "forum")
    .eq("status", "active");
  const owned = new Set(((data ?? []) as { id: string }[]).map((r) => r.id));
  const rows = input.photoIds
    .filter((id) => owned.has(id))
    .map((photoId, position) => ({
      photo_id: photoId,
      author_id: input.userId,
      thread_id: input.threadId,
      post_id: input.postId,
      position,
      status: input.status,
    }));
  if (rows.length === 0) return 0;
  // The unique index on photo_id makes a re-used photo a no-op, not a move.
  const { data: inserted } = await sr
    .from("forum_post_images")
    .upsert(rows, { onConflict: "photo_id", ignoreDuplicates: true })
    .select("id");
  return (inserted ?? []).length;
}
