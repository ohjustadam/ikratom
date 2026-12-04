"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getAdminContext } from "@/modules/admin/actions";
import { requireMfaForMutation } from "@/modules/admin/mfa";
import { recordAdminAction } from "@/lib/audit";

/**
 * Admin writes for the video and podcast library (video library v2, 0346).
 * Each re-checks admin + 2FA server-side and writes the audit log. The member
 * who suggested a video is told the outcome by a database trigger
 * (video_suggestion_notify), so no path here can skip the notice.
 */
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const TOPICS = ["hearings", "news", "science", "stories", "interviews", "education", "promo", "other"];
type Result = { ok: true } | { error: string };

async function guard(): Promise<{ error: string } | { error?: undefined; userId: string }> {
  const ctx = await getAdminContext({ require: "edit_site_content" });
  if (!ctx.ok) return { error: "Admin only." };
  const mfaErr = requireMfaForMutation(ctx);
  if (mfaErr) return { error: mfaErr };
  return { userId: ctx.userId };
}

function done() {
  revalidatePath("/videos");
  revalidatePath("/admin/videos");
}

/** Approve or reject a member's suggestion; "follow" also tracks its channel from now on. */
export async function reviewVideo(input: { id: string; decision: "approve" | "reject"; follow?: boolean }): Promise<Result> {
  const g = await guard();
  if (g.error !== undefined) return { error: g.error };
  if (!VIDEO_ID.test(input.id) || !["approve", "reject"].includes(input.decision)) return { error: "Bad request." };
  const sb = await createClient();
  const { data: v } = await sb.from("community_videos").select("video_id, channel_name, channel_url, community_id")
    .eq("video_id", input.id).eq("moderation_status", "pending").maybeSingle();
  if (!v) return { error: "That video is no longer waiting." };

  let communityId: string | null = v.community_id;
  if (input.decision === "approve" && input.follow && !communityId && v.channel_url && v.channel_name) {
    const { data: existing } = await sb.from("external_communities").select("id").eq("href", v.channel_url).maybeSingle();
    if (existing) communityId = existing.id;
    else {
      const { data: row, error } = await sb.from("external_communities").insert({
        category: "youtube", name: v.channel_name.slice(0, 100), href: v.channel_url, is_active: true,
        sort_order: 100, created_by: g.userId, description: "Added from a member's Share it suggestion.",
      }).select("id").single();
      if (error) return { error: error.message };
      communityId = row.id;
    }
  }
  const { error } = await sb.from("community_videos")
    .update({ moderation_status: input.decision === "approve" ? "approved" : "rejected", community_id: communityId })
    .eq("video_id", input.id);
  if (error) return { error: error.message };
  await recordAdminAction({
    action: `community_video.${input.decision}`, targetType: "community_video", targetId: input.id,
    details: { followed_channel: communityId && communityId !== v.community_id ? communityId : null },
  });
  done();
  return { ok: true };
}

/** Feature, hide, or re-topic one video. */
export async function setVideoFlags(input: { id: string; featured?: boolean; hidden?: boolean; topic?: string }): Promise<Result> {
  const g = await guard();
  if (g.error !== undefined) return { error: g.error };
  if (!VIDEO_ID.test(input.id)) return { error: "Bad request." };
  const patch: Record<string, unknown> = {};
  if (typeof input.featured === "boolean") patch.featured = input.featured;
  if (typeof input.hidden === "boolean") patch.hidden = input.hidden;
  if (input.topic !== undefined) {
    if (!TOPICS.includes(input.topic)) return { error: "Unknown topic." };
    patch.topic = input.topic;
  }
  if (!Object.keys(patch).length) return { ok: true };
  const sb = await createClient();
  const { error } = await sb.from("community_videos").update(patch).eq("video_id", input.id);
  if (error) return { error: error.message };
  await recordAdminAction({ action: "community_video.update", targetType: "community_video", targetId: input.id, details: patch });
  done();
  return { ok: true };
}

/** Follow a podcast by its RSS feed: a new row, or switch a suggested one on. */
export async function followPodcast(input: { name: string; feedUrl: string; href: string }): Promise<Result> {
  const g = await guard();
  if (g.error !== undefined) return { error: g.error };
  const name = String(input.name ?? "").trim().slice(0, 100);
  const feedUrl = String(input.feedUrl ?? "").trim();
  const href = String(input.href ?? "").trim();
  if (name.length < 2 || !/^https:\/\/\S{4,490}$/.test(feedUrl) || !/^https:\/\/\S{4,490}$/.test(href)) return { error: "Bad request." };
  const sb = await createClient();
  const { data: existing } = await sb.from("external_communities").select("id").eq("feed_url", feedUrl).maybeSingle();
  const { data, error } = existing
    ? await sb.from("external_communities").update({ is_active: true }).eq("id", existing.id).select("id").single()
    : await sb.from("external_communities").insert({
        category: "podcast", name, href, feed_url: feedUrl, is_active: true, sort_order: 100, created_by: g.userId,
      }).select("id").single();
  if (error) return { error: error.message };
  await recordAdminAction({ action: "external_community.follow_podcast", targetType: "external_community", targetId: data.id, details: { name, feedUrl } });
  done();
  revalidatePath("/communities");
  return { ok: true };
}
