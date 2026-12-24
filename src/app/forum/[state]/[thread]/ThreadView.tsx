"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { publicHandle, publicRole, type PublicRole } from "@/lib/public-handle";
import { useRouter } from "next/navigation";
import { toggleReaction } from "@/modules/forum/actions";
import { ForumImages } from "@/modules/forum/components/ForumImages";
import type { ForumImageRef } from "@/lib/forum-images";
import { ReplyForm } from "./ReplyForm";
import { PostCard, ReactionBtn } from "./PostCard";
import type { PostRow, ThreadRow } from "@/modules/forum/types";
import { TaggedMarkdown } from "@/modules/tags/components/TaggedMarkdown";
import { useMessageTargets } from "@/modules/dm/use-message-targets";
import { ReportButton } from "@/modules/forum/components/ReportButton";
import { ContentButtons, EditForm, ThreadModButtons } from "@/modules/forum/components/ContentControls";
import { forumRights, type ForumRole, type ForumViewer } from "@/lib/forum-permissions";
import { createClient } from "@/lib/supabase/client";

type ReactionRow = { target_type: string; target_id: string; reaction: string };

export function ThreadView({
  thread,
  posts,
  authorNames,
  authorTags = {},
  threadState,
  currentUserId,
  canReply,
  replyBlockReason,
  userIsCreator,
  viewer,
  authorRoles,
  userReactions: initialReactions,
  images = {},
  messageable = [],
}: {
  thread: ThreadRow;
  posts: PostRow[];
  authorNames: Record<string, string>;
  /** Leader / Admin tags by author id, from get_public_profiles. */
  authorTags?: Record<string, PublicRole>;
  threadState: string;
  currentUserId: string | null;
  canReply: boolean;
  replyBlockReason: string | null;
  userIsCreator: boolean;
  viewer: ForumViewer;
  authorRoles: Record<string, ForumRole>;
  userReactions: ReactionRow[];
  /** Images by "thread" (the opening post) or reply id (0349). */
  images?: Record<string, ForumImageRef[]>;
  /** Authors the viewer may message, worked out by the page in one call. */
  messageable?: string[];
}) {
  const router = useRouter();
  const [reactions, setReactions] = useState<ReactionRow[]>(initialReactions);
  const [, startTransition] = useTransition();
  // Live posts list — appends new replies via Supabase Realtime
  const [livePosts, setLivePosts] = useState<PostRow[]>(posts);
  const [editingThread, setEditingThread] = useState(false);
  // An edit or delete comes back as new props from router.refresh().
  useEffect(() => setLivePosts(posts), [posts]);
  const [authorNamesLocal, setAuthorNamesLocal] = useState<Record<string, string>>(authorNames);
  const [authorTagsLocal, setAuthorTagsLocal] = useState<Record<string, PublicRole>>(authorTags);
  // Authors we've already resolved — a ref (not state) so the realtime handler
  // can dedup without the effect depending on authorNamesLocal. Depending on it
  // tore down + recreated the channel on every name fetch (churn, and messages
  // arriving during the resubscribe gap could be missed).
  const knownAuthorsRef = useRef<Set<string>>(new Set(Object.keys(authorNames)));

  // The page answered for the authors it loaded; only someone new is asked about.
  const canMessage = useMessageTargets(
    livePosts.map((p) => p.author_id), currentUserId, { asked: Object.keys(authorNames), ok: messageable },
  );

  // Subscribe to new posts on this thread
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel(`thread:${thread.id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "forum_posts",
          filter: `thread_id=eq.${thread.id}`,
        },
        async (payload) => {
          const newPost = payload.new as PostRow;
          setLivePosts((prev) => {
            if (prev.some((p) => p.id === newPost.id)) return prev;
            return [...prev, newPost];
          });
          // Fetch author display name lazily — deduped via the ref so rapid
          // posts from the same author don't each fire an RPC.
          if (newPost.author_id && !knownAuthorsRef.current.has(newPost.author_id)) {
            knownAuthorsRef.current.add(newPost.author_id);
            const { data } = await supabase.rpc("get_public_profile", { p_id: newPost.author_id });
            const name = publicHandle(data?.[0]);
            setAuthorNamesLocal((prev) => ({ ...prev, [newPost.author_id!]: name }));
            const tag = publicRole(data?.[0]);
            if (tag) setAuthorTagsLocal((prev) => ({ ...prev, [newPost.author_id!]: tag }));
          }
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [thread.id]);

  function hasReaction(type: "thread" | "post", id: string, reaction: "upvote" | "helpful") {
    return reactions.some(
      (r) => r.target_type === type && r.target_id === id && r.reaction === reaction
    );
  }

  function react(type: "thread" | "post", id: string, reaction: "upvote" | "helpful") {
    const has = hasReaction(type, id, reaction);
    // Optimistic update
    if (has) {
      setReactions((s) =>
        s.filter((r) => !(r.target_type === type && r.target_id === id && r.reaction === reaction))
      );
    } else {
      setReactions((s) => [...s, { target_type: type, target_id: id, reaction }]);
    }
    startTransition(async () => {
      await toggleReaction({ targetType: type, targetId: id, reaction });
      router.refresh();
    });
  }

  // Top-level posts vs replies — sourced from live state (initialPosts + realtime appends).
  // Filter out: self-deletes, mod removals (RLS already handles non-author non-mod
  // visibility, but a fresh realtime append could include a removed row from the
  // author's own session).
  const visiblePosts = livePosts.filter((p) => {
    if (p.deleted_at) return false;
    if (p.moderation_status === "removed") return false;
    return true;
  });
  // A reply outlives the post it answered: if that post is gone, it moves up.
  const visibleIds = new Set(visiblePosts.map((p) => p.id));
  const topLevel = visiblePosts.filter((p) => !p.parent_post_id || !visibleIds.has(p.parent_post_id));
  const rightsFor = (authorId: string | null, status?: string | null) =>
    forumRights(viewer, {
      authorId,
      authorRole: (authorId && authorRoles[authorId]) || "member",
      isBot: !authorId && !!thread.system_generated,
      status,
      threadLocked: thread.locked,
    });
  const threadRights = forumRights(viewer, {
    authorId: thread.author_id,
    authorRole: (thread.author_id && authorRoles[thread.author_id]) || "member",
    isBot: !!thread.system_generated,
    status: thread.moderation_status,
    threadLocked: thread.locked,
  });
  // A comment with no author is the bot's, in a state's running bill thread.
  const nameOf = (id: string | null) =>
    id ? (authorNamesLocal[id] ?? "Member") : thread.system_generated ? "🤖 iKratom bot" : "Member";
  // Tag suggestions: only people already in this thread.
  const people = [...new Set(Object.entries(authorNamesLocal)
    .filter(([id, name]) => id !== currentUserId && name.startsWith("@"))
    .map(([, name]) => name.slice(1).toLowerCase()))];
  const repliesByParent = new Map<string, PostRow[]>();
  for (const p of visiblePosts) {
    if (p.parent_post_id) {
      if (!repliesByParent.has(p.parent_post_id)) repliesByParent.set(p.parent_post_id, []);
      repliesByParent.get(p.parent_post_id)!.push(p);
    }
  }

  return (
    <div>
      {/* Thread body */}
      {editingThread ? (
        <EditForm
          targetType="thread"
          targetId={thread.id}
          title={thread.title}
          body={thread.body ?? ""}
          people={people}
          asModerator={thread.author_id !== viewer.id}
          onDone={() => setEditingThread(false)}
        />
      ) : (
        thread.body && (
          <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-5 text-sm text-zinc-200">
            <TaggedMarkdown>{thread.body}</TaggedMarkdown>
          </div>
        )
      )}
      <ForumImages images={images.thread} />

      {/* Thread reactions + spawn-campaign */}
      <div className="mt-3 flex flex-wrap items-center gap-3 border-b border-zinc-800 pb-4">
        <ReactionBtn
          type="thread"
          id={thread.id}
          reaction="upvote"
          count={thread.upvote_count + (hasReaction("thread", thread.id, "upvote") && !initialReactions.some((r) => r.target_type === "thread" && r.target_id === thread.id && r.reaction === "upvote") ? 1 : 0)}
          active={hasReaction("thread", thread.id, "upvote")}
          onClick={() => react("thread", thread.id, "upvote")}
          disabled={!currentUserId}
          icon="↑"
          label="Upvote"
        />
        <ReactionBtn
          type="thread"
          id={thread.id}
          reaction="helpful"
          count={thread.helpful_count}
          active={hasReaction("thread", thread.id, "helpful")}
          onClick={() => react("thread", thread.id, "helpful")}
          disabled={!currentUserId}
          icon="★"
          label="Helpful"
        />
        <span className="text-xs text-zinc-500">·</span>
        <span className="text-xs text-zinc-500">{thread.post_count} replies</span>
        <span className="flex flex-wrap items-center gap-3 text-xs">
          <ContentButtons
            targetType="thread"
            targetId={thread.id}
            rights={threadRights}
            onEdit={() => setEditingThread(true)}
            afterDeleteHref={`/forum/${threadState}`}
          />
          {viewer.canModerate && (
            <ThreadModButtons threadId={thread.id} locked={thread.locked} pinned={thread.pinned} />
          )}
          {currentUserId && thread.author_id !== currentUserId && (
            <ReportButton targetType="thread" targetId={thread.id} />
          )}
        </span>

        {userIsCreator && (
          <a
            href={`/admin/campaigns/new?from_thread=${thread.id}`}
            className="ml-auto rounded-md border border-emerald-700/50 px-3 py-1.5 text-xs text-emerald-300 hover:border-emerald-500"
            title="Spawn a campaign from this thread"
          >
            ✨ Turn into campaign
          </a>
        )}
      </div>

      {/* Reply form */}
      {currentUserId ? (
        canReply ? (
          <ReplyForm threadId={thread.id} threadState={threadState} parentPostId={null} placeholder="Add to the discussion… (@ to tag)" people={people} />
        ) : (
          <div className="mt-6 rounded-md border border-amber-900/40 bg-amber-950/20 p-3 text-sm text-amber-200">
            {replyBlockReason}
          </div>
        )
      ) : (
        <div className="mt-6 rounded-md border border-zinc-800 bg-zinc-950/40 p-3 text-sm text-zinc-400">
          <a href="/login" className="text-emerald-400 hover:underline">Sign in</a> to reply.
        </div>
      )}

      {/* Replies */}
      {topLevel.length > 0 && (
        <ul className="mt-8 space-y-4">
          {topLevel.map((p) => (
            <li key={p.id}>
              <PostCard
                post={p}
                authorName={nameOf(p.author_id)}
                authorTag={p.author_id ? authorTagsLocal[p.author_id] : undefined}
                canMessage={!!p.author_id && canMessage.has(p.author_id)}
                people={people}
                threadState={threadState}
                hasUpvote={hasReaction("post", p.id, "upvote")}
                hasHelpful={hasReaction("post", p.id, "helpful")}
                onReact={(reaction) => react("post", p.id, reaction)}
                canReply={canReply}
                currentUserId={currentUserId}
                isOwnPost={p.author_id === currentUserId}
                rights={rightsFor(p.author_id, p.moderation_status)}
                images={images[p.id]}
              />

              {/* One level of replies under this post */}
              {(repliesByParent.get(p.id) ?? []).map((r) => (
                <div key={r.id} className="ml-3 mt-3 sm:ml-8">
                  <PostCard
                    post={r}
                    authorName={nameOf(r.author_id)}
                    authorTag={r.author_id ? authorTagsLocal[r.author_id] : undefined}
                    canMessage={!!r.author_id && canMessage.has(r.author_id)}
                    people={people}
                    threadState={threadState}
                    hasUpvote={hasReaction("post", r.id, "upvote")}
                    hasHelpful={hasReaction("post", r.id, "helpful")}
                    onReact={(reaction) => react("post", r.id, reaction)}
                    canReply={false}  // no nested replies (Reddit-flat = one level)
                    currentUserId={currentUserId}
                    isOwnPost={r.author_id === currentUserId}
                    rights={rightsFor(r.author_id, r.moderation_status)}
                    images={images[r.id]}
                  />
                </div>
              ))}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
