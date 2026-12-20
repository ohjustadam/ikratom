/**
 * Where a member's own reminder takes them when they tap it.
 *
 * A letter's page is found by its slug. Until 2026-12-19 reminders linked to
 * the letter's id, so every letter reminder opened "not found". `slugs` maps
 * campaign id to slug; a letter that is gone falls back to the list of letters.
 *
 * @param {{ target_kind: string, target_id: string | null }} reminder
 * @param {Map<string, string>} slugs
 */
export function reminderLink(reminder, slugs = new Map()) {
  const id = reminder.target_id;
  if (!id) return "/reminders";
  switch (reminder.target_kind) {
    case "bill": return `/bills/${id}`;
    case "meeting": return `/meetings/${id}`;
    case "campaign": return slugs.has(id) ? `/campaigns/${slugs.get(id)}` : "/campaigns";
    case "legislator": return `/legislators/${id}/briefing`;
    case "news_item": return `/news/${id}`;
    default: return "/reminders";
  }
}
