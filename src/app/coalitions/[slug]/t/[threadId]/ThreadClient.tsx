"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { editCoalitionPost, removeCoalitionPost } from "@/modules/coalitions/discussion-actions";
import { pinThread } from "@/modules/coalitions/home-actions";
import { TagAssist } from "@/modules/tags/components/TagAssist";
import { TagText } from "@/modules/tags/components/TagText";
import { useTagBox } from "@/modules/tags/use-tag-box";
import { PostLengthNote } from "../../PostLengthNote";
import { GROUP_POST_MAX, GROUP_TITLE_MAX } from "@/modules/coalitions/limits";

/** A post's words, with an Edit button for its author. */
export function PostText({ slug, kind, id, title, body, canEdit, me }: {
  slug: string;
  kind: "thread" | "post";
  id: string;
  title?: string;
  body: string;
  canEdit: boolean;
  /** The reader's own username, so a tag of them stands out. */
  me: string | null;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [newTitle, setNewTitle] = useState(title ?? "");
  const [newBody, setNewBody] = useState(body);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const input = useRef<HTMLTextAreaElement>(null);
  const tags = useTagBox({ place: { kind: "group", slug }, people: [], text: newBody, setText: setNewBody, inputRef: input, previousText: body });

  if (!editing) {
    return (
      <>
        {body && <p className="mt-2 whitespace-pre-wrap text-sm text-zinc-200"><TagText body={body} me={me} /></p>}
        {canEdit && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="mr-3 mt-2 text-[11px] text-zinc-500 underline decoration-dotted hover:text-emerald-400"
          >
            Edit
          </button>
        )}
      </>
    );
  }

  async function save() {
    setError(null);
    const ok = await tags.confirm(newBody);
    if (!ok) return;
    startTransition(async () => {
      const res = await editCoalitionPost(slug, kind, id, { title: newTitle, body: ok.text, confirmedWords: ok.words });
      if (!res.ok) { setError(res.error ?? "Couldn't save that."); return; }
      setEditing(false);
      router.refresh();
    });
  }

  return (
    <div className="mt-2 space-y-2">
      {kind === "thread" && (
        <input
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          maxLength={GROUP_TITLE_MAX}
          aria-label="Discussion title"
          className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none"
        />
      )}
      <TagAssist box={tags} />
      <textarea
        ref={input}
        value={newBody}
        {...tags.input}
        onKeyDown={tags.onKeyDown}
        rows={4}
        aria-label="Your post"
        className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none"
      />
      <PostLengthNote length={newBody.trim().length} />
      {error && <p className="text-xs text-red-300">{error}</p>}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={pending || newBody.trim().length > GROUP_POST_MAX}
          className="rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
        >
          {pending ? "Saving…" : "Save"}
        </button>
        <button type="button" onClick={() => setEditing(false)} className="text-xs text-zinc-400 hover:text-zinc-200">
          Cancel
        </button>
      </div>
    </div>
  );
}

/** "Remove": shown to the author and the group's owner/admins (RLS enforces it). */
export function RemoveButton({ slug, kind, id, redirectTo }: { slug: string; kind: "thread" | "post"; id: string; redirectTo?: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="mt-2 inline-flex items-center gap-2">
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          if (!window.confirm(kind === "thread" ? "Remove this whole discussion?" : "Remove this reply?")) return;
          startTransition(async () => {
            const res = await removeCoalitionPost(slug, kind, id);
            if (!res.ok) { setError(res.error ?? "Couldn't remove it."); return; }
            if (redirectTo) router.push(redirectTo);
            else router.refresh();
          });
        }}
        className="text-[11px] text-zinc-500 underline decoration-dotted hover:text-red-300"
      >
        Remove
      </button>
      {error && <span className="text-[11px] text-red-300">{error}</span>}
    </span>
  );
}

/** Organizers pin one discussion (e.g. the welcome post) to the top of the board. */
export function PinButton({ slug, threadId, pinned }: { slug: string; threadId: string; pinned: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <span className="ml-3 inline-flex items-center gap-2">
      <button type="button" disabled={pending} className="text-[11px] text-amber-400/80 hover:text-amber-300"
        onClick={() => startTransition(async () => {
          setError(null);
          const res = await pinThread(slug, threadId, !pinned);
          if (!res.ok) { setError(res.error ?? "Couldn't change that."); return; }
          router.refresh();
        })}>
        {pending ? "…" : pinned ? "📌 Unpin" : "📌 Pin to top"}
      </button>
      {error && <span className="text-[11px] text-amber-300">{error}</span>}
    </span>
  );
}
