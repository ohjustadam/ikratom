"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { createAnonClient } from "@/lib/supabase/anon";
import { getCreatorContext } from "@/modules/admin/actions";
import { requireMfaForMutation } from "@/modules/admin/mfa";
import { recordAdminAction } from "@/lib/audit";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { assertNotReadOnly } from "@/lib/read-only-mode";
import { sellingIssue } from "@/lib/selling";

const VALID_TAGS = [
  "pain", "recovery", "mental_health", "energy", "medical_pro",
  "shop_owner", "family", "veteran", "other",
] as const;

export async function submitStory(input: {
  title: string;
  body: string;
  anonymous: boolean;
  displayName?: string;
  state?: string | null;
  tags: string[];
}) {
  // Read-only-mode brake (admins bypass internally).
  const ro = await assertNotReadOnly();
  if (ro) return { error: ro };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in to submit a story." };

  // Rate-limit: 5 stories/day/user, 20/day/IP. Stories are heavy
  // long-form submissions that go to a moderation queue; a single
  // account submitting 5 in a day is suspicious.
  const ip = await getClientIp();
  if (!(await checkRateLimit(`story:submit:user:${user.id}`, 5, 86_400))) {
    return { error: "You've already submitted several stories today. Try again tomorrow." };
  }
  if (!(await checkRateLimit(`story:submit:ip:${ip}`, 20, 86_400))) {
    return { error: "Too many story submissions from this network. Try again tomorrow." };
  }

  const title = input.title.trim().slice(0, 200);
  const body = input.body.trim().slice(0, 10_000);
  if (!title || title.length < 8) return { error: "Title must be at least 8 characters." };
  if (!body || body.length < 80) return { error: "Story body must be at least 80 characters." };
  const selling = sellingIssue(`${title}

${body}`);
  if (selling) return { error: selling };

  const tags = Array.isArray(input.tags)
    ? input.tags.filter((t) => (VALID_TAGS as readonly string[]).includes(t)).slice(0, 5)
    : [];

  const stateRaw = (input.state ?? "").trim().toUpperCase();
  const state = /^[A-Z]{2}$/.test(stateRaw) ? stateRaw : null;

  let displayName: string | null = null;
  if (!input.anonymous) {
    if (input.displayName && input.displayName.trim()) {
      displayName = input.displayName.trim().slice(0, 80);
    } else {
      // A cleared display-name field must NOT publish the user's legal name
      // (audit #6 — anonymity-by-default). Fall back to their public @username,
      // never full_name. Null → renders "Member"/"An advocate".
      const { data: profile } = await supabase
        .from("profiles")
        .select("username")
        .eq("id", user.id)
        .single();
      const uname = (profile as { username: string | null } | null)?.username ?? null;
      displayName = uname ? `@${uname}` : null;
    }
  }

  const { error, data: row } = await supabase
    .from("kratom_stories")
    .insert({
      author_id: user.id,
      title,
      body,
      anonymous: input.anonymous,
      display_name: displayName,
      state,
      tags,
    })
    .select("id")
    .single();
  if (error) return { error: error.message };

  return { ok: true, id: row.id };
}

export async function withdrawStory(storyId: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  // Service role: members' own clients cannot read author_id (0359/0360: it
  // names the author of an anonymous story). The author_id filter is the check.
  const { data: gone, error } = await createServiceRoleClient()
    .from("kratom_stories")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", storyId)
    .eq("author_id", user.id)
    .select("id");
  if (error) return { error: error.message };
  if (!gone?.length) return { error: "That story isn't yours, or it is already gone." };
  revalidatePath("/stories");
  return { ok: true };
}

// ── Admin moderation ─────────────────────────────────────

export async function moderateStory(input: {
  storyId: string;
  decision: "approved" | "rejected";
  note?: string;
}) {
  const ctx = await getCreatorContext();
  if (!ctx.ok) return { error: "Admin or leader only." };
  const mfaErr = requireMfaForMutation(ctx);
  if (mfaErr) return { error: mfaErr };
  const supabase = await createClient();

  const update: Record<string, unknown> = {
    moderation_status: input.decision,
    moderation_note: input.note?.slice(0, 500) ?? null,
    approved_by: ctx.userId,
    approved_at: input.decision === "approved" ? new Date().toISOString() : null,
  };
  const { error } = await supabase
    .from("kratom_stories")
    .update(update)
    .eq("id", input.storyId);
  if (error) return { error: error.message };

  await recordAdminAction({
    action: input.decision === "approved" ? "story_approved" : "story_rejected",
    targetType: "post",
    targetId: input.storyId,
    details: { note: input.note ?? null },
  });

  revalidatePath("/admin/stories");
  revalidatePath("/stories");
  return { ok: true };
}

export async function listPublicStories(input?: { state?: string; tag?: string; limit?: number }) {
  // Read as a visitor: 0360 hides anonymous stories' rows from signed-in clients,
  // and everyone should see the same approved list.
  let q = createAnonClient()
    .from("kratom_stories")
    .select("id, title, body, anonymous, display_name, state, tags, upvote_count, created_at")
    .eq("moderation_status", "approved")
    .is("deleted_at", null);

  if (input?.state && /^[A-Z]{2}$/.test(input.state)) {
    q = q.eq("state", input.state);
  }
  if (input?.tag && (VALID_TAGS as readonly string[]).includes(input.tag)) {
    q = q.contains("tags", [input.tag]);
  }
  const { data } = await q
    .order("created_at", { ascending: false })
    .limit(input?.limit ?? 30);
  return data ?? [];
}

export async function listPendingStoriesForAdmin() {
  const ctx = await getCreatorContext({ require: "moderate_stories" });
  if (!ctx.ok) return [];
  // Service role, after the permission check: author_id is server-only (0360).
  const { data } = await createServiceRoleClient()
    .from("kratom_stories")
    .select("id, author_id, title, body, anonymous, display_name, state, tags, moderation_status, created_at")
    .eq("moderation_status", "pending")
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(100);
  return data ?? [];
}
