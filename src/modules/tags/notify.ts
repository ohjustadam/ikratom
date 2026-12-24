import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { checkRateLimit } from "@/lib/rate-limit";
import { recordAdminAction } from "@/lib/audit";
import {
  addedTags, hasTags, parseTags,
  MAX_FORUM_LINKS, MAX_GROUP_TAGS, MAX_MENTIONS_PER_MESSAGE,
  type ForumRef, type TagWord,
} from "@/lib/mentions";
import { fanoutPushNotifications } from "@/modules/notifications/push-fanout";
import { blockedWith, crowdIds, groupMemberIds, groupTagKey, groupTagState, isSiteOwner, GROUP_TAG_WINDOW } from "./audience";

/**
 * Alert the people a post tags. The one place that does it, for the Lounge,
 * group chat, forum posts and group posts.
 *
 * Every alert is an ordinary `notifications` row: it shows in the inbox and
 * bell count at once, rides the email digest, and is pushed through the shared
 * fan-out, so opt-outs, Do Not Disturb, quiet hours and digest cadence hold.
 * Only the 2-hour batching interval is skipped, because a tag is one person
 * talking to another.
 *
 *   @name             kind 'mention'
 *   a forum post link kind 'mention', to that post's author only
 *   @group/slug       kind 'coalition_tag', to a group the sender belongs to,
 *                     once a day per member per group
 *   @everyone etc.    the site owner only, read from the database each time.
 *                     'site_tag', or 'coalition_tag' inside a group, where it
 *                     reaches that group's members and nobody else.
 *
 * Limits, all server-side: names per post, 20 people an hour per sender, the
 * same person at most once per 10 minutes, never yourself, never across a
 * block in either direction, and nobody twice for one post. A tag inside a
 * group reaches only its members: anyone else couldn't open the post, and the
 * notice would tell them the group exists.
 */

export type TagNoticeInput = {
  sender: { id: string; username: string | null };
  /** The words as written, title included when there is one. */
  text: string;
  /** What the alert quotes, when that isn't `text` (formatting stripped). */
  snippet?: string;
  /** "the Lounge", "OK Advocates chat", "the Oklahoma forum". */
  where: string;
  link: string;
  group?: { id: string; name: string } | null;
  maxNames?: number;
  /** The crowd words the owner was shown the numbers for and said yes to. */
  confirmedWords?: TagWord[];
  /** Set on an edit: only tags that weren't in the old text count. */
  previousText?: string;
  /** Set on an edit or a late approval: skip anyone already told about this link. */
  skipAlreadyTold?: boolean;
};

const TAG_KINDS = ["mention", "coalition_tag", "site_tag"];
/** Above this many people the push sweep isn't narrowed by id: the request would be too long. */
const NAMED_PUSH_MAX = 100;
const PUSH_WAIT_MS = 4_000;

type Row = { user_id: string; kind: string; title: string; body: string; link: string };

