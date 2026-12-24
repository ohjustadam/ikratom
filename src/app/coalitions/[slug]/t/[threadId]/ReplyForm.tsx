"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { replyCoalitionThread } from "@/modules/coalitions/discussion-actions";
import { GROUP_POST_MAX } from "@/modules/coalitions/limits";
import { ForumImagePicker } from "@/modules/forum/components/ForumImagePicker";
import { TagAssist } from "@/modules/tags/components/TagAssist";
import { useTagBox } from "@/modules/tags/use-tag-box";
import { PostLengthNote } from "../../PostLengthNote";

/** Reply box under a group discussion, or under one reply when `parentPostId` is set. */
export function ReplyForm({ slug, threadId, parentPostId = null, placeholder = "Write a reply… (@ to tag)", onPosted }: {
  slug: string;
  threadId: string;
  parentPostId?: string | null;
  placeholder?: string;
  onPosted?: () => void;
}) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [photoIds, setPhotoIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const input = useRef<HTMLTextAreaElement>(null);
  const tags = useTagBox({ place: { kind: "group", slug }, people: [], text: body, setText: setBody, inputRef: input });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const ok = await tags.confirm(body);
    if (!ok) return;
    startTransition(async () => {
      const res = await replyCoalitionThread(slug, threadId, ok.text, { parentPostId, photoIds, confirmedWords: ok.words });
      if (!res.ok) { setError(res.error); return; }
      setBody("");
      setPhotoIds([]);
      if (res.imagesHeld) setNotice("Posted. Your pictures show once a moderator checks them (new accounts only).");
      else onPosted?.();
      router.refresh();
    });
  }

  return (
    <form onSubmit={submit} className="mt-4 space-y-2">
      <TagAssist box={tags} />
      <textarea
        ref={input}
        value={body}
        {...tags.input}
        onKeyDown={tags.onKeyDown}
        rows={3}
        placeholder={placeholder}
        aria-label="Reply"
        className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none"
      />
      <PostLengthNote length={body.trim().length} />
      <ForumImagePicker kind="group" photoIds={photoIds} onChange={setPhotoIds} />
      {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
      {notice && <p className="text-xs text-amber-300">{notice}</p>}
      <button
        type="submit"
        disabled={pending || (!body.trim() && photoIds.length === 0) || body.trim().length > GROUP_POST_MAX}
        className="rounded-md bg-emerald-500 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
      >
        {pending ? "Posting…" : "Reply"}
      </button>
    </form>
  );
}

/** "Reply" under one post: opens a box whose answer sits right below that post. */
export function ReplyToPost({ slug, threadId, postId, author }: { slug: string; threadId: string; postId: string; author: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
        aria-label={open ? "Close the reply box" : `Reply to ${author}`}
        className="mr-3 mt-2 text-[11px] text-zinc-500 underline decoration-dotted hover:text-emerald-400">
        {open ? "Cancel" : "Reply"}
      </button>
      {open && (
        <ReplyForm slug={slug} threadId={threadId} parentPostId={postId} placeholder={`Reply to ${author}…`} onPosted={() => setOpen(false)} />
      )}
    </>
  );
}
