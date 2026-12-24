"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { assertNotReadOnly } from "@/lib/read-only-mode";
import { checkRateLimit } from "@/lib/rate-limit";
import { sellingIssue } from "@/lib/selling";
import { imageStatusFor } from "@/lib/forum-images";
import { MAX_MENTIONS_PER_POST } from "@/lib/mentions";
import { cleanWords, tagProblem } from "@/modules/tags/guard";
import { tryNotifyTags } from "@/modules/tags/notify";
import { attachGroupImages, ownGroupPhotos } from "./images";
import { GROUP_POST_MAX, GROUP_TITLE_MAX } from "./limits";
import { threadTitle } from "./thread-title";

/**
 * Coalition discussion board (migration 0273). Owner ask 2026-10-21, after a
 * member found her new group page had nowhere to go: "Shouldn't there be a
 * discussion page where I can coordinate with other members?"
 *
 * Writes go through the USER's client, so RLS is what proves membership; the
 * checks here only exist to return a readable error. Notifications use the
 * service role (members can't write each other's notifications). The ordinary
 * "new reply" notice carries only the title; a tag quotes the line it is in, to
 * members of this group only. Authors appear as @username only.
 */

const UUID_RE = /^[0-9a-f-]{36}$/i;
// The forms and the database (migration 0321) hold the same limits.
const MAX_TITLE = GROUP_TITLE_MAX;
const MAX_BODY = GROUP_POST_MAX;
const fmt = (n: number) => n.toLocaleString("en-US");

type Result = { ok: true; id: string; imagesHeld?: boolean } | { ok: false; error: string };
/** `confirmedWords`: the owner's @everyone-type tags, agreed to with the numbers on screen. */
type PostOpts = { photoIds?: string[]; confirmedWords?: string[] };

async function memberContext(slug: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in to post." } as const;
  const { data: me } = await supabase
    .from("profiles").select("username, created_at, account_locked_at, is_admin, is_owner, is_advocate_leader")
    .eq("id", user.id).maybeSingle();
  if (me?.account_locked_at) return { error: "This account is locked." } as const;
  const { data: c } = await supabase
    .from("coalitions").select("id, slug, name").eq("slug", slug).maybeSingle();
  if (!c) return { error: "Group not found." } as const;
  const { data: m } = await supabase
    .from("coalition_members").select("role")
    .eq("coalition_id", c.id).eq("user_id", user.id).maybeSingle();
  if (!m) return { error: "Only members of this group can post here." } as const;
  return {
    supabase, user, coalition: c,
    username: (me?.username as string | null) ?? null,
    isOrganizer: m.role === "owner" || m.role === "admin",
    // The forum's rule: pictures from accounts under three days old wait for a moderator.
    imageStatus: imageStatusFor(me?.created_at, !!(me?.is_admin || me?.is_owner || me?.is_advocate_leader)),
  } as const;
}
type Member = Exclude<Awaited<ReturnType<typeof memberContext>>, { error: string }>;

/** Alert the members a post tags. Returns who was told, so the ordinary notice can skip them. */
function alertTags(ctx: Member, body: string, link: string, more: { confirmedWords?: string[]; previousText?: string } = {}) {
  return tryNotifyTags({
    sender: { id: ctx.user.id, username: ctx.username },
    text: body,
    where: ctx.coalition.name,
    link,
    group: { id: ctx.coalition.id, name: ctx.coalition.name },
    maxNames: MAX_MENTIONS_PER_POST,
    confirmedWords: cleanWords(more.confirmedWords),
    previousText: more.previousText,
    skipAlreadyTold: more.previousText !== undefined,
  });
}

/** Tell the group's other members (or one thread's participants) about a post. */
async function notify(userIds: string[], title: string, body: string, link: string) {
  if (userIds.length === 0) return;
  const admin = createServiceRoleClient();
  await admin.from("notifications").insert(
    userIds.map((user_id) => ({ user_id, kind: "coalition_discussion", title, body, link })),
  ).then(() => {}, () => {}); // a missed notice must never fail the post
}

