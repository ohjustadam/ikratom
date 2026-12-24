"use client";

import { useEffect, useRef } from "react";
import type { TagBox } from "../use-tag-box";
import type { TagCheck } from "../types";

// The Lounge window sets its own colours (--lc-*); everywhere else these fall
// back to the site's, which follow light and dark by themselves.
const line = "border-[var(--lc-border,var(--color-zinc-700))]";
const surface = "bg-[var(--lc-surface,var(--color-zinc-900))]";
const words = "text-[var(--lc-text,var(--color-zinc-200))]";
const quiet = "text-[var(--lc-muted,var(--color-zinc-400))]";
const plain = `min-h-10 rounded-md border ${line} px-3 text-sm ${words} hover:border-emerald-500`;

/**
 * Goes just above a text box: the list of names, groups and forum posts while a
 * tag is being typed, and the question asked before a post with a tag that
 * needs a second look goes out. Shared by every box (see use-tag-box.ts).
 */
export function TagAssist({ box }: { box: TagBox }) {
  if (box.ask) return <TagQuestion check={box.ask.check} settle={box.settle} />;
  if (box.options.length === 0) return null;
  return (
    <ul id={box.listId} role="listbox" aria-label="Tag suggestions"
      className={`mb-1.5 max-h-64 overflow-y-auto rounded-md border ${line} ${surface} text-[length:var(--lc-size,0.875rem)]`}>
      {box.options.map((o, i) => (
        <li key={o.key} id={`${box.listId}-${i}`} role="option" aria-selected={i === box.active}
          // mousedown, not click: keeps focus (and the caret) in the text box.
          onMouseDown={(e) => { e.preventDefault(); box.pick(o); }}
          className={`flex min-h-10 cursor-pointer flex-wrap items-center gap-x-2 px-3 py-1.5 ${i === box.active ? `bg-[var(--lc-mention,var(--color-zinc-800))] ${words}` : words}`}>
          <span className="min-w-0 truncate font-medium">{o.label}</span>
          {o.hint && <span className={`text-xs ${quiet}`}>{o.hint}</span>}
        </li>
      ))}
    </ul>
  );
}

function people(n: number): string {
  return n === 1 ? "1 person" : `${n.toLocaleString("en-US")} people`;
}

/** "Nobody is called @jon_smth. Did you mean @jon_smith?" and the owner's "This alerts 82 people." */
function TagQuestion({ check, settle }: { check: TagCheck; settle: TagBox["settle"] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  const fixes = check.unknown.filter((u) => u.closest);
  // A private group's tag can't go out here at all, so there is nothing to post anyway.
  const stuck = check.groups.some((g) => g.state === "private");
  const reach = Math.max(0, ...check.crowds.map((c) => c.people));
  const post = reach > 0 ? `Post and alert ${people(reach)}` : "Post anyway";
  return (
    <div ref={ref} tabIndex={-1} role="group" aria-label="Before you post"
      className={`mb-1.5 space-y-2 rounded-md border border-amber-600/60 ${surface} p-3 text-sm ${words} focus:outline-none`}>
      {check.unknown.map((u) => (
        <p key={u.name}>
          <strong>@{u.name}</strong> doesn&apos;t match anyone here, so nobody gets that alert.
          {u.closest && <> Did you mean <strong>@{u.closest}</strong>?</>}
        </p>
      ))}
      {check.groups.map((g) => (
        <p key={g.slug}>
          {g.state === "used" && <>You already tagged <strong>{g.name}</strong> today. It shows as a link, but the group won&apos;t be alerted again.</>}
          {g.state === "unknown" && <><strong>@group/{g.slug}</strong> isn&apos;t a group you can tag, so nobody gets an alert.</>}
          {g.state === "private" && <><strong>{g.name}</strong> is a private group. Tagging it here would show people outside it that it exists. Take the tag out to post.</>}
        </p>
      ))}
      {check.crowds.map((c) => (
        <p key={c.word}>
          <strong>@{c.word}</strong> alerts <strong>{people(c.people)}</strong>: {c.who}.
        </p>
      ))}
      {check.overLimit !== null && <p>Only the first {check.overLimit} names in one post get an alert.</p>}
      <div className="flex flex-wrap gap-2">
        {fixes.length > 0 && !stuck && (
          <button type="button" onClick={() => settle("fix")}
            className="min-h-10 rounded-md bg-emerald-500 px-3 text-sm font-semibold text-zinc-950 hover:bg-emerald-400">
            {fixes.length === 1 ? `Use @${fixes[0].closest} and post` : "Fix the names and post"}
          </button>
        )}
        {!stuck && (
          <button type="button" onClick={() => settle("post")}
            className={fixes.length > 0 ? plain : "min-h-10 rounded-md bg-emerald-500 px-3 text-sm font-semibold text-zinc-950 hover:bg-emerald-400"}>
            {post}
          </button>
        )}
        <button type="button" onClick={() => settle("back")} className={plain}>Go back</button>
      </div>
    </div>
  );
}
