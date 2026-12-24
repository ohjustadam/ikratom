"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createCoalitionThread } from "@/modules/coalitions/discussion-actions";
import { ForumImagePicker } from "@/modules/forum/components/ForumImagePicker";
import { TagAssist } from "@/modules/tags/components/TagAssist";
import { useTagBox } from "@/modules/tags/use-tag-box";
import { PostLengthNote } from "./PostLengthNote";
import { GROUP_POST_MAX, GROUP_TITLE_MAX } from "@/modules/coalitions/limits";

/**
 * "Start a discussion" for a coalition's private board. The welcome checklist
 * opens it pre-filled: a member's hello, or an organizer's pinned welcome post.
 * The header's Post button opens it empty. The title is optional
 * (threadTitle): the first line of the message stands in for it.
 */
export function NewThreadForm({ slug, prefill }: {
  slug: string;
  prefill?: { title: string; body: string; pin?: boolean } | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(!!prefill);
  const [title, setTitle] = useState(prefill?.title ?? "");
  const [body, setBody] = useState(prefill?.body ?? "");
  const [photoIds, setPhotoIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const input = useRef<HTMLTextAreaElement>(null);
  const tags = useTagBox({ place: { kind: "group", slug }, people: [], text: body, setText: setBody, inputRef: input });

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-md bg-emerald-500 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-emerald-400"
      >
        + Start a discussion
      </button>
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const ok = await tags.confirm(body);
    if (!ok) return;
    startTransition(async () => {
      const res = await createCoalitionThread(slug, title, ok.text, { pin: !!prefill?.pin, photoIds, confirmedWords: ok.words });
      if (!res.ok) { setError(res.error); return; }
      router.push(`/coalitions/${slug}/t/${res.id}`);
    });
  }

  return (
    <form onSubmit={submit} className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-950/40 p-3">
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        maxLength={GROUP_TITLE_MAX}
        placeholder="Topic (optional: your first line is used)"
        aria-label="Discussion title"
        className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none"
      />
      <TagAssist box={tags} />
      <textarea
        ref={input}
        value={body}
        {...tags.input}
        onKeyDown={tags.onKeyDown}
        rows={4}
        autoFocus={!!prefill && !prefill.title && !prefill.body}
        placeholder="What do you want the group to know or do? (@ to tag)"
        aria-label="Discussion message"
        className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none"
      />
      <PostLengthNote length={body.trim().length} />
      <ForumImagePicker kind="group" photoIds={photoIds} onChange={setPhotoIds} />
      {error && <p className="text-xs text-red-300">{error}</p>}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={pending || body.trim().length > GROUP_POST_MAX}
          className="rounded-md bg-emerald-500 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
        >
          {pending ? "Posting…" : prefill?.pin ? "Post and pin" : "Post"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="px-3 py-2 text-sm text-zinc-400 hover:text-zinc-200">
          Cancel
        </button>
      </div>
    </form>
  );
}
