"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createPost } from "@/modules/forum/actions";
import { ForumImagePicker } from "@/modules/forum/components/ForumImagePicker";
import { DraftNote, useForumDraft } from "@/modules/forum/use-forum-draft";
import { draftKey } from "@/lib/forum-images";

/**
 * Reply box for a thread or a post. Takes images (PJ round 5 bug 10) and keeps
 * a saved draft per thread, or per post for a nested reply (idea 4), so a long
 * reply survives leaving the page.
 */
export function ReplyForm({ threadId, threadState, parentPostId, placeholder, onPosted }: {
  threadId: string;
  threadState: string;
  parentPostId: string | null;
  placeholder: string;
  onPosted?: () => void;
}) {
  const router = useRouter();
  const draft = useForumDraft(draftKey("reply", threadId, parentPostId));
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!draft.body.trim()) return;
    const fd = new FormData();
    fd.set("thread_id", threadId);
    if (parentPostId) fd.set("parent_post_id", parentPostId);
    fd.set("body", draft.body);
    for (const id of draft.photoIds) fd.append("photo_ids", id);
    startTransition(async () => {
      const result = await createPost(fd);
      if (result.error) {
        setError(result.error);
      } else {
        draft.clear();
        if ("imagesHeld" in result && result.imagesHeld) {
          setNotice("Posted. Your images show once a moderator checks them (new accounts only).");
        }
        onPosted?.();
        router.refresh();
      }
    });
  }

  return (
    <form onSubmit={submit} className="mt-6">
      <textarea
        value={draft.body}
        onChange={(e) => draft.update({ body: e.target.value })}
        placeholder={placeholder}
        rows={4}
        maxLength={20000}
        className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
      />
      <ForumImagePicker photoIds={draft.photoIds} onChange={(photoIds) => draft.update({ photoIds })} />
      {error && (
        <p className="mt-2 rounded-md border border-red-900/40 bg-red-950/40 px-3 py-2 text-sm text-red-300">{error}</p>
      )}
      {notice && <p className="mt-2 text-xs text-amber-300">{notice}</p>}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-zinc-500">
          Posting as a {threadState}-state participant. Out-of-state posts get a badge.
        </p>
        <div className="flex items-center gap-3">
          <DraftNote savedAt={draft.savedAt} onDiscard={draft.clear} />
          <button
            type="submit"
            disabled={pending || !draft.body.trim()}
            className="rounded-md bg-emerald-500 px-4 py-1.5 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
          >
            {pending ? "Posting…" : "Post reply"}
          </button>
        </div>
      </div>
    </form>
  );
}
