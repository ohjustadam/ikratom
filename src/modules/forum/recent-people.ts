import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Usernames that started a thread in this forum lately: the names anyone sees
 * on its front page. They are the tag suggestions while writing a new thread,
 * where there is nobody on the page yet. Read with the viewer's own access.
 */
export async function recentForumPeople(supabase: SupabaseClient, state: string, viewerId: string): Promise<string[]> {
  const { data } = await supabase
    .from("forum_threads").select("author_id")
    .eq("state", state).eq("moderation_status", "approved").not("author_id", "is", null)
    .order("last_activity_at", { ascending: false }).limit(50);
  const ids = [...new Set((data ?? []).map((t) => t.author_id as string))].filter((id) => id !== viewerId);
  if (ids.length === 0) return [];
  const { data: rows } = await supabase.rpc("get_public_profiles", { p_ids: ids });
  return ((rows ?? []) as { username: string | null }[]).map((r) => r.username?.toLowerCase()).filter((u): u is string => !!u);
}
