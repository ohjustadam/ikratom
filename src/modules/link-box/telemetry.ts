import "server-only";

import { createServiceRoleClient } from "@/lib/supabase/service-role";

/**
 * The link box's counter and debug log (migration 0345). Every answer the box
 * gives bumps one daily counter; errors and fallbacks also leave a log line.
 * The log keeps the outcome, the stage and the link's HOST only, never the
 * member or the full link. Best effort: telemetry never changes the answer.
 */
export type Outcome =
  | "invalid" | "signin" | "busy" | "ours"
  | "existing_story" | "existing_alert" | "existing_pending" | "existing_seen" | "existing_bill"
  | "looked_new" | "not_kratom" | "added" | "added_draft" | "shared_again" | "campaign_request"
  | "ai_fallback" | "error_save" | "error_read_only" | "error_unexpected"
  | "video_existing" | "video_added" | "podcast_existing" | "podcast_added";

export function hostOf(u: string | null | undefined): string | null {
  try { return u ? new URL(u).hostname.replace(/^www\./, "").slice(0, 120) : null; } catch { return null; }
}

/** `mode` is "look" (share sheet, nothing written) or "share" (the button). */
export async function bump(outcome: Outcome, mode: "look" | "share", log?: { stage?: string; detail?: string; url?: string | null }) {
  try {
    await createServiceRoleClient().rpc("link_box_bump", {
      p_outcome: `${mode}_${outcome}`.slice(0, 40),
      p_stage: log?.stage ?? null,
      p_detail: log?.detail ? log.detail.slice(0, 300) : null,
      p_host: hostOf(log?.url),
    });
  } catch { /* a counter must never cost the member their answer */ }
}
