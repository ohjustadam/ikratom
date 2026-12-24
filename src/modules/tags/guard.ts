import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { addedTags, parseTags, MAX_GROUP_TAGS, type TagWord } from "@/lib/mentions";
import { groupTagState, isSiteOwner } from "./audience";

/**
 * The two reasons a post with tags is turned back. Every post action calls this
 * before saving, whatever the text box already checked, because a request can
 * come from anywhere. Returns the sentence to show, or null to go ahead.
 *
 *   1. A member tags their own PRIVATE group where people outside it can read.
 *      The tag would tell them the group exists.
 *   2. The owner uses a crowd word without having seen how many people it
 *      reaches. Anyone else's "@everyone" is just a word, so it passes.
 */
export async function tagProblem(input: {
  userId: string;
  text: string;
  placeGroupId: string | null;
  confirmedWords?: unknown;
  previousText?: string;
}): Promise<string | null> {
  if (!input.text.includes("@")) return null;
  const tags = input.previousText === undefined ? parseTags(input.text) : addedTags(input.previousText, input.text);
  if (tags.groups.length === 0 && tags.words.length === 0) return null;
  const admin = createServiceRoleClient();
  for (const slug of tags.groups.slice(0, MAX_GROUP_TAGS)) {
    const { state } = await groupTagState(admin, slug, { userId: input.userId, placeGroupId: input.placeGroupId });
    if (state === "private") return `@group/${slug} is a private group. Tagging it here would show people outside it that it exists.`;
  }
  const waiting = tags.words.filter((w) => !cleanWords(input.confirmedWords).includes(w));
  if (waiting.length > 0 && (await isSiteOwner(admin, input.userId))) {
    return `Not posted yet. Press the button again to see how many people @${waiting[0]} reaches.`;
  }
  return null;
}

/** Keep only real crowd words from whatever the browser sent. */
export function cleanWords(v: unknown): TagWord[] {
  return Array.isArray(v) ? parseTags(v.filter((w) => typeof w === "string").slice(0, 5).map((w) => `@${w}`).join(" ")).words : [];
}