export async function createCoalitionThread(
  slug: string,
  title: string,
  body: string,
  opts: PostOpts & { pin?: boolean } = {},
): Promise<Result> {
  const ro = await assertNotReadOnly();
  if (ro) return { ok: false, error: ro };
  const typed = String(title ?? "").trim();
  const b = String(body ?? "").trim();
  if (typed.length > MAX_TITLE) return { ok: false, error: `Keep the title under ${MAX_TITLE} characters.` };
  if (b.length > MAX_BODY) return { ok: false, error: `Keep it under ${fmt(MAX_BODY)} characters.` };
  const wantsPhotos = !!opts.photoIds?.length;
  if (!b && !wantsPhotos) return { ok: false, error: "Write something or add a picture." };
  // The title is optional: the message's first line stands in (thread-title.ts).
  const t = threadTitle(typed, b, wantsPhotos);
  if (!t) return { ok: false, error: "Write a few more words, or give it a title." };
  const selling = sellingIssue(`${t}\n\n${b}`);
  if (selling) return { ok: false, error: selling };

  const ctx = await memberContext(slug);
  if ("error" in ctx) return { ok: false, error: ctx.error ?? "Not allowed." };
  if (!(await checkRateLimit(`coalition:thread:${ctx.user.id}`, 5, 3600))) {
    return { ok: false, error: "You've started several discussions this hour. Try again a little later." };
  }
  const badTag = await tagProblem({ userId: ctx.user.id, text: b, placeGroupId: ctx.coalition.id, confirmedWords: opts.confirmedWords });
  if (badTag) return { ok: false, error: badTag };
  const photoIds = await ownGroupPhotos(ctx.supabase, ctx.user.id, opts.photoIds);
  if (!b && photoIds.length === 0) return { ok: false, error: "That picture didn't upload. Try adding it again." };

  const { data, error } = await ctx.supabase
    .from("coalition_threads")
    .insert({
      coalition_id: ctx.coalition.id, author_id: ctx.user.id, title: t, body: b,
      // An organizer's welcome post goes straight to the top (migration 0284's trigger checks the role).
      ...(opts.pin && ctx.isOrganizer ? { pinned_at: new Date().toISOString() } : {}),
    })
    .select("id").single();
  if (error || !data) return { ok: false, error: "Couldn't post that. Try again." };
  if (opts.pin && ctx.isOrganizer) {
    await ctx.supabase.from("coalition_threads").update({ pinned_at: null })
      .eq("coalition_id", ctx.coalition.id).not("pinned_at", "is", null).neq("id", data.id);
  }

  const attached = await attachGroupImages({
    userId: ctx.user.id, coalitionId: ctx.coalition.id, threadId: data.id, postId: null, photoIds, status: ctx.imageStatus,
  });

  const link = `/coalitions/${ctx.coalition.slug}/t/${data.id}`;
  const told = await alertTags(ctx, b, link, { confirmedWords: opts.confirmedWords });
  const { data: others } = await ctx.supabase
    .from("coalition_members").select("user_id")
    .eq("coalition_id", ctx.coalition.id).neq("user_id", ctx.user.id);
  await notify(
    (others ?? []).map((o) => o.user_id as string).filter((id) => !told.has(id)),
    `New discussion in ${ctx.coalition.name}`,
    t,
    link,
  );

  revalidatePath(`/coalitions/${slug}`);
  return { ok: true, id: data.id, imagesHeld: attached > 0 && ctx.imageStatus === "held" };
}

