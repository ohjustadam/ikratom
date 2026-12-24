"use server";

import { revalidatePath } from "next/cache";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { getAdminContext } from "@/modules/admin/actions";
import { requireMfaForMutation } from "@/modules/admin/mfa";
import { recordAdminAction } from "@/lib/audit";
import { checkRateLimit } from "@/lib/rate-limit";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Approve or take down a picture on a group post (migration 0372). Held ones
 * come from accounts under three days old. Admins only, not advocate leaders:
 * a group's posts are private to its members, and admins are the only staff
 * the database lets read them.
 */
export async function reviewGroupImage(input: { photoId: string; decision: "approve" | "remove" }) {
  const admin = await getAdminContext();
  if (!admin.ok) return { error: "Admins only." };
  const mfaErr = requireMfaForMutation(admin);
  if (mfaErr) return { error: mfaErr };
  if (!UUID_RE.test(input.photoId)) return { error: "Unknown image." };
  if (input.decision !== "approve" && input.decision !== "remove") return { error: "Unknown decision." };
  if (!(await checkRateLimit(`group:image-review:${admin.userId}`, 300, 3600))) {
    return { error: "Too many reviews this hour. Try again shortly." };
  }

  let q = createServiceRoleClient()
    .from("coalition_post_images")
    .update({
      status: input.decision === "approve" ? "active" : "removed",
      reviewed_by: admin.userId,
      reviewed_at: new Date().toISOString(),
    })
    .eq("photo_id", input.photoId);
  // Approving only ever releases a held image; it can't revive a removed one.
  if (input.decision === "approve") q = q.eq("status", "held");
  const { data, error } = await q.select("thread_id");
  if (error) return { error: error.message };
  if (!data || data.length === 0) return { error: "That image was already reviewed." };

  await recordAdminAction({
    action: input.decision === "approve" ? "group_image_approved" : "group_image_removed",
    details: { photo_id: input.photoId, group_thread_id: data[0].thread_id as string },
  });
  revalidatePath("/admin/forum");
  return { ok: true };
}
