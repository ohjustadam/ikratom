/** Plain words for the link box's counters and self-check (Share it health page). */
const WORDS: Record<string, string> = {
  invalid: "Not a link",
  signin: "Asked to sign in",
  busy: "Hit the hourly limit",
  ours: "Was already an iKratom page",
  existing_story: "We had the story",
  existing_alert: "We had the alert",
  existing_pending: "Already waiting for review",
  existing_seen: "Looked at before, not added",
  existing_bill: "We had the bill",
  looked_new: "New link, looked at only",
  not_kratom: "Not about kratom",
  added: "New link sent in",
  added_draft: "New link sent in, with a campaign draft",
  shared_again: "Shared again by another member",
  campaign_request: "Campaign requested",
  ai_fallback: "AI was slow, keywords used",
  error_save: "Could not save",
  error_read_only: "Site in read-only mode",
  error_unexpected: "Unexpected error",
  video_existing: "We had the video",
  video_added: "New video sent in",
  podcast_existing: "We follow the podcast",
  podcast_added: "New podcast suggested",
};

/** "share_existing_story" -> "We had the story (Share it button)". */
export function outcomeWords(outcome: string): string {
  const [mode, ...rest] = outcome.split("_");
  const key = rest.join("_");
  const where = mode === "look" ? "share sheet" : mode === "share" ? "Share it button" : null;
  return where && WORDS[key] ? `${WORDS[key]} (${where})` : WORDS[outcome] ?? outcome;
}

export function healthChecks(h: Record<string, unknown> | null): { label: string; ok: boolean }[] {
  if (!h) return [{ label: "The self-check could not be read", ok: false }];
  const oldest = Number(h.oldest_pending_hours ?? 0);
  const kb = Math.round(Number(h.bytes ?? 0) / 1024);
  return [
    { label: "Members can send in links (permission and rule in place)", ok: h.insert_grant_ok === true && h.insert_policy_ok === true },
    { label: "Members are told when their link is decided", ok: h.trigger_ok === true },
    { label: `No member missed an outcome notice (${Number(h.missed_notices ?? 0)} missed)`, ok: Number(h.missed_notices ?? 0) === 0 },
    { label: `${Number(h.pending_tips ?? 0)} member links waiting for review${oldest ? `, oldest ${oldest} hours` : ""}`, ok: oldest <= 72 },
    { label: `${Number(h.campaign_requests_open ?? 0)} campaign requests waiting`, ok: true },
    { label: `Storage used by the link box: ${kb} KB (log ${Number(h.log_rows ?? 0)} rows)`, ok: kb < 20_000 },
  ];
}
