import Link from "@/components/Link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { publicHandle, publicRole, type PublicRole } from "@/lib/public-handle";
import { RoleTag } from "@/components/RoleTag";
import { groupForViewer } from "@/modules/coalitions/moderation";
import { ReportButton } from "@/modules/reports/components/ReportButton";
import { groupForumImages } from "@/lib/forum-images";
import { messageTargetIds } from "@/modules/dm/message-targets";
import { MessageLink } from "@/modules/dm/components/MessageLink";
import { ForumImages } from "@/modules/forum/components/ForumImages";
import { PinButton, PostText, RemoveButton } from "./ThreadClient";
import { ReplyForm } from "./ReplyForm";
import { GroupPost, type GroupPostRow, type GroupPostViewer } from "./GroupPost";
import { GroupImage } from "../../GroupImage";

/**
 * One discussion in a coalition's private board (migration 0273). RLS returns
 * the thread only to members of that coalition (and site admins), so anyone
 * else gets a 404 rather than a hint that it exists.
 */
export const dynamic = "force-dynamic";

type Params = Promise<{ slug: string; threadId: string }>;

export const metadata = { robots: { index: false } };

export default async function CoalitionThreadPage({ params }: { params: Params }) {
  const { slug, threadId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(threadId)) notFound();
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) notFound();

  // Members, plus a read-only view for site moderators opening a report.
  const viewer = await groupForViewer(sb, slug, user.id);
  if (!viewer) notFound();
  const c = viewer.group;

  const [{ data: thread }, { data: postRows }, { data: imageRows }] = await Promise.all([
    sb.from("coalition_threads")
      .select("id, title, body, author_id, created_at, pinned_at, photo_id, edited_at")
      .eq("id", threadId).eq("coalition_id", c.id).is("deleted_at", null).maybeSingle(),
    sb.from("coalition_posts")
      .select("id, body, author_id, created_at, photo_id, edited_at, parent_post_id")
      .eq("thread_id", threadId).is("deleted_at", null)
      .order("created_at", { ascending: true }).limit(500),
    // Active pictures for members; a held one only for its author and admins (RLS, 0372).
    sb.from("coalition_post_images")
      .select("photo_id, post_id, position, status")
      .eq("thread_id", threadId).neq("status", "removed").limit(1000),
  ]);
  if (!thread) notFound();
  const isMember = !viewer.moderator;

  const images = groupForumImages((imageRows ?? []) as { photo_id: string; post_id: string | null; position: number; status: string }[]);
  const posts = (postRows ?? []) as GroupPostRow[];
  const ids = [...new Set([user.id, thread.author_id, ...posts.map((p) => p.author_id)])];
  const handles = new Map<string, string>();
  const tags = new Map<string, PublicRole>();
  // Names, and who gets a Message button, each in one call for the page.
  const [{ data: profs }, targets] = await Promise.all([
    sb.rpc("get_public_profiles", { p_ids: ids }),
    messageTargetIds(sb, ids),
  ]);
  const canMessage = new Set(targets);
  for (const p of (profs ?? []) as { id: string; username: string | null; state: string | null; is_admin?: boolean | null; is_advocate_leader?: boolean | null }[]) {
    handles.set(p.id, publicHandle(p));
    const tag = publicRole(p);
    if (tag) tags.set(p.id, tag);
  }
  const canModerate = viewer.role === "owner" || viewer.role === "admin";
  const who = (id: string) => handles.get(id) ?? "@member";
  const reader: GroupPostViewer = {
    id: user.id, username: handles.get(user.id)?.replace(/^@/, "").toLowerCase() ?? null, isMember, canModerate,
  };
  // An answer sits under the reply it answers. If that reply is gone, it moves up.
  const shown = new Set(posts.map((p) => p.id));
  const answers = (id: string) => posts.filter((p) => p.parent_post_id === id);
  const topLevel = posts.filter((p) => !p.parent_post_id || !shown.has(p.parent_post_id));
  const card = (p: GroupPostRow, canReply: boolean) => (
    <GroupPost post={p} slug={c.slug} threadId={thread.id} author={who(p.author_id)} role={tags.get(p.author_id)}
      canMessage={canMessage.has(p.author_id)} images={images[p.id]} viewer={reader} canReply={canReply} />
  );
  const when = (iso: string) => new Date(iso).toLocaleString();

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 lg:px-8">
      <Link href={`/coalitions/${c.slug}#discussion`} className="text-xs text-zinc-500 hover:text-emerald-400">
        ← {c.name}
      </Link>
      {viewer.moderator && (
        <p className="mt-2 rounded border border-amber-700/50 bg-amber-950/20 px-3 py-2 text-xs text-amber-200">
          Moderator view: you aren&apos;t a member of this group. Read-only; act from the reports queue.
        </p>
      )}

      <article className="mt-3 rounded-lg border border-zinc-800 bg-zinc-950/40 p-4">
        <h1 className="text-2xl font-bold text-zinc-100">{thread.title}</h1>
        <p className="mt-1 text-[11px] text-zinc-500">
          {who(thread.author_id)}<RoleTag role={tags.get(thread.author_id)} /> · {when(thread.created_at)}{thread.edited_at && " · edited"}
          {canMessage.has(thread.author_id) && <MessageLink to={thread.author_id} name={who(thread.author_id)} className="ml-2 text-zinc-500 hover:text-emerald-400" />}
        </p>
        {thread.photo_id && <GroupImage id={thread.photo_id} />}
        <PostText
          slug={c.slug}
          kind="thread"
          id={thread.id}
          title={thread.title}
          body={thread.body}
          canEdit={isMember && thread.author_id === user.id}
          me={reader.username}
        />
        <ForumImages images={images.thread} />
        {(thread.author_id === user.id || canModerate) && (
          <RemoveButton slug={c.slug} kind="thread" id={thread.id} redirectTo={`/coalitions/${c.slug}#discussion`} />
        )}
        {canModerate && <PinButton slug={c.slug} threadId={thread.id} pinned={!!thread.pinned_at} />}
        {isMember && thread.author_id !== user.id && <ReportButton targetType="group_thread" targetId={thread.id} className="ml-3 text-[11px] text-zinc-500 hover:text-amber-300" />}
      </article>

      <ul className="mt-4 space-y-2">
        {topLevel.map((p) => (
          <li key={p.id}>
            {card(p, isMember)}
            {answers(p.id).map((a) => <div key={a.id} className="ml-3 mt-2 sm:ml-8">{card(a, false)}</div>)}
          </li>
        ))}
      </ul>

      {isMember && <div id="reply" className="scroll-mt-20"><ReplyForm slug={c.slug} threadId={thread.id} /></div>}
    </div>
  );
}