export async function notifyTags(input: TagNoticeInput): Promise<Set<string>> {
  const told = new Set<string>();
  const { sender, group = null } = input;
  const tags = input.previousText === undefined ? parseTags(input.text) : addedTags(input.previousText, input.text);
  if (!hasTags(tags) || !sender.username) return told;

  const admin = createServiceRoleClient();
  const blocked = await blockedWith(admin, sender.id);
  const already = input.skipAlreadyTold ? await toldAbout(admin, input.link) : new Set<string>();
  const canTell = (id: string) => id !== sender.id && !blocked.has(id) && !already.has(id) && !told.has(id);
  /** Inside a group, drop anyone who isn't in it. */
  const canOpen = async (ids: string[]) => {
    if (!group || ids.length === 0) return ids;
    const { data } = await admin.from("coalition_members").select("user_id").eq("coalition_id", group.id).in("user_id", ids);
    const inside = new Set((data ?? []).map((m) => m.user_id as string));
    return ids.filter((id) => inside.has(id));
  };

  const snippet = clip((input.snippet ?? input.text).trim());
  const rows: Row[] = [];
  const add = (ids: string[], kind: string, title: string) => {
    for (const user_id of ids) {
      if (!canTell(user_id)) continue;
      told.add(user_id);
      rows.push({ user_id, kind, title, body: snippet, link: input.link });
    }
  };

  // People first, so someone tagged by name is told "mentioned you", not "tagged the group".
  const names = tags.handles.slice(0, input.maxNames ?? MAX_MENTIONS_PER_MESSAGE);
  if (names.length > 0) {
    const { data } = await admin.from("profiles").select("id, username").in("username", names).neq("id", sender.id);
    const ids = await canOpen((data ?? []).map((t) => t.id as string).filter(canTell));
    add(await withinLimits(sender.id, ids), "mention", `@${sender.username} mentioned you in ${input.where}`);
  }
  for (const ref of tags.forum.slice(0, MAX_FORUM_LINKS)) {
    const author = await forumAuthor(admin, ref);
    if (!author || !canTell(author)) continue;
    add(await withinLimits(sender.id, await canOpen([author])), "mention",
      `@${sender.username} shared your forum post in ${input.where}`);
  }

  for (const slug of tags.groups.slice(0, MAX_GROUP_TAGS)) {
    const { state, group: tagged } = await groupTagState(admin, slug, { userId: sender.id, placeGroupId: group?.id ?? null });
    if (state !== "alert" || !tagged) continue;
    let ids = (await groupMemberIds(admin, tagged.id)).filter(canTell);
    if (group && tagged.id !== group.id) {
      // Another (public) group tagged inside this one reaches only people in both.
      const inside = new Set(await groupMemberIds(admin, group.id));
      ids = ids.filter((id) => inside.has(id));
    }
    // Counted only when there is somebody to tell, and refused by the database
    // if two posts race for the same day.
    if (ids.length === 0 || !(await checkRateLimit(groupTagKey(sender.id, tagged.id), 1, GROUP_TAG_WINDOW))) continue;
    add(ids, "coalition_tag", tagged.id === group?.id
      ? `@${sender.username} tagged the whole group in ${input.where}`
      : `@${sender.username} tagged ${tagged.name} in ${input.where}`);
  }

  const words = tags.words.filter((w) => input.confirmedWords?.includes(w));
  if (words.length > 0 && (await isSiteOwner(admin, sender.id))) {
    for (const word of words) {
      const before = told.size;
      add(await crowdIds(admin, word, { senderId: sender.id, group }), group ? "coalition_tag" : "site_tag",
        `@${sender.username} tagged ${word === "everyone" ? "everyone" : `the ${word}`} in ${input.where}`);
      await recordAdminAction({
        action: "crowd_tag",
        details: { word, people: told.size - before, link: input.link, ...(group ? { group: group.name } : {}) },
      });
    }
  }

  if (rows.length === 0) return told;
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await admin.from("notifications").insert(rows.slice(i, i + 500));
    if (error) {
      console.error("tag notify insert failed:", error.message);
      return i === 0 ? new Set() : told;
    }
  }
  await push(admin, rows);
  return told;
}

/** The rows are in, so a slow or failed push only means the hourly sweep delivers it. */
async function push(admin: SupabaseClient, rows: Row[]): Promise<void> {
  const kinds = [...new Set(rows.map((r) => r.kind))];
  const userIds = rows.map((r) => r.user_id);
  try {
    if (userIds.length > NAMED_PUSH_MAX) {
      await fanoutPushNotifications(admin, { kinds, instant: true, budgetMs: 12_000 });
      return;
    }
    const sending = fanoutPushNotifications(admin, { userIds, kinds, instant: true });
    // A crowd is waited for in full: the server may stop the moment we answer,
    // and a push sent but not yet marked would go out a second time.
    if (userIds.length > 10) { await sending; return; }
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([sending, new Promise((resolve) => { timer = setTimeout(resolve, PUSH_WAIT_MS); })]);
    clearTimeout(timer);
  } catch (e) {
    console.error("tag push failed:", e instanceof Error ? e.message : e);
  }
}

/** The sender's hourly allowance, then once per person per 10 minutes. */
async function withinLimits(senderId: string, ids: string[]): Promise<string[]> {
  const ok: string[] = [];
  for (const id of ids) {
    if (!(await checkRateLimit(`mention:sender:${senderId}`, 20, 3600))) break;
    if (await checkRateLimit(`mention:pair:${senderId}:${id}`, 1, 600)) ok.push(id);
  }
  return ok;
}

/** Who wrote the forum post a link points at, if the post is up for all to see. */
async function forumAuthor(admin: SupabaseClient, ref: ForumRef): Promise<string | null> {
  const { data: thread } = await admin.from("forum_threads")
    .select("author_id, moderation_status").eq("id", ref.threadId).maybeSingle();
  if (!thread || thread.moderation_status !== "approved") return null;
  if (!ref.postId) return (thread.author_id as string | null) ?? null;
  const { data: post } = await admin.from("forum_posts")
    .select("author_id, moderation_status, deleted_at").eq("id", ref.postId).eq("thread_id", ref.threadId).maybeSingle();
  if (!post || post.moderation_status !== "approved" || post.deleted_at) return null;
  return (post.author_id as string | null) ?? null;
}

async function toldAbout(admin: SupabaseClient, link: string): Promise<Set<string>> {
  const { data } = await admin.from("notifications").select("user_id").eq("link", link).in("kind", TAG_KINDS);
  return new Set((data ?? []).map((n) => n.user_id as string));
}

function clip(text: string): string {
  return text.length > 140 ? `${text.slice(0, 139)}…` : text;
}

/** For the post actions: a post must never fail because its alerts did. */
export async function tryNotifyTags(input: TagNoticeInput): Promise<Set<string>> {
  try {
    return await notifyTags(input);
  } catch (e) {
    console.error("tag notify failed:", e instanceof Error ? e.message : e);
    return new Set();
  }
}
