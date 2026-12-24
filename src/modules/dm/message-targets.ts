import type { SupabaseClient } from "@supabase/supabase-js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PER_CALL = 200;

export type MessageTarget = { id: string; username: string; public_key: string | null };

/**
 * Which of these people the signed-in member may message: not themself, no
 * block in either direction, and the person's profile settings include them.
 * The rule is the database's (message_targets, migration 0372, the same one
 * profiles use), asked once for a whole page. Takes the member's OWN client,
 * server or browser. An error means no buttons, never too many.
 *
 * Someone who hasn't opened Messages yet is still returned, with no key: the
 * new-message page then offers to let them know someone wants to write.
 */
export async function messageTargets(
  supabase: Pick<SupabaseClient, "rpc">,
  ids: (string | null | undefined)[],
): Promise<MessageTarget[]> {
  const want = [...new Set(ids.filter((id): id is string => !!id && UUID_RE.test(id)))];
  const out: MessageTarget[] = [];
  for (let i = 0; i < want.length; i += PER_CALL) {
    const { data, error } = await supabase.rpc("message_targets", { p_ids: want.slice(i, i + PER_CALL) });
    if (error) return out;
    out.push(...((data ?? []) as MessageTarget[]));
  }
  return out;
}

export async function messageTargetIds(
  supabase: Pick<SupabaseClient, "rpc">,
  ids: (string | null | undefined)[],
): Promise<string[]> {
  return (await messageTargets(supabase, ids)).map((t) => t.id);
}
