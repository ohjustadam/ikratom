"use client";

import { useEffect, useState } from "react";
import Link from "@/components/Link";
import { forumRefPath, type ForumRef } from "@/lib/mentions";
import { forumCard, forumName } from "../forum-search";

/**
 * A forum post someone linked, as a small card with its title. The title is
 * read with the viewer's own access: a post they can't open stays a plain
 * link, and nothing about it is shown.
 */
export function ForumLinkCard({ to, text }: { to: ForumRef; text: string }) {
  const [card, setCard] = useState<{ title: string; state: string | null } | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void forumCard({ state: to.state, threadId: to.threadId, postId: to.postId }).then((c) => { if (live) setCard(c); });
    return () => { live = false; };
  }, [to.state, to.threadId, to.postId]);

  const href = forumRefPath(to);
  if (!card) return <Link href={href} className="break-all underline">{card === null ? text : "forum post"}</Link>;
  return (
    <Link href={href}
      className="my-1 inline-flex max-w-full items-center gap-2 rounded-md border border-[var(--lc-border,var(--color-zinc-700))] bg-[var(--lc-surface,var(--color-zinc-900))] px-2.5 py-1.5 align-middle no-underline hover:border-emerald-500">
      <span aria-hidden>📄</span>
      <span className="min-w-0">
        <span className="line-clamp-2 font-medium text-[var(--lc-text,var(--color-zinc-100))]">{card.title}</span>
        <span className="block text-xs text-[var(--lc-muted,var(--color-zinc-400))]">
          {to.postId ? "Reply in the " : ""}{forumName(card.state)}
        </span>
      </span>
    </Link>
  );
}

/** Cards under a forum post, whose own text keeps the ordinary links. */
export function ForumLinkCards({ refs }: { refs: ForumRef[] }) {
  if (refs.length === 0) return null;
  return (
    <div className="mt-2 flex flex-col items-start gap-1">
      {refs.map((r) => <ForumLinkCard key={forumRefPath(r)} to={r} text={forumRefPath(r)} />)}
    </div>
  );
}
