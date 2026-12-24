"use server";

import { createClient } from "@/lib/supabase/server";
import { assertNotReadOnly } from "@/lib/read-only-mode";
import { checkRateLimit } from "@/lib/rate-limit";
import { looksLikeLink } from "@/lib/moderation";
import { sellingIssue } from "@/lib/selling";
import { accountAgeHours } from "@/modules/auth/trust-tier";
import { hasTags, parseTags } from "@/lib/mentions";
import { cleanWords, tagProblem } from "@/modules/tags/guard";
import { notifyGroupChatMentions } from "@/modules/chat/mentions";

/**
 * Live group chat (migration 0291, B4 e). Writes go through the USER's
 * client, so RLS is what proves membership; the checks here only return a
 * readable error. No push per message: a busy chat would buzz every phone in
 * the group, so chat is pull-only (the board and events still notify). The
 * one exception is an @mention, which notifies that member (2026-11-17).
 *
 * Throttle: 10 lines a minute and 300 a day per member, plus the Lounge's
 * stuck-key and double-send guards.
 */

export type GroupChatMessage = { id: string; coalition_id: string; user_id: string; body: string; created_at: string };

const UUID_RE = /^[0-9a-f-]{36}$/i;
const MAX_BODY = 500;
const FLOOD_RE = /(.)\1{9,}/;
const NO_LINKS_HOURS = 24;

type Result = { ok: true } | { ok: false; error: string };

export async function postGroupChat(coalitionId: string, text: string, confirmedWords?: string[]): Promise<Result> {
  const ro = await assertNotReadOnly();
  if (ro) return { ok: false, error: ro };
  if (!UUID_RE.test(coalitionId)) return { ok: false, error: "Group not found." };
  const body = String(text ?? "").trim();
  if (!body) return { ok: false, error: "Message is empty." };
  if (body.length > MAX_BODY) return { ok: false, error: `Message is too long (${MAX_BODY} characters max).` };
  if (FLOOD_RE.test(body)) return { ok: false, error: "Looks like a stuck key. Message not sent." };
  const selling = sellingIssue(body);
  if (selling) return { ok: false, error: selling };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Sign in to chat." };

  // The Lounge's first-day rule. After that a group's links stay open, because
  // a meeting link is half of what a group chat is for: organizers can delete a
  // line and members can report one.
  if (accountAgeHours(user.created_at) < NO_LINKS_HOURS && looksLikeLink(body)) {
    return { ok: false, error: "Brand new accounts can't post links yet. Wait 24 hours." };
  }

  if (!(await checkRateLimit(`coalition:chat:${user.id}`, 10, 60))) {
    return { ok: false, error: "Slow down: 10 messages a minute." };
  }
  if (!(await checkRateLimit(`coalition:chat:day:${user.id}`, 300, 86_400))) {
    return { ok: false, error: "You've hit today's chat limit. Start a discussion on the board instead." };
  }

  const tagIssue = await tagProblem({ userId: user.id, text: body, placeGroupId: coalitionId, confirmedWords });
  if (tagIssue) return { ok: false, error: tagIssue };

  const minuteAgo = new Date(Date.now() - 60_000).toISOString();
  const { data: dupes } = await supabase.from("coalition_chat_messages").select("id")
    .eq("user_id", user.id).eq("body", body).gte("created_at", minuteAgo).limit(1);
  if ((dupes ?? []).length > 0) return { ok: false, error: "You just sent that." };

  // RLS refuses anyone who isn't in the group.
  const { error } = await supabase.from("coalition_chat_messages")
    .insert({ coalition_id: coalitionId, user_id: user.id, body });
  if (error) return { ok: false, error: "Only members of this group can chat here." };

  // Tags alert people once the line is posted, as in the Lounge: the inbox row
  // goes first and the regular push sweep covers a slow push.
  if (hasTags(parseTags(body))) {
    try {
      const { data: me } = await supabase.from("profiles").select("username").eq("id", user.id).maybeSingle();
      await notifyGroupChatMentions({
        senderId: user.id, senderUsername: me?.username ?? null, coalitionId, body, confirmedWords: cleanWords(confirmedWords),
      });
    } catch (e) {
      console.error("group chat mention notify failed:", e instanceof Error ? e.message : e);
    }
  }
  return { ok: true };
}

/** Your own line, or anyone's for the group's organizers (RLS decides). */
export async function deleteGroupChat(id: string): Promise<Result> {
  if (!UUID_RE.test(id)) return { ok: false, error: "Not found." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Sign in." };
  // RLS turns a delete you may not make into a silent no-op, so count the rows.
  const { data, error } = await supabase.from("coalition_chat_messages").delete().eq("id", id).select("id");
  if (error || !data?.length) return { ok: false, error: "You can't delete that message." };
  return { ok: true };
}
