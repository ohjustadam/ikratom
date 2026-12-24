import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { hasTags, parseTags, type TagWord } from "@/lib/mentions";
import { stripChatFormat } from "@/lib/chat-format";
import { notifyTags } from "@/modules/tags/notify";

/**
 * Alerts for a chat line's tags: the Lounge (owner ask 2026-10-28) and group
 * chat (2026-11-17). The rules, limits and block checks live in
 * src/modules/tags/notify.ts, shared with forum and group posts; this file only
 * says where the line was written and where the alert should open.
 */
type ChatLine = {
  senderId: string;
  senderUsername: string | null;
  body: string;
  /** The owner's crowd words, already shown with their numbers and agreed to. */
  confirmedWords?: TagWord[];
};

export async function notifyLoungeMentions(input: ChatLine & { messageId: string }): Promise<number> {
  const told = await notifyTags({
    sender: { id: input.senderId, username: input.senderUsername },
    text: input.body,
    // The Lounge supports **bold** and *italic*; a notification shows words.
    snippet: stripChatFormat(input.body),
    where: "the Lounge",
    link: `/?lounge=${input.messageId}`,
    confirmedWords: input.confirmedWords,
  });
  return told.size;
}

export async function notifyGroupChatMentions(input: ChatLine & { coalitionId: string }): Promise<number> {
  if (!hasTags(parseTags(input.body)) || !input.senderUsername) return 0;
  const { data: group } = await createServiceRoleClient()
    .from("coalitions").select("slug, name").eq("id", input.coalitionId).maybeSingle();
  if (!group) return 0;
  const told = await notifyTags({
    sender: { id: input.senderId, username: input.senderUsername },
    text: input.body,
    where: `${group.name} chat`,
    link: `/coalitions/${group.slug}/chat`,
    group: { id: input.coalitionId, name: group.name },
    confirmedWords: input.confirmedWords,
  });
  return told.size;
}
