import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { hasTags, parseTags, MAX_MENTIONS_PER_POST, type TagWord } from "@/lib/mentions";
import { mdToPlainText } from "@/lib/markdown";
import { tryNotifyTags } from "@/modules/tags/notify";

type Sr = ReturnType<typeof createServiceRoleClient>;

/** Where a forum post's alerts open. */
export function forumPostLink(state: string | null, threadId: string, postId: string | null): string {
  return `/forum/${state ?? "national"}/${threadId}${postId ? `#post-${postId}` : ""}`;
}

/**
 * Alert the people a forum post tags. Call it only once the post is up for
 * everyone to read: a post waiting for a moderator alerts nobody until it is
 * approved (alertApproved below). Never throws.
 */
export async function alertForumTags(input: {
  authorId: string;
  threadId: string;
  postId: string | null;
  state: string | null;
  body: string | null;
  confirmedWords?: TagWord[];
  /** An edit of a post that was already up: its old words, whose tags were told then. */
  previousText?: string;
  /** An edit or a late approval: nobody hears about the same post twice. */
  again?: boolean;
}): Promise<Set<string>> {
  const text = input.body ?? "";
  if (!hasTags(parseTags(text))) return new Set();
  try {
    const sr = createServiceRoleClient();
    const [{ data: author }, { data: place }] = await Promise.all([
      sr.from("profiles").select("username").eq("id", input.authorId).maybeSingle(),
      sr.from("states").select("name").eq("abbr", input.state ?? "").maybeSingle(),
    ]);
    return await tryNotifyTags({
      sender: { id: input.authorId, username: (author?.username as string | null) ?? null },
      text,
      snippet: mdToPlainText(text),
      where: place?.name && input.state !== "US" ? `the ${place.name} forum` : "the national forum",
      link: forumPostLink(input.state, input.threadId, input.postId),
      maxNames: MAX_MENTIONS_PER_POST,
      confirmedWords: input.confirmedWords,
      previousText: input.previousText,
      skipAlreadyTold: input.again,
    });
  } catch (e) {
    console.error("forum tag alerts failed:", e instanceof Error ? e.message : e);
    return new Set();
  }
}

/** Statuses a post was never public in. A post reported by members was, so its tags went out already. */
const NEVER_UP = ["pending", "auto_flagged"];

/**
 * Which of these posts are being let through for the first time. Ask BEFORE
 * approving them, then call `tell()` after, so the people they tag hear about
 * it at last.
 */
export async function alertApproved(sr: Sr, input: { posts: string[]; threads: string[] }): Promise<{ tell: () => Promise<void> }> {
  const [{ data: posts }, { data: threads }] = await Promise.all([
    input.posts.length
      ? sr.from("forum_posts").select("id, thread_id, author_id, body, thread:forum_threads(state)")
          .in("id", input.posts).in("moderation_status", NEVER_UP).is("deleted_at", null)
      : { data: [] },
    input.threads.length
      ? sr.from("forum_threads").select("id, state, author_id, body").in("id", input.threads).in("moderation_status", NEVER_UP)
      : { data: [] },
  ]);
  type P = { id: string; thread_id: string; author_id: string | null; body: string | null; thread: { state: string | null } | null };
  type T = { id: string; state: string | null; author_id: string | null; body: string | null };
  const waiting = [
    ...((posts ?? []) as unknown as P[]).map((p) => ({ authorId: p.author_id, threadId: p.thread_id, postId: p.id as string | null, state: p.thread?.state ?? null, body: p.body })),
    ...((threads ?? []) as unknown as T[]).map((t) => ({ authorId: t.author_id, threadId: t.id, postId: null, state: t.state, body: t.body })),
  ];
  return {
    tell: async () => {
      for (const w of waiting) if (w.authorId) await alertForumTags({ ...w, authorId: w.authorId, again: true });
    },
  };
}
