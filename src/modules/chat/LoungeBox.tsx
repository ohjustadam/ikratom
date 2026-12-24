"use client";

import { isSendKey } from "@/lib/enter-to-send";
import { TagAssist } from "@/modules/tags/components/TagAssist";
import { MAX_BODY } from "./ChatComposer";
import type { useLoungeSend } from "./use-lounge-send";

/** The message box under the Lounge on /forum. Sending and tagging live in useLoungeSend, shared with the floating window. */
export function LoungeBox({ composer, error, onSend }: {
  composer: ReturnType<typeof useLoungeSend>;
  error: string | null;
  onSend: () => void;
}) {
  const { draft, inputRef, sending, tags } = composer;
  return (
    <div className="mt-3">
      <TagAssist box={tags} />
      <div className="flex gap-2">
        <textarea
          ref={inputRef}
          value={draft}
          {...tags.input}
          onKeyDown={(e) => {
            if (tags.onKeyDown(e) || !isSendKey(e)) return;
            e.preventDefault();
            onSend();
          }}
          placeholder="Say hi… (@ to tag)"
          aria-label="Your message"
          rows={1}
          maxLength={MAX_BODY}
          className="min-h-[40px] flex-1 resize-none rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 focus:border-emerald-500 focus:outline-none"
        />
        <button
          type="button"
          onClick={onSend}
          disabled={sending || draft.trim().length === 0}
          className="rounded-md bg-emerald-500 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
        >
          Send
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-2 rounded-md border border-red-900/40 bg-red-950/40 px-3 py-1.5 text-xs text-red-300">
          {error}
        </p>
      )}
      <p className="mt-1 text-[10px] text-zinc-600">
        <span className="pointer-coarse:hidden">Enter to send · Shift+Enter for a new line · </span>{draft.length}/{MAX_BODY}
      </p>
    </div>
  );
}
