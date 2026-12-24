"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { checkRateLimit } from "@/lib/rate-limit";
import { moderateChatMessage } from "./moderate";
import { looksLikeLink, unapprovedLinks } from "@/lib/moderation";
import { sellingIssue } from "@/lib/selling";
import { hasTags, parseTags } from "@/lib/mentions";
import { cleanWords, tagProblem } from "@/modules/tags/guard";
import { notifyLoungeMentions } from "./mentions";
import { getAdminContext } from "@/modules/admin/actions";
import { requireMfaForMutation } from "@/modules/admin/mfa";
import { recordAdminAction } from "@/lib/audit";

/**
 * Lounge chat — global community room shown above the forum state list.
 *
 * Why a separate module from forum/: chat is intentionally ephemeral and
 * stateless ("here's what people said in the last hour"), forum threads
 * are persistent and indexable. Different UX, different mental model.
 *
 * Rate limit: 10 messages / 60s / user — chatty enough for real banter,
 * stops a bot or a user with a stuck-key keyboard from flooding the room.
 */

export type ChatMessage = {
  id: string;
  user_id: string;
  room: string;
  body: string;
  created_at: string;
};

const MAX_BODY = 500;
const ROOM_RE = /^[a-z0-9:_-]{1,32}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Repeated-character flood (10+ same char) — "aaaaaaaaaa", "!!!!!!!!!!!"
const FLOOD_RE = /(.)\1{9,}/;

const NEW_ACCOUNT_HOURS_TIGHT = 1;   // <1h: 2 msg/min, no URLs
const NEW_ACCOUNT_HOURS_SOFT = 24;   // <24h: still no URLs

