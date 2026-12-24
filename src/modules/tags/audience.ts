import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TagWord } from "@/lib/mentions";
import { rateLimitUsed } from "@/lib/rate-limit";

/**
 * Who a tag reaches. Everything here takes a SERVICE-ROLE client and is called
 * only from server code that already knows who is asking: the numbers and ids
 * never leave the server except as a count shown to the owner.
 */

export type GroupRef = { id: string; slug: string; name: string; is_public: boolean };

/** One group tag per member per group per day. */
export const GROUP_TAG_WINDOW = 86_400;
export const groupTagKey = (userId: string, groupId: string) => `grouptag:${userId}:${groupId}`;

const PAGE = 1000; // PostgREST returns at most 1,000 rows a call.

async function allRows<R>(page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null }>): Promise<R[]> {
  const out: R[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data } = await page(from, from + PAGE - 1);
    out.push(...((data ?? []) as R[]));
    if ((data ?? []).length < PAGE) return out;
  }
}

/** Read from the database every time, never from what the browser says. */
export async function isSiteOwner(admin: SupabaseClient, userId: string): Promise<boolean> {
  const { data } = await admin.from("profiles").select("id, is_owner").eq("id", userId).maybeSingle();
  return data?.is_owner === true;
}

/** Everyone this member blocked or was blocked by. */
export async function blockedWith(admin: SupabaseClient, userId: string): Promise<Set<string>> {
  const [{ data: mine }, { data: theirs }] = await Promise.all([
    admin.from("user_blocks").select("blocker_id, blocked_id").eq("blocker_id", userId),
    admin.from("user_blocks").select("blocker_id, blocked_id").eq("blocked_id", userId),
  ]);
  return new Set([
    ...(mine ?? []).map((b) => b.blocked_id as string),
    ...(theirs ?? []).map((b) => b.blocker_id as string),
  ]);
}

export async function groupMemberIds(admin: SupabaseClient, groupId: string): Promise<string[]> {
  const rows = await allRows<{ user_id: string }>((a, b) =>
    admin.from("coalition_members").select("user_id").eq("coalition_id", groupId).order("user_id").range(a, b));
  return rows.map((r) => r.user_id);
}

/**
 * The people one of the owner's crowd words alerts: everyone, the leaders or
 * the admins. Inside a group it is only that group's members, whoever they are
 * on the rest of the site, because nobody else can open the post.
 *
 * Left out: the sender, anyone blocked in either direction, locked accounts,
 * and members who switched off the matching notices (the database would drop
 * theirs anyway, so counting them would overstate the reach).
 */
export async function crowdIds(
  admin: SupabaseClient,
  word: TagWord,
  input: { senderId: string; group: { id: string } | null },
): Promise<string[]> {
  const people = await allRows<{ id: string; account_locked_at: string | null }>((a, b) => {
    const q = admin.from("profiles").select("id, account_locked_at");
    const scoped = word === "leaders" ? q.eq("is_advocate_leader", true) : word === "admins" ? q.eq("is_admin", true) : q;
    return scoped.order("id").range(a, b);
  });
  const mutedColumn = input.group ? "notify_groups" : "notify_announcements";
  const [blocked, muted, members] = await Promise.all([
    blockedWith(admin, input.senderId),
    allRows<{ user_id: string }>((a, b) =>
      admin.from("notification_preferences").select("user_id").eq(mutedColumn, false).order("user_id").range(a, b)),
    input.group ? groupMemberIds(admin, input.group.id) : null,
  ]);
  const off = new Set(muted.map((m) => m.user_id));
  const inGroup = members ? new Set(members) : null;
  return people
    .filter((p) => p.id !== input.senderId && !p.account_locked_at && !blocked.has(p.id) && !off.has(p.id))
    .filter((p) => !inGroup || inGroup.has(p.id))
    .map((p) => p.id);
}

/** The crowd in words, for the question the owner answers before posting. */
export function crowdWho(word: TagWord, group: { name: string } | null): string {
  if (group) {
    if (word === "everyone") return `the members of ${group.name}, not the whole site`;
    return `the ${word} who are members of ${group.name}`;
  }
  return word === "everyone" ? "every iKratom member" : word === "leaders" ? "every advocate leader" : "every admin";
}

export type GroupTagState =
  /** The sender is a member and hasn't tagged it today. */
  | "alert"
  /** The sender is a member and already tagged it in the last day. */
  | "used"
  /** A public group the sender isn't in: a plain link, no alerts. */
  | "link"
  /** The sender's own private group, tagged where people outside it can read. */
  | "private"
  /** No such group, or one the sender can't see. The two look the same on purpose. */
  | "unknown";

export async function groupTagState(
  admin: SupabaseClient,
  slug: string,
  input: { userId: string; placeGroupId: string | null },
): Promise<{ state: GroupTagState; group: GroupRef | null }> {
  const { data } = await admin.from("coalitions").select("id, slug, name, is_public").eq("slug", slug).maybeSingle();
  const group = data as GroupRef | null;
  if (!group) return { state: "unknown", group: null };
  const { data: member } = await admin.from("coalition_members").select("user_id")
    .eq("coalition_id", group.id).eq("user_id", input.userId).maybeSingle();
  if (!member) return group.is_public ? { state: "link", group } : { state: "unknown", group: null };
  if (!group.is_public && group.id !== input.placeGroupId) return { state: "private", group };
  const used = await rateLimitUsed(groupTagKey(input.userId, group.id), GROUP_TAG_WINDOW);
  return { state: used > 0 ? "used" : "alert", group };
}
