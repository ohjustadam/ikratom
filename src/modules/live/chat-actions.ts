"use server";

import { createClient } from "@/lib/supabase/server";
import { assertNotReadOnly } from "@/lib/read-only-mode";
import { checkRateLimit } from "@/lib/rate-limit";
import { looksLikeLink } from "@/lib/moderation";
import { sellingIssue } from "@/lib/selling";
import { accountAgeHours } from "@/modules/auth/trust-tier";

/**
 * Watch-party chat on a hearing page (migration 0357). Writes go through the
 * USER's client, so RLS is what proves the member is signed in and the chat is
 * open; the checks here only return a readable error. No push per line: a busy
 * hearing would buzz every phone. Same guards as group chat (0291): no selling,
 * no links on a first-day account, 10 lines a minute and 300 a day.
 */

export type LiveChatMessage = { id: string; event_id: string; user_id: string; body: string; created_at: string };

const UUID_RE = /^[0-9a-f-]{36}$/i;
const MAX_BODY = 500;
const FLOOD_RE = /(.)\1{9,}/;
const NO_LINKS_HOURS = 24;

type Result = { ok: true } | { ok: false; error: string };

export async function postLiveChat(eventId: string, text: string): Promise<Result> {
  const ro = await assertNotReadOnly();
  if (ro) return { ok: false, error: ro };
  if (!UUID_RE.test(eventId)) return { ok: false, error: "Hearing not found." };
  const body = String(text ?? "").trim();
  if (!body) return { ok: false, error: "Message is empty." };
  if (body.length > MAX_BODY) return { ok: false, error: `Message is too long (${MAX_BODY} characters max).` };
  if (FLOOD_RE.test(body)) return { ok: false, error: "Looks like a stuck key. Message not sent." };
  const selling = sellingIssue(body);
  if (selling) return { ok: false, error: selling };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Sign in to chat." };

  if (accountAgeHours(user.created_at) < NO_LINKS_HOURS && looksLikeLink(body)) {
    return { ok: false, error: "Brand new accounts can't post links yet. Wait 24 hours." };
  }
  if (!(await checkRateLimit(`live:chat:${user.id}`, 10, 60))) {
    return { ok: false, error: "Slow down: 10 messages a minute." };
  }
  if (!(await checkRateLimit(`live:chat:day:${user.id}`, 300, 86_400))) {
    return { ok: false, error: "You've hit today's chat limit." };
  }

  const minuteAgo = new Date(Date.now() - 60_000).toISOString();
  const { data: dupes } = await supabase.from("live_event_messages").select("id")
    .eq("user_id", user.id).eq("body", body).gte("created_at", minuteAgo).limit(1);
  if ((dupes ?? []).length > 0) return { ok: false, error: "You just sent that." };

  // RLS refuses a line once the chat has closed (live_chat_open, 0357).
  const { error } = await supabase.from("live_event_messages").insert({ event_id: eventId, user_id: user.id, body });
  if (error) return { ok: false, error: "The chat for this hearing is closed." };
  return { ok: true };
}

/** Your own line, or anyone's for a site admin (RLS decides). */
export async function deleteLiveChat(id: string): Promise<Result> {
  if (!UUID_RE.test(id)) return { ok: false, error: "Not found." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Sign in." };
  // RLS turns a delete you may not make into a silent no-op, so count the rows.
  const { data, error } = await supabase.from("live_event_messages").delete().eq("id", id).select("id");
  if (error || !data?.length) return { ok: false, error: "You can't delete that message." };
  return { ok: true };
}
