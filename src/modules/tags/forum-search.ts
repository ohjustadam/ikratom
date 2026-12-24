"use client";

import { createClient } from "@/lib/supabase/client";
import { forumRefUrl, type ForumRef } from "@/lib/mentions";
import type { TagOption } from "./options";

/** "US" is the national forum; the rest are states. */
export function forumName(state: string | null): string {
  return !state || state === "US" || state === "national" ? "National forum" : `${state} forum`;
}

/**
 * Forum threads whose title contains the typed words, newest activity first.
 * Asked with the reader's own access, so only posts they can open come back.
 */
export async function searchForumThreads(query: string): Promise<TagOption[]> {
  const safe = query.replace(/[%_\\]/g, (c) => `\\${c}`);
  const { data } = await createClient()
    .from("forum_threads")
    .select("id, state, title")
    .eq("moderation_status", "approved")
    .ilike("title", `%${safe}%`)
    .order("last_activity_at", { ascending: false })
    .limit(5);
  return ((data ?? []) as { id: string; state: string | null; title: string }[])
    .map((t) => ({
      key: `forum:${t.id}`,
      insert: forumRefUrl({ state: t.state ?? "national", threadId: t.id, postId: null }),
      label: t.title,
      hint: forumName(t.state),
    }));
}

const titles = new Map<string, Promise<{ title: string; state: string | null } | null>>();

/** One thread's title for its link card, asked for once per page view. Null when the reader can't open it. */
export function forumCard(ref: ForumRef): Promise<{ title: string; state: string | null } | null> {
  let hit = titles.get(ref.threadId);
  if (!hit) {
    hit = (async () => {
      const { data } = await createClient()
        .from("forum_threads").select("title, state")
        .eq("id", ref.threadId).eq("moderation_status", "approved").maybeSingle();
      return (data as { title: string; state: string | null } | null) ?? null;
    })().catch(() => { titles.delete(ref.threadId); return null; });
    titles.set(ref.threadId, hit);
  }
  return hit;
}