export async function postChatMessage(input: { body: string; room?: string; confirmedWords?: string[] }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in to chat." };

  const room = (input.room ?? "lounge").trim();
  if (!ROOM_RE.test(room)) return { error: "Invalid room." };

  const body = (input.body ?? "").trim();
  if (body.length === 0) return { error: "Message is empty." };
  if (body.length > MAX_BODY) {
    return { error: `Message is too long (${MAX_BODY} char max).` };
  }

  // Anti-spam: keyboard-mash flood detection. Always-on, including for
  // older accounts — a real user rarely sends 10+ of the same char.
  if (FLOOD_RE.test(body)) {
    return { error: "Looks like a stuck key — message rejected as flood." };
  }
  const selling = sellingIssue(body);
  if (selling) return { error: selling };

  // Account-age gate: read profile created_at + admin/leader bypass + mute.
  // We deliberately do NOT trust the chat_messages RLS to enforce throttle;
  // RLS is on/off, but throttle is a graduated rule.
  const { data: profile } = await supabase
    .from("profiles")
    .select("is_admin, is_owner, is_advocate_leader, chat_muted_until, created_at, username")
    .eq("id", user.id)
    .single();
  const isPrivileged = !!(profile?.is_admin || profile?.is_owner || profile?.is_advocate_leader);

  // Mute check (RLS will also reject — this gives a clean error first).
  if (
    profile?.chat_muted_until &&
    new Date(profile.chat_muted_until).getTime() > Date.now()
  ) {
    return { error: "You are temporarily muted from the lounge." };
  }

  const accountAgeMs = profile?.created_at
    ? Date.now() - new Date(profile.created_at).getTime()
    : Number.POSITIVE_INFINITY;
  const accountHours = accountAgeMs / 3_600_000;

  // URL gate: accounts < 24h cannot post anything resembling a URL. Stops
  // the most common spam vector (signup → drop link). Privileged users
  // bypass.
  if (!isPrivileged && accountHours < NEW_ACCOUNT_HOURS_SOFT && looksLikeLink(body)) {
    return {
      error:
        "Brand new accounts can't post links yet. Wait 24 hours, or post your link in a forum thread.",
    };
  }

  // Rate limit: graduated. Privileged users get a generous cap; very new
  // accounts get a tighter one (so a stuck-finger newcomer doesn't get
  // permabanned by a few duplicates); everyone else the default.
  // 5/min for <1h accounts is enough for normal banter without making the
  // experience feel hostile to genuine new users.
  const limit = isPrivileged ? 30 : accountHours < NEW_ACCOUNT_HOURS_TIGHT ? 5 : 10;
  if (!(await checkRateLimit(`chat:user:${user.id}`, limit, 60))) {
    return { error: `Slow down — ${limit} messages a minute.` };
  }

  const tagIssue = await tagProblem({ userId: user.id, text: body, placeGroupId: null, confirmedWords: input.confirmedWords });
  if (tagIssue) return { error: tagIssue };

  // Duplicate detection: same body from same user inside last 60s. Catches
  // copy-paste spam and "double-tap send" without re-flagging genuine
  // re-sends after a minute.
  const sixtySecAgo = new Date(Date.now() - 60_000).toISOString();
  const { data: dupes } = await supabase
    .from("chat_messages")
    .select("id")
    .eq("user_id", user.id)
    .eq("body", body)
    .gte("created_at", sixtySecAgo)
    .limit(1);
  if ((dupes ?? []).length > 0) {
    return { error: "You just sent that — wait a minute before repeating." };
  }

  // A link outside the trusted list waits for a moderator, as it does on the
  // forum, because the Lounge is where a shop would drop one. After the rate
  // limit, so a spammer can't fill the queue. Unlike the abuse hold below this
  // fails closed: an unreviewed link is the one thing this exists to stop.
  if (!isPrivileged) {
    const links = unapprovedLinks(body);
    if (links.length > 0) {
      const { error: holdErr } = await createServiceRoleClient().from("chat_moderation_queue").insert({
        user_id: user.id,
        room,
        body,
        category: "link",
        reason: `Link to ${links[0]}`.slice(0, 200),
      });
      if (holdErr) {
        console.error("chat link hold failed:", holdErr.message);
        return { error: "That link couldn't be sent. Try again in a moment." };
      }
      return { ok: true as const, held: true as const };
    }
  }

  // AI abuse moderation (D4) — non-privileged users only. Screen BEFORE insert
  // so a confidently-abusive message never lands in chat_messages / broadcasts
  // over realtime; it's diverted to the admin hold queue instead. Fail-open:
  // anything clean, low-confidence, or unscreenable posts normally (see
  // moderate.ts). ABUSE only — political/anti-kratom viewpoints are never held.
  if (!isPrivileged) {
    const verdict = await moderateChatMessage(body);
    if (verdict.flagged) {
      const admin = createServiceRoleClient();
      const { error: holdErr } = await admin.from("chat_moderation_queue").insert({
        user_id: user.id,
        room,
        body,
        category: verdict.category,
        reason: verdict.reason,
        ai_confidence: verdict.confidence,
      });
      // Only "hold" the message if we actually persisted it to the review
      // queue. If the queue insert fails, FAIL OPEN — post it normally rather
      // than silently dropping the user's message into a void no admin can see.
      if (!holdErr) return { ok: true as const, held: true as const };
      console.error("chat hold-queue insert failed, posting normally:", holdErr.message);
    }
  }

  const { error, data } = await supabase
    .from("chat_messages")
    .insert({ user_id: user.id, room, body })
    .select("id, user_id, room, body, created_at")
    .single();
  if (error) return { error: error.message };

  // Tags alert people only once the message is actually posted (never for a
  // held one). tags/notify.ts caps how long a slow push can hold this up; the
  // inbox row is written first and the regular sweep covers a missed push.
  if (room === "lounge" && hasTags(parseTags(body))) {
    try {
      await notifyLoungeMentions({
        senderId: user.id,
        senderUsername: profile?.username ?? null,
        messageId: (data as ChatMessage).id,
        body,
        confirmedWords: cleanWords(input.confirmedWords),
      });
    } catch (e) {
      console.error("lounge mention notify failed:", e instanceof Error ? e.message : e);
    }
  }
  return { ok: true, message: data as ChatMessage };
}

export async function deleteChatMessage(id: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in." };
  if (!UUID_RE.test(id)) return { error: "Message not found." };

  // Deleting your own message needs nothing more. Deleting someone else's is a
  // moderator action, so it gets the same check as every other admin write:
  // moderate_lounge plus 2FA. RLS (own message OR admin) still backs both.
  const { data: row } = await supabase.from("chat_messages").select("user_id").eq("id", id).maybeSingle();
  if (!row) return { error: "Message not found." };
  const moderating = row.user_id !== user.id;
  if (moderating) {
    const ctx = await getAdminContext({ require: "moderate_lounge" });
    if (!ctx.ok) return { error: "You can only delete your own messages." };
    const mfaErr = requireMfaForMutation(ctx);
    if (mfaErr) return { error: mfaErr };
  }

  const { error } = await supabase.from("chat_messages").delete().eq("id", id);
  if (error) return { error: error.message };
  if (moderating) {
    await recordAdminAction({ action: "mod.chat_delete", details: { message_id: id, author: row.user_id } });
  }
  revalidatePath("/forum");
  return { ok: true };
}

/**
 * Initial message load for SSR. Returns most recent N msgs in room, oldest
 * first so the client can append realtime arrivals at the bottom.
 */
export async function loadInitialChat(room = "lounge", limit = 30) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("chat_messages")
    .select("id, user_id, room, body, created_at")
    .eq("room", room)
    .order("created_at", { ascending: false })
    .limit(limit);
  return ((data ?? []) as ChatMessage[]).reverse();
}
