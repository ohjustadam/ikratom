import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { parsePhotoIds } from "@/lib/forum-images";

/**
 * Pictures on group posts (migration 0372), the same way the forum does them
 * (src/modules/forum/images.ts). Up to six per post. Members have no write on
 * coalition_post_images, so a picture gets onto a post only through here. Who
 * may look at one is decided by the database (get_media_object): the group's
 * members, while the post is up and the picture isn't held or taken down.
 */

/** Of the ids a form sent, the ones this member uploaded for a group post. Order kept, six at most. */
export async function ownGroupPhotos(supabase: SupabaseClient, userId: string, photoIds: unknown): Promise<string[]> {
  const ids = parsePhotoIds(Array.isArray(photoIds) ? photoIds : []);
  if (ids.length === 0) return [];
  const { data } = await supabase
    .from("member_photos").select("id")
    .in("id", ids).eq("owner_id", userId).eq("kind", "group").eq("status", "active");
  const own = new Set((data ?? []).map((r) => r.id as string));
  return ids.filter((id) => own.has(id));
}

/** Returns how many pictures were attached. A picture already on another post is skipped, never moved. */
export async function attachGroupImages(input: {
  userId: string;
  coalitionId: string;
  threadId: string;
  postId: string | null;
  /** From ownGroupPhotos: ownership is already checked. */
  photoIds: string[];
  status: "active" | "held";
}): Promise<number> {
  if (input.photoIds.length === 0) return 0;
  const { data, error } = await createServiceRoleClient()
    .from("coalition_post_images")
    .upsert(input.photoIds.map((photo_id, position) => ({
      photo_id, position,
      author_id: input.userId,
      coalition_id: input.coalitionId,
      thread_id: input.threadId,
      post_id: input.postId,
      status: input.status,
    })), { onConflict: "photo_id", ignoreDuplicates: true })
    .select("id");
  if (error) console.error("group pictures: attach failed", error.message);
  return (data ?? []).length;
}
