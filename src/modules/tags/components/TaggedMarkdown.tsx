"use client";

import { useMemo } from "react";
import { renderMarkdown } from "@/lib/markdown";
import { parseTags, MAX_FORUM_LINKS } from "@/lib/mentions";
import { tagHtml } from "../tag-html";
import { ForumLinkCards } from "./ForumLinkCard";

/** A forum post: the usual safe markdown, with its tags shown and a card for each forum post it links. */
export function TaggedMarkdown({ children }: { children: string }) {
  const html = useMemo(() => tagHtml(renderMarkdown(children)), [children]);
  const refs = useMemo(() => parseTags(children).forum.slice(0, MAX_FORUM_LINKS), [children]);
  return (
    <>
      <div className="md-content" dangerouslySetInnerHTML={{ __html: html }} />
      <ForumLinkCards refs={refs} />
    </>
  );
}
