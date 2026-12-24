import { notFound, redirect } from "next/navigation";
import { publicHandle, publicRole, type PublicRole } from "@/lib/public-handle";
import { RoleTag } from "@/components/RoleTag";
import { PowerUserBadge } from "@/components/PowerUserBadge";
import { createClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { getCreatorContext } from "@/modules/admin/actions";
import { forumRoleOf, type ForumRole, type ForumViewer } from "@/lib/forum-permissions";
import { TAG_COLORS, TAG_LABELS, type ForumTag } from "@/modules/forum/types";
import { isStaleBill } from "@/modules/forum/member-feed";
import { ThreadView } from "./ThreadView";
import { groupForumImages } from "@/lib/forum-images";
import { messageTargetIds } from "@/modules/dm/message-targets";
import { MessageLink } from "@/modules/dm/components/MessageLink";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ thread: string }>;
}) {
  const { thread } = await params;
  const supabase = await createClient();
  const { data } = await supabase
    .from("forum_threads")
    .select("title")
    .eq("id", thread)
    .single();
  return { title: data?.title ?? "Thread" };
}

export default async function ThreadPage({
  params,
}: {
  params: Promise<{ state: string; thread: string }>;
}) {
  const { state: rawState, thread: threadId } = await params;
  const state = rawState.toUpperCase();
  const supabase = await createClient();

  // Fetch thread
  const { data: thread } = await supabase
    .from("forum_threads")
    .select("id, state, locality, author_id, author_state, title, body, tag, residents_only, pinned, locked, system_generated, is_state_digest, post_count, upvote_count, helpful_count, last_activity_at, created_at, moderation_status, edited_at, edited_by_moderator")
    .eq("id", threadId)
    .single();
  if (!thread) notFound();

  // Fetch posts. RLS hides non-approved posts from non-authors / non-admins,
  // so the author still sees their own pending/flagged posts (and the
  // PostCard shows a "your post is in review" banner for those).
  const { data: postsRaw } = await supabase
    .from("forum_posts")
    .select("id, thread_id, parent_post_id, author_id, author_state, body, upvote_count, helpful_count, deleted_at, moderation_status, created_at, edited_at, edited_by_moderator")
    .eq("thread_id", threadId)
    .is("deleted_at", null)
    .neq("moderation_status", "removed")
    .order("created_at", { ascending: true });
  // Images on the thread and its replies (0349). RLS returns active ones to
  // everyone and held ones only to their author and admins.
  const { data: imageRows } = await supabase
    .from("forum_post_images")
    .select("photo_id, post_id, position, status")
    .eq("thread_id", threadId)
    .neq("status", "removed")
    .limit(300);
  const images = groupForumImages((imageRows ?? []) as { photo_id: string; post_id: string | null; position: number; status: string }[]);
  const posts = postsRaw as unknown as Array<{
    id: string;
    thread_id: string;
    parent_post_id: string | null;
    author_id: string | null;
    author_state: string | null;
    body: string;
    upvote_count: number;
    helpful_count: number;
    deleted_at: string | null;
    moderation_status: "approved" | "pending" | "auto_flagged" | "user_flagged" | "removed";
    created_at: string;
    edited_at: string | null;
    edited_by_moderator: boolean;
  }> | null;

  // Fetch author display names (from profiles for everyone involved)
  const userIds = new Set<string>();
  if (thread.author_id) userIds.add(thread.author_id);
  for (const p of posts ?? []) if (p.author_id) userIds.add(p.author_id);

  // get_public_profiles (SECURITY DEFINER) — profiles RLS is self/admin
  // only, so a direct select returns blanks for other authors. RPC
  // exposes public-safe columns; render @username via publicHandle.
  const idArr = Array.from(userIds);
  const { data: authorRows } = idArr.length
    ? await supabase.rpc("get_public_profiles", { p_ids: idArr })
    : { data: [] as { id: string; username: string | null; state: string | null }[] };

  const authorNames: Record<string, string> = {};
  // Leader / Admin tags, from the same public-safe RPC rows (never a direct
  // profiles select of another member).
  const authorTags: Record<string, PublicRole> = {};
  for (const r of (authorRows ?? []) as { id: string; username: string | null; state: string | null; is_admin?: boolean | null; is_advocate_leader?: boolean | null }[]) {
    authorNames[r.id] = publicHandle(r);
    const tag = publicRole(r);
    if (tag) authorTags[r.id] = tag;
  }

  // Academy-certified authors → checkmark (one batch call for everyone in the thread).
  const { data: puRows } = idArr.length
    ? await supabase.rpc("power_users", { p_ids: idArr })
    : { data: [] as { id: string }[] };
  const powerUsers = new Set(((puRows ?? []) as { id: string }[]).map((r) => r.id));

  // Current user info for actions
  const { data: { user } } = await supabase.auth.getUser();
  let userState: string | null = null;
  let userIsCreator = false;
  let viewer: ForumViewer = { id: null, role: "member", canModerate: false };
  // Who gets a Message button, for the whole page in one call.
  const messageable = user ? await messageTargetIds(supabase, idArr) : [];
  let userReactions: { target_type: string; target_id: string; reaction: string }[] = [];

  if (user) {
    const { data: prof } = await supabase
      .from("profiles")
      .select("state, is_admin, is_owner, is_advocate_leader, is_shop_owner, is_medical_professional")
      .eq("id", user.id)
      .single();
    userState = prof?.state ?? null;
    userIsCreator = !!(prof?.is_admin || prof?.is_owner || prof?.is_advocate_leader);
    const moderator = await getCreatorContext({ require: "moderate_forum" });
    viewer = { id: user.id, role: forumRoleOf(prof), canModerate: moderator.ok };

    // Pull this user's reactions for everything in the thread
    const targetIds = [thread.id, ...(posts ?? []).map((p) => p.id)];
    const { data: reacts } = await supabase
      .from("forum_reactions")
      .select("target_type, target_id, reaction")
      .eq("user_id", user.id)
      .in("target_id", targetIds);
    userReactions = reacts ?? [];
  }

  // A thread its author deleted, or a moderator took down, is gone for everyone
  // but the moderators.
  if (thread.moderation_status === "removed" && !viewer.canModerate) notFound();

  // Moderators need to know who they outrank. Nobody else gets this.
  const authorRoles: Record<string, ForumRole> = {};
  if (viewer.canModerate && idArr.length > 0) {
    const { data: roleRows } = await createServiceRoleClient()
      .from("profiles")
      .select("id, is_owner, is_admin, is_advocate_leader")
      .in("id", idArr);
    for (const r of roleRows ?? []) authorRoles[r.id as string] = forumRoleOf(r);
  }

  // A bot thread's date is the bill's, not the day the bot happened to post it.
  const { data: bill } =
    thread.system_generated && !thread.is_state_digest
      ? await supabase
          .from("bills")
          .select("id, bill_number, last_action, last_action_at")
          .eq("forum_thread_id", thread.id)
          .maybeSingle()
      : { data: null };

  // Check residents-only eligibility for replying
  let canReply = !!user && !thread.locked;
  let replyBlockReason: string | null = null;
  if (user && thread.residents_only && thread.state) {
    const isLocal = userState === thread.state;
    const { data: prof2 } = await supabase
      .from("profiles")
      .select("is_admin, is_owner, is_advocate_leader, is_shop_owner, is_medical_professional")
      .eq("id", user.id)
      .single();
    const isPrivileged =
      !!prof2?.is_admin || !!prof2?.is_owner || !!prof2?.is_advocate_leader ||
      !!prof2?.is_shop_owner || !!prof2?.is_medical_professional;
    if (!isLocal && !isPrivileged) {
      canReply = false;
      replyBlockReason = `This thread is for ${thread.state} residents only. Out-of-state replies are limited to advocate leaders, shop owners, and medical professionals.`;
    }
  }
  if (thread.locked) {
    canReply = false;
    replyBlockReason = "This thread is locked.";
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 lg:px-8">
      <a
        href={`/forum/${state}`}
        className="text-xs text-zinc-500 hover:text-emerald-400"
      >
        ← {state} forum
      </a>

      <header className="mt-2 mb-6">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            className={`rounded px-1.5 py-0.5 font-semibold ${TAG_COLORS[thread.tag as ForumTag] ?? "bg-zinc-900 text-zinc-300"}`}
          >
            {TAG_LABELS[thread.tag as ForumTag] ?? thread.tag}
          </span>
          {thread.locality && (
            <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-zinc-400">
              📍 {thread.locality}
            </span>
          )}
          {thread.residents_only && (
            <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-zinc-400">
              🔒 {state}-only replies
            </span>
          )}
          {thread.locked && (
            <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-zinc-500">
              Locked
            </span>
          )}
          {thread.author_state && thread.author_state !== state && (
            <span className="rounded bg-purple-950/40 px-1.5 py-0.5 text-purple-300">
              From {thread.author_state}
            </span>
          )}
        </div>
        <h1 className="mt-3 text-2xl font-bold sm:text-3xl">{thread.title}</h1>
        <p className="mt-1 text-xs text-zinc-500">
          {thread.author_id ? (
            <a href={`/profile/${thread.author_id}`} className="inline-flex items-center gap-1 text-zinc-300 hover:text-emerald-400">
              {authorNames[thread.author_id] ?? "Member"}
              <RoleTag role={authorTags[thread.author_id]} />
              {powerUsers.has(thread.author_id) && <PowerUserBadge />}
            </a>
          ) : (
            <span>{thread.system_generated ? "🤖 iKratom bot" : "Member"}</span>
          )}
          {thread.author_id && messageable.includes(thread.author_id) && (
            <MessageLink to={thread.author_id} name={authorNames[thread.author_id] ?? "Member"} className="ml-2 hover:text-emerald-400" />
          )}
          {" · "}
          {bill?.last_action_at
            ? `Last bill action ${new Date(bill.last_action_at).toLocaleDateString()}`
            : new Date(thread.created_at).toLocaleString()}
          {thread.edited_at && (
            <span>{thread.edited_by_moderator ? " · edited by a moderator" : " · edited"}</span>
          )}
        </p>
        {bill && isStaleBill(bill.last_action_at) && (
          <p className="mt-2 rounded-md border border-amber-900/40 bg-amber-950/20 px-3 py-2 text-xs text-amber-200">
            {bill.bill_number} hasn&apos;t moved since {new Date(bill.last_action_at!).toLocaleDateString()}, so it
            may be dead or stalled.{" "}
            <a href={`/bills/${bill.id}`} className="underline hover:text-amber-100">
              Check the bill
            </a>{" "}
            before acting on this thread.
          </p>
        )}
        {thread.moderation_status === "removed" && (
          <p className="mt-2 rounded-md border border-red-900/40 bg-red-950/30 px-3 py-2 text-xs text-red-300">
            Taken down. Only moderators can see this.
          </p>
        )}
      </header>

      <ThreadView
        thread={thread}
        posts={posts ?? []}
        authorNames={authorNames}
        authorTags={authorTags}
        threadState={state}
        currentUserId={user?.id ?? null}
        canReply={canReply}
        replyBlockReason={replyBlockReason}
        userIsCreator={userIsCreator}
        viewer={viewer}
        authorRoles={authorRoles}
        userReactions={userReactions}
        images={images}
        messageable={messageable}
      />
    </div>
  );
}
