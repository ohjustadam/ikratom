"use server";

import { revalidatePath } from "next/cache";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { getCreatorContext } from "@/modules/admin/actions";
import { requireMfaForMutation } from "@/modules/admin/mfa";
import { recordAdminAction } from "@/lib/audit";
import { checkRateLimit } from "@/lib/rate-limit";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Approve or remove a forum image (migration 0349). Held images come from
 * accounts under three days old; a moderator lets each one through or takes it
 * down. Removing works on any image, not only held ones, so a bad image on an
 * older account's post can come down without removing the post's text.
 */
export async function reviewForumImage(input: { photoId: string; decision: "approve" | "remove" }) {
  const moderator = await getCreatorContext({ require: "moderate_forum" });
  if (!moderator.ok) return { error: "Moderators only." };
  const mfaErr = requireMfaForMutation(moderator);
  if (mfaErr) return { error: mfaErr };
  if (!UUID_RE.test(input.photoId)) return { error: "Unknown image." };
  if (input.decision !== "approve" && input.decision !== "remove") return { error: "Unknown decision." };
  if (!(await checkRateLimit(`forum:image-review:${moderator.userId}`, 300, 3600))) {
    return { error: "Too many reviews this hour. Try again shortly." };
  }

  const sr = createServiceRoleClient();
  let q = sr
    .from("forum_post_images")
    .update({
      status: input.decision === "approve" ? "active" : "removed",
      reviewed_by: moderator.userId,
      reviewed_at: new Date().toISOString(),
    })
    .eq("photo_id", input.photoId);
  // Approving only ever releases a held image; it can't revive a removed one.
  if (input.decision === "approve") q = q.eq("status", "held");
  const { data, error } = await q.select("thread_id");
  if (error) return { error: error.message };
  if (!data || data.length === 0) return { error: "That image was already reviewed." };

  await recordAdminAction({
    action: input.decision === "approve" ? "forum_image_approved" : "forum_image_removed",
    targetType: "thread",
    targetId: (data[0] as { thread_id: string }).thread_id,
    details: { photo_id: input.photoId },
  });
  revalidatePath("/admin/forum");
  return { ok: true };
}
