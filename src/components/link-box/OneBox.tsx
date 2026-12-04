"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { readOneBox, searchHref } from "@/lib/one-box";
import { SmartLinkResult } from "./SmartLinkResult";
import { ShareOptionsFields } from "./ShareOptionsFields";
import { useLinkShare } from "./useLinkShare";

/**
 * One box for the installed app's start screen (owner ask 2026-12-04: "the
 * live feed and search/share it input all in one input box"). Type words and
 * it searches iKratom; paste a link and it becomes Share it, with the same
 * campaign/note options and answer as SmartLinkBox. The button says which
 * one will happen before the member taps it.
 */
export function OneBox() {
  const router = useRouter();
  const s = useLinkShare();
  const [text, setText] = useState("");
  const [hint, setHint] = useState<string | null>(null);
  const input = readOneBox(text);
  const url = input.kind === "link" ? input.url : "";

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (input.kind === "empty") {
      setHint("Type a few words to search, or paste a link to share it.");
      return;
    }
    setHint(null);
    if (input.kind === "search") {
      router.push(searchHref(input.query));
      return;
    }
    await s.share(input.url);
  }

  const shown = url ? s.resultFor(url) : null;
  const label = s.pending ? "Checking…" : input.kind === "link" ? "Share it" : "Search";

  return (
    <section aria-label="Search or share a link" className="rounded-xl border-2 border-emerald-600/60 bg-emerald-950/20 p-4">
      <form onSubmit={onSubmit} role="search" className="space-y-3">
        <label htmlFor="one-box-input" className="block text-lg font-bold text-zinc-50">
          Search iKratom, or paste a link to share
        </label>
        <div className="flex gap-2">
          <input
            id="one-box-input"
            type="text"
            enterKeyHint={input.kind === "link" ? "send" : "search"}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Bill, lawmaker, state… or a link"
            maxLength={2000}
            className="h-12 min-w-0 flex-1 rounded-lg border-2 border-zinc-600 bg-zinc-950 px-3 text-lg text-zinc-50 placeholder:text-zinc-500 focus:border-emerald-400 focus:outline-none"
          />
          <button
            type="submit"
            disabled={s.pending}
            className="h-12 shrink-0 rounded-lg bg-emerald-500 px-4 text-lg font-bold text-zinc-950 hover:bg-emerald-400 disabled:opacity-70 sm:px-6"
          >
            {label}
          </button>
        </div>
        {input.kind === "link" && (
          <>
            <ShareOptionsFields requestCampaign={s.requestCampaign} onRequestCampaign={s.setRequestCampaign} note={s.note} onNote={s.setNote} />
            {!s.user && <p className="text-sm text-zinc-400">You&apos;ll be asked to sign in first. It&apos;s free.</p>}
          </>
        )}
      </form>
      <div aria-live="polite" className="mt-3 empty:mt-0">
        {hint && <p className="text-base text-zinc-300">{hint}</p>}
        {s.pending && <p className="text-lg text-zinc-200">Checking…</p>}
        {!s.pending && shown && <SmartLinkResult result={shown} url={url} />}
      </div>
    </section>
  );
}
