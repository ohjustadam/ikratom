import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { AlertHit } from "@/lib/link-box";

/**
 * Co-sharers (migration 0345). When a member shares a link someone already
 * sent in, they are recorded against that tip: they get the same "it's live" or
 * "not added" notice when a moderator decides (the link_box_notify_decision
 * trigger), and a campaign request counts once per member. One row per member
 * per tip, so the table can never grow faster than the look limit allows.
 */
export async function joinPending(
  sb: SupabaseClient, a: AlertHit, userId: string, campaignRequested: boolean, note: string | null,
): Promise<boolean> {
  // The original submitter sharing it again only adds their request.
  if (a.submitted_by_user_id === userId) {
    if (campaignRequested) {
      await sb.from("policy_alerts").update({ campaign_requested: true, ...(note ? { member_note: note } : {}) })
        .eq("id", a.id).eq("moderation_status", "pending");
    }
    return false;
  }
  const { error } = await sb.from("link_box_sharers").upsert(
    { alert_id: a.id, user_id: userId, campaign_requested: campaignRequested, note },
    { onConflict: "alert_id,user_id" },
  );
  return !error;
}

/** A campaign request on an alert that is already live: counted, never re-notified. */
export async function recordRequestOnLive(sb: SupabaseClient, alertId: string, userId: string, note: string | null): Promise<void> {
  await sb.from("link_box_sharers").upsert(
    { alert_id: alertId, user_id: userId, campaign_requested: true, note, notified_at: new Date().toISOString() },
    { onConflict: "alert_id,user_id" },
  );
}
