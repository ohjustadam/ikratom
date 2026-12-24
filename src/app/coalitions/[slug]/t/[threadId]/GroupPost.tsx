import type { PublicRole } from "@/lib/public-handle";
import type { ForumImageRef } from "@/lib/forum-images";
import { RoleTag } from "@/components/RoleTag";
import { MessageLink } from "@/modules/dm/components/MessageLink";
import { ForumImages } from "@/modules/forum/components/ForumImages";
import { ReportButton } from "@/modules/reports/components/ReportButton";
import { GroupImage } from "../../GroupImage";
import { PostText, RemoveButton } from "./ThreadClient";
import { ReplyToPost } from "./ReplyForm";

export type GroupPostRow = {
  id: string; body: string; author_id: string; created_at: string; photo_id: string | null;
  edited_at: string | null; parent_post_id: string | null;
};

/** What every post on the page needs to know about the person reading it. */
export type GroupPostViewer = { id: string; username: string | null; isMember: boolean; canModerate: boolean };

/** One reply in a group discussion. */
export function GroupPost({ post, slug, threadId, author, role, canMessage, images, viewer, canReply }: {
  post: GroupPostRow;
  slug: string;
  threadId: string;
  author: string;
  role?: PublicRole;
  canMessage: boolean;
  images?: ForumImageRef[];
  viewer: GroupPostViewer;
  /** Only on replies to the discussion itself: answers sit one level deep. */
  canReply: boolean;
}) {
  const own = post.author_id === viewer.id;
  return (
    <div id={`post-${post.id}`} className="scroll-mt-20 rounded-lg border border-zinc-800 bg-zinc-950/30 p-3 target:border-amber-500">
      <p className="text-[11px] text-zinc-500">
        {author}<RoleTag role={role} /> · {new Date(post.created_at).toLocaleString()}{post.edited_at && " · edited"}
        {canMessage && <MessageLink to={post.author_id} name={author} className="ml-2 text-zinc-500 hover:text-emerald-400" />}
      </p>
      {post.photo_id && <GroupImage id={post.photo_id} />}
      <PostText slug={slug} kind="post" id={post.id} body={post.body} canEdit={viewer.isMember && own} me={viewer.username} />
      <ForumImages images={images} />
      {(own || viewer.canModerate) && <span className="mr-3"><RemoveButton slug={slug} kind="post" id={post.id} /></span>}
      {viewer.isMember && !own && <ReportButton targetType="group_post" targetId={post.id} className="mr-3 mt-2 text-[11px] text-zinc-500 hover:text-amber-300" />}
      {canReply && <ReplyToPost slug={slug} threadId={threadId} postId={post.id} author={author} />}
    </div>
  );
}
