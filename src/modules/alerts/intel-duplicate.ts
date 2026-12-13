// PLAIN module (not "use server"): helpers for the intel approve path.
//
// policy_alerts allows ONE approved row per duplicate key
// (ux_policy_alerts_dedupe_approved, migration 0079). Approving a second copy of
// a published story fails with Postgres 23505, which the intel queue used to
// show as "duplicate key value violates unique constraint ..." with no way
// forward (owner, 2026-12-12: the queues "error a lot"). The copy is closed as a
// duplicate instead, which is what a person would do with it.

import type { SupabaseClient } from "@supabase/supabase-js";
import { recordAdminAction } from "@/lib/audit";
import { US_STATE_CODES } from "@/lib/state-names";

const DUP_INDEX = "ux_policy_alerts_dedupe_approved";

/** A place an alert can be tagged with: a state code or FED. */
export function isAlertPlace(v: string): boolean {
  return v === "FED" || US_STATE_CODES.includes(v);
}

/** True when an update failed because the same story is already approved. */
export function isDuplicatePublished(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  return String(err.message ?? "").includes(DUP_INDEX);
}

export type ClosedAsDuplicate = { ok: true; closedAsDuplicate: true; message: string };

/** Reject a pending alert as a copy of a published one, naming the published one when it can. */
export async function closeAsDuplicate(
  supabase: SupabaseClient,
  alertId: string,
  userId: string,
): Promise<ClosedAsDuplicate | { error: string }> {
  const { data: row } = await supabase.from("policy_alerts").select("dedupe_key").eq("id", alertId).maybeSingle();
  let twin: { id: string; title: string } | null = null;
  if (row?.dedupe_key) {
    const { data } = await supabase
      .from("policy_alerts")
      .select("id, title")
      .eq("dedupe_key", row.dedupe_key)
      .eq("moderation_status", "approved")
      .limit(1);
    twin = data?.[0] ?? null;
  }
  const note = twin
    ? `Duplicate: already published as "${twin.title.slice(0, 160)}"`
    : "Duplicate: this story is already published";
  const { data: done, error } = await supabase
    .from("policy_alerts")
    .update({ moderation_status: "rejected", moderation_note: note, moderated_by: userId, moderated_at: new Date().toISOString() })
    .eq("id", alertId)
    .eq("moderation_status", "pending")
    .select("id");
  if (error) return { error: error.message };
  if (!done?.length) return { error: "This alert isn't pending review — it was already approved or rejected." };
  await recordAdminAction({
    action: "intel_tip_rejected",
    targetType: "policy_alert",
    targetId: alertId,
    details: { note, duplicate_of: twin?.id ?? null, via: "approve-found-duplicate" },
  });
  return { ok: true, closedAsDuplicate: true, message: "Already published, so this copy was closed as a duplicate." };
}