export async function replyCoalitionThread(
  slug: string,
  threadId: string,
  body: string,
  opts: PostOpts & { parentPostId?: string | null } = {},
): Promise<Result> {
  const ro = await assertNotReadOnly();
  if (ro) return { ok: false, error: ro };
  if (!UUID_RE.test(threadId)) return { ok: false, error: "Discussion not found." };
  const b = String(body ?? "").trim();
  if (b.length > MAX_BODY) return { ok: false, error: `Keep it under ${fmt(MAX_BODY)} characters.` };
  if (!b && !opts.photoIds?.length) return { ok: false, error: "Write something or add a picture." };
  const selling = sellingIssue(b);
  if (selling) return { ok: false, error: selling };

  const ctx = await memberContext(slug);
  if ("error" in ctx) return { ok: false, error: ctx.error ?? "Not allowed." };
  if (!(await checkRateLimit(`coalition:reply:${ctx.user.id}`, 30, 3600))) {
    return { ok: false, error: "You're replying very fast. Give it a minute." };
  }
  const badTag = await tagProblem({ userId: ctx.user.id, text: b, placeGroupId: ctx.coalition.id, confirmedWords: opts.confirmedWords });
  if (badTag) return { ok: false, error: badTag };
  const photoIds = await ownGroupPhotos(ctx.supabase, ctx.user.id, opts.photoIds);
  if (!b && photoIds.length === 0) return { ok: false, error: "That picture didn't upload. Try adding it again." };

  const { data: thread } = await ctx.supabase
    .from("coalition_threads").select("id, title, author_id")
    .eq("id", threadId).eq("coalition_id", ctx.coalition.id).is("deleted_at", null).maybeSingle();
  if (!thread) return { ok: false, error: "Discussion not found." };

  // Replies sit one level deep, like the forum: answering a reply to a reply
  // joins the same exchange. A reply whose parent is gone answers the thread.
  let parentPostId: string | null = null;
  if (opts.parentPostId && UUID_RE.test(opts.parentPostId)) {
    const { data: parent } = await ctx.supabase
      .from("coalition_posts").select("id, parent_post_id")
      .eq("id", opts.parentPostId).eq("thread_id", thread.id).is("deleted_at", null).maybeSingle();
    parentPostId = (parent?.parent_post_id as string | null) ?? (parent?.id as string | undefined) ?? null;
  }

  const { data, error } = await ctx.supabase
    .from("coalition_posts")
    .insert({
      thread_id: thread.id, coalition_id: ctx.coalition.id, author_id: ctx.user.id, body: b,
      ...(parentPostId ? { parent_post_id: parentPostId } : {}),
    })
    .select("id").single();
  if (error || !data) return { ok: false, error: "Couldn't post that. Try again." };
  const attached = await attachGroupImages({
    userId: ctx.user.id, coalitionId: ctx.coalition.id, threadId: thread.id, postId: data.id, photoIds, status: ctx.imageStatus,
  });

  const threadLink = `/coalitions/${ctx.coalition.slug}/t/${thread.id}`;
  const told = await alertTags(ctx, b, `${threadLink}#post-${data.id}`, { confirmedWords: opts.confirmedWords });

  // Everyone already in the conversation, minus the person replying.
  const { data: earlier } = await ctx.supabase
    .from("coalition_posts").select("author_id").eq("thread_id", thread.id).is("deleted_at", null);
  const participants = new Set([thread.author_id, ...(earlier ?? []).map((p) => p.author_id)]);
  participants.delete(ctx.user.id);
  await notify(
    [...participants].filter((id) => !told.has(id)),
    `New reply in ${ctx.coalition.name}`,
    thread.title,
    // The thread, not the reply: the email digest folds a busy thread into one line by its link.
    threadLink,
  );

  revalidatePath(`/coalitions/${slug}/t/${thread.id}`);
  revalidatePath(`/coalitions/${slug}`);
  return { ok: true, id: data.id, imagesHeld: attached > 0 && ctx.imageStatus === "held" };
}

