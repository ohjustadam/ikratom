"use client";

import { useState, type RefObject } from "react";
import { toggleWrap } from "@/lib/chat-format";
import { isSendKey } from "@/lib/enter-to-send";
import { TagAssist } from "@/modules/tags/components/TagAssist";
import type { TagBox } from "@/modules/tags/use-tag-box";
import { ComposerToolbar } from "./ComposerToolbar";

export const MAX_BODY = 500;

/**
 * The Lounge message box: bold / italic / emoji toolbar, tag suggestions (from
 * the people already in the conversation, never a username search), and Send.
 * The draft lives in the parent so "Reply" on a message can fill it in.
 */
export function ChatComposer({
  draft,
  setDraft,
  inputRef,
  tags,
  sending,
  onSend,
}: {
  draft: string;
  setDraft: (v: string) => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  tags: TagBox;
  sending: boolean;
  onSend: () => void;
}) {
  const [emojiOpen, setEmojiOpen] = useState(false);

  /** Replace the text and put the selection back, with focus in the box. */
  function edit(text: string, start: number, end = start) {
    setDraft(text.slice(0, MAX_BODY));
    tags.dismiss();
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(start, end);
    });
  }

  function selection() {
    const el = inputRef.current;
    return { s: el?.selectionStart ?? draft.length, e: el?.selectionEnd ?? draft.length };
  }

  function wrap(kind: "bold" | "italic") {
    const { s, e } = selection();
    const r = toggleWrap(draft, s, e, kind);
    edit(r.text, r.start, r.end);
  }

  // After the selection, never over it: picking an emoji must not delete words.
  function insertEmoji(emoji: string) {
    const { e } = selection();
    edit(draft.slice(0, e) + emoji + draft.slice(e), e + emoji.length);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (tags.onKeyDown(e)) return;
    if ((e.ctrlKey || e.metaKey) && (e.key === "b" || e.key === "i")) { e.preventDefault(); wrap(e.key === "b" ? "bold" : "italic"); return; }
    if (isSendKey(e)) { e.preventDefault(); setEmojiOpen(false); onSend(); }
  }

  return (
    <>
      {/* Makes way for the question before a post: on a phone both don't fit. */}
      {!tags.ask && (
        <ComposerToolbar
          onBold={() => wrap("bold")}
          onItalic={() => wrap("italic")}
          emojiOpen={emojiOpen}
          onEmojiToggle={() => setEmojiOpen((v) => !v)}
          onEmoji={insertEmoji}
        />
      )}
      <TagAssist box={tags} />
      <div className="flex gap-2">
        <textarea
          ref={inputRef}
          value={draft}
          {...tags.input}
          onKeyDown={onKeyDown}
          placeholder="Say hi… (@ to tag)"
          aria-label="Your message"
          rows={1}
          maxLength={MAX_BODY}
          className="min-h-[2.75rem] flex-1 resize-none rounded-md border border-[var(--lc-border)] bg-[var(--lc-bg)] px-3 py-2 text-[length:var(--lc-size)] text-[var(--lc-text)] placeholder:text-[var(--lc-muted)] focus:border-[var(--lc-accent)] focus:outline-none"
        />
        <button
          type="button"
          onClick={() => { setEmojiOpen(false); onSend(); }}
          disabled={sending || draft.trim().length === 0}
          className="min-h-11 rounded-md bg-[var(--lc-accent)] px-4 font-semibold text-[var(--lc-on-accent)] disabled:opacity-40"
        >
          Send
        </button>
      </div>
    </>
  );
}
