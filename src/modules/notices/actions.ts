"use server";

import { createClient } from "@/lib/supabase/server";
import { checkRateLimit } from "@/lib/rate-limit";
import { isNoticeKey } from "@/lib/closed-notices";

/**
 * Save a closed site-wide notice to the member's account (hidden_items, 0369),
 * so it stays closed on their other devices. /api/me reads the list back.
 */
export async function saveClosedNotice(key: unknown): Promise<{ ok: true } | { error: string }> {
  if (!isNoticeKey(key)) return { error: "Unknown notice." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in to save this to your account." };

  if (!(await checkRateLimit(`notices:close:${user.id}`, 20, 60))) {
    return { error: "Too many changes at once. Try again in a minute." };
  }

  const { error } = await supabase
    .from("hidden_items")
    .upsert({ user_id: user.id, item_key: key }, { onConflict: "user_id,item_key", ignoreDuplicates: true });
  if (error) {
    console.error("saveClosedNotice failed:", error.message);
    return { error: "Couldn't save this to your account. It stays closed on this device." };
  }
  return { ok: true };
}
