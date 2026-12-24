"use client";

import { useRef, useState, useTransition } from "react";
import { createThread } from "@/modules/forum/actions";
import { TAG_LABELS, type ForumTag } from "@/modules/forum/types";
import { useSignIn } from "@/components/auth/SignInContext";
import { ErrorWithReport } from "@/components/ErrorWithReport";
import { ForumImagePicker } from "@/modules/forum/components/ForumImagePicker";
import { DraftNote, useForumDraft } from "@/modules/forum/use-forum-draft";
import { draftKey } from "@/lib/forum-images";
import { TagAssist } from "@/modules/tags/components/TagAssist";
import { useTagBox } from "@/modules/tags/use-tag-box";

const TAGS: ForumTag[] = ["general", "legislation", "news", "event", "meetup", "market"];

export function NewThreadForm({
  state,
  userIsLocal,
  communities,
  people,
}: {
  state: string;
  userIsLocal: boolean;
  communities: Array<{ id: string; slug: string; name: string; icon: string | null }>;
  /** Usernames that posted in this forum lately, for tag suggestions. */
  people: string[];
}) {
  const { user, requireSignIn } = useSignIn();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [residentsOnly, setResidentsOnly] = useState(false);
  // One saved draft per forum (PJ round 5 idea 4), with its images (bug 10).
  const draft = useForumDraft(draftKey("new", state));
  const input = useRef<HTMLTextAreaElement>(null);
  const tags = useTagBox({ place: { kind: "forum" }, people, text: draft.body, setText: (body) => draft.update({ body }), inputRef: input, maxLength: 20000 });

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const fd = new FormData(e.currentTarget);
    fd.set("state", state);
    if (!user) {
      const ok = await requireSignIn();
      if (!ok) return;
    }
    const checked = await tags.confirm(draft.body);
    if (!checked) return;
    fd.set("body", checked.text);
    for (const w of checked.words) fd.append("confirmed_words", w);
    // Success redirects to the new thread, so the draft is cleared first and
    // put back if the post is refused.
    const kept = { title: draft.title, body: checked.text, photoIds: draft.photoIds };
    draft.clear();
    startTransition(async () => {
      const result = await createThread(fd);
      if (result?.error) {
        setError(result.error);
        draft.update(kept);
      }
    });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-5">
      <div>
        <label className="block text-xs font-medium text-zinc-400">Title *</label>
        <input
          name="title"
          value={draft.title}
          onChange={(e) => draft.update({ title: e.target.value })}
          required
          maxLength={200}
          placeholder="What's on your mind?"
          className="mt-1 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 focus:border-emerald-500 focus:outline-none"
        />
      </div>

      <div>
        <label className="block text-xs font-medium text-zinc-400">Tag</label>
        <select
          name="tag"
          defaultValue="general"
          className="mt-1 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
        >
          {TAGS.map((t) => (
            <option key={t} value={t}>{TAG_LABELS[t]}</option>
          ))}
        </select>
      </div>

      {communities.length > 0 && (
        <div>
          <label className="block text-xs font-medium text-zinc-400">
            Community <span className="text-zinc-600">(optional — also list this thread in a topical community)</span>
          </label>
          <select
            name="community_id"
            defaultValue=""
            className="mt-1 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
          >
            <option value="">— None —</option>
            {communities.map((c) => (
              <option key={c.id} value={c.id}>
                {c.icon ? `${c.icon} ` : ""}{c.name}
              </option>
            ))}
          </select>
        </div>
      )}

      <div>
        <label className="block text-xs font-medium text-zinc-400">
          Body <span className="text-zinc-600">(optional — adds context)</span>
        </label>
        <TagAssist box={tags} />
        <textarea
          ref={input}
          name="body"
          value={draft.body}
          {...tags.input}
          onKeyDown={tags.onKeyDown}
          aria-label="Body"
          rows={8}
          maxLength={20000}
          placeholder="Background, links, what you want to discuss… (@ to tag someone)"
          className="mt-1 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
        />
        {user && <ForumImagePicker photoIds={draft.photoIds} onChange={(photoIds) => draft.update({ photoIds })} />}
      </div>

      <div>
        <label className="block text-xs font-medium text-zinc-400">
          Locality <span className="text-zinc-600">(optional — pin to a city/county)</span>
        </label>
        <input
          name="locality"
          maxLength={120}
          placeholder="Tulsa, OK  ·  or leave blank for state-wide"
          className="mt-1 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
        />
      </div>

      {userIsLocal && (
        <label className="flex items-start gap-2 rounded-md border border-zinc-800 bg-zinc-950/40 p-3 text-sm">
          <input
            type="checkbox"
            name="residents_only"
            checked={residentsOnly}
            onChange={(e) => setResidentsOnly(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-zinc-700 bg-zinc-950"
          />
          <span>
            <span className="font-medium">Local strategy — replies from {state} residents only</span>
            <span className="block text-xs text-zinc-500">
              Out-of-state advocates can read but not reply (shop owners, medical pros, and advocate leaders are exempt).
            </span>
          </span>
        </label>
      )}

      {error && (
        <ErrorWithReport message={error} kind="forum_post" errorCode={null} />
      )}

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-emerald-500 px-5 py-2 font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
        >
          {pending ? "Posting…" : !user ? "🔒 Sign in + post" : "Post thread"}
        </button>
        <a href={`/forum/${state}`} className="text-sm text-zinc-400 hover:text-emerald-400">
          Cancel
        </a>
        <DraftNote savedAt={draft.savedAt} onDiscard={draft.clear} />
      </div>
    </form>
  );
}