/** Fix your own post. Group organizers can remove a post, but they can't change your words. */
export async function editCoalitionPost(
  slug: string,
  kind: "thread" | "post",
  id: string,
  input: { title?: string; body: string; confirmedWords?: string[] },
): Promise<{ ok: boolean; error?: string }> {
  const ro = await assertNotReadOnly();
  if (ro) return { ok: false, error: ro };
  if (!UUID_RE.test(id)) return { ok: false, error: "Not found." };
  const b = String(input.body ?? "").trim();
  const t = String(input.title ?? "").trim();
  if (b.length > MAX_BODY) return { ok: false, error: `Keep it under ${fmt(MAX_BODY)} characters.` };
  if (kind === "thread" && (t.length < 3 || t.length > MAX_TITLE)) {
    return { ok: false, error: `Give it a title of 3–${MAX_TITLE} characters.` };
  }
  const selling = sellingIssue(kind === "thread" ? `${t}\n\n${b}` : b);
  if (selling) return { ok: false, error: selling };

  const ctx = await memberContext(slug);
  if ("error" in ctx) return { ok: false, error: ctx.error };
  if (!(await checkRateLimit(`coalition:edit:${ctx.user.id}`, 30, 3600))) {
    return { ok: false, error: "You've made a lot of edits. Try again in a while." };
  }

  const table = kind === "thread" ? "coalition_threads" : "coalition_posts";
  const { data: found } = await ctx.supabase
    .from(table).select(kind === "thread" ? "photo_id, body" : "photo_id, body, thread_id")
    .eq("id", id).eq("coalition_id", ctx.coalition.id).eq("author_id", ctx.user.id).is("deleted_at", null)
    .maybeSingle();
  const row = found as unknown as { photo_id: string | null; body: string; thread_id?: string } | null;
  if (!row) return { ok: false, error: "You can only edit your own posts." };
  if (!b && !row.photo_id) {
    const pictures = ctx.supabase.from("coalition_post_images").select("id").neq("status", "removed").limit(1);
    const { data: any } = await (kind === "thread" ? pictures.eq("thread_id", id).is("post_id", null) : pictures.eq("post_id", id));
    if (!any?.length) return { ok: false, error: "A post can't be empty." };
  }
  const badTag = await tagProblem({
    userId: ctx.user.id, text: b, placeGroupId: ctx.coalition.id, confirmedWords: input.confirmedWords, previousText: row.body,
  });
  if (badTag) return { ok: false, error: badTag };

  const edited_at = new Date().toISOString();
  const { data: saved, error } = await ctx.supabase
    .from(table)
    .update(kind === "thread" ? { title: t, body: b, edited_at } : { body: b, edited_at })
    .eq("id", id).select("id");
  if (error || !saved?.length) return { ok: false, error: "Couldn't save that." };
  // Only tags this edit added, and nobody already told about this post.
  await alertTags(ctx, b, `/coalitions/${ctx.coalition.slug}/t/${kind === "thread" ? id : `${row.thread_id}#post-${id}`}`, {
    confirmedWords: input.confirmedWords, previousText: row.body,
  });
  revalidatePath(`/coalitions/${slug}`);
  return { ok: true };
}

/** Soft-delete a thread or reply. RLS allows the author and the group's owner/admins. */
export async function removeCoalitionPost(
  slug: string,
  kind: "thread" | "post",
  id: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!UUID_RE.test(id)) return { ok: false, error: "Not found." };
  const ctx = await memberContext(slug);
  if ("error" in ctx) return { ok: false, error: ctx.error };
  const table = kind === "thread" ? "coalition_threads" : "coalition_posts";
  const { data, error } = await ctx.supabase
    .from(table).update({ deleted_at: new Date().toISOString() })
    .eq("id", id).eq("coalition_id", ctx.coalition.id).select("id");
  // RLS turns "not allowed" into zero rows, not an error, so check the count.
  if (error || !data || data.length === 0) return { ok: false, error: "You can only remove your own posts." };
  revalidatePath(`/coalitions/${slug}`);
  return { ok: true };
}
