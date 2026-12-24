"use client";

import { useState } from "react";
import type { PublicRole } from "@/lib/public-handle";
import type { ForumRights } from "@/lib/forum-permissions";
import type { ForumImageRef } from "@/lib/forum-images";
import { RoleTag } from "@/components/RoleTag";
import { MessageLink } from "@/modules/dm/components/MessageLink";
import { ContentButtons, EditForm } from "@/modules/forum/components/ContentControls";
import { ForumImages } from "@/modules/forum/components/ForumImages";
import { ReportButton } from "@/modules/forum/components/ReportButton";
import type { PostRow } from "@/modules/forum/types";
import { TaggedMarkdown } from "@/modules/tags/components/TaggedMarkdown";
import { ReplyForm } from "./ReplyForm";

/** One reply in a forum thread, with its reactions, tools and reply box. */
export function PostCard({
  post,
  authorName,
  authorTag,
  canMessage,
  people,
  threadState,
  hasUpvote,
  hasHelpful,
  onReact,
  canReply,
  currentUserId,
  isOwnPost,
  rights,
  images,
}: {
  post: PostRow;
  authorName: string;
  authorTag?: PublicRole;
  /** The viewer may message this author (message_targets). */
  canMessage: boolean;
  /** Usernames in this thread, for tag suggestions. */
  people: string[];
  threadState: string;
  hasUpvote: boolean;
  hasHelpful: boolean;
  onReact: (reaction: "upvote" | "helpful") => void;
  canReply: boolean;
  currentUserId: string | null;
  isOwnPost: boolean;
  rights: ForumRights;
  images?: ForumImageRef[];
}) {
  const [showReply, setShowReply] = useState(false);
  const [editing, setEditing] = useState(false);
  const isFromOutOfState = post.author_state && post.author_state !== threadState;
  const isInReview = isOwnPost && post.moderation_status && post.moderation_status !== "approved";

  return (
    <div
      id={`post-${post.id}`}
      className={`scroll-mt-20 rounded-lg border p-4 target:border-amber-500 ${
        isInReview
          ? "border-amber-700/40 bg-amber-950/10"
          : "border-zinc-800 bg-zinc-950/40"
      }`}
    >
      {isInReview && (
        <div className="mb-3 rounded-md border border-amber-700/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">
          ⏳ Your post is in review
          {post.moderation_status === "auto_flagged" && " — looks like it contains a link or contact info that needs a moderator's OK"}
          {post.moderation_status === "pending" && " — first few posts are reviewed before they go live"}
          {post.moderation_status === "user_flagged" && " — another member reported this; a moderator will check"}
          . Only you and moderators can see it.
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500">
        {post.author_id ? (
          <a href={`/profile/${post.author_id}`} className="font-medium text-zinc-300 hover:text-emerald-400">
            {authorName}
          </a>
        ) : (
          <span className="font-medium text-zinc-300">{authorName}</span>
        )}
        <RoleTag role={authorTag} />
        {canMessage && post.author_id && <MessageLink to={post.author_id} name={authorName} />}
        {isFromOutOfState && (
          <span className="rounded bg-purple-950/40 px-1.5 py-0.5 text-purple-300">
            From {post.author_state}
          </span>
        )}
        <span>·</span>
        <span>{timeAgo(post.created_at)}</span>
        {post.edited_at && <span>{post.edited_by_moderator ? "· edited by a moderator" : "· edited"}</span>}
      </div>
      {editing ? (
        <EditForm
          targetType="post"
          targetId={post.id}
          body={post.body}
          people={people}
          asModerator={!isOwnPost}
          onDone={() => setEditing(false)}
        />
      ) : (
        <div className="mt-2 text-sm text-zinc-200">
          <TaggedMarkdown>{post.body}</TaggedMarkdown>
        </div>
      )}
      <ForumImages images={images} />
      <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
        <ReactionBtn
          type="post"
          id={post.id}
          reaction="upvote"
          count={post.upvote_count}
          active={hasUpvote}
          onClick={() => onReact("upvote")}
          disabled={!currentUserId}
          icon="↑"
          label="Upvote"
        />
        <ReactionBtn
          type="post"
          id={post.id}
          reaction="helpful"
          count={post.helpful_count}
          active={hasHelpful}
          onClick={() => onReact("helpful")}
          disabled={!currentUserId}
          icon="★"
          label="Helpful"
        />
        {canReply && (
          <button
            onClick={() => setShowReply((v) => !v)}
            className="text-zinc-500 hover:text-emerald-400"
          >
            {showReply ? "Cancel" : "Reply"}
          </button>
        )}
        <ContentButtons targetType="post" targetId={post.id} rights={rights} onEdit={() => setEditing(true)} />
        {currentUserId && !isOwnPost && (
          <ReportButton targetType="post" targetId={post.id} />
        )}
      </div>

      {showReply && (
        <div className="mt-3">
          <ReplyForm
            threadId={post.thread_id}
            threadState={threadState}
            parentPostId={post.id}
            placeholder="Reply to this post… (@ to tag)"
            people={people}
            onPosted={() => setShowReply(false)}
          />
        </div>
      )}
    </div>
  );
}

export function ReactionBtn({
  count, active, onClick, disabled, icon, label,
}: {
  type: string; id: string; reaction: string;
  count: number; active: boolean;
  onClick: () => void; disabled?: boolean; icon: string; label: string;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={disabled ? "Sign in to react" : label}
      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs transition disabled:opacity-50 disabled:cursor-not-allowed ${
        active
          ? "bg-emerald-500 font-semibold text-zinc-950"
          : "border border-zinc-800 text-zinc-400 hover:border-emerald-500 hover:text-emerald-300"
      }`}
    >
      <span>{icon}</span>
      <span>{count}</span>
    </button>
  );
}

function timeAgo(iso: string): string {
  const sec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (sec < 60) return "just now";
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  const days = Math.floor(sec / 86400);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}
