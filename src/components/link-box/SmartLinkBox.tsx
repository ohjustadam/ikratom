"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useSignIn } from "@/components/auth/SignInContext";
import { checkLink, shareLink, type LinkBoxResult } from "@/modules/link-box/actions";
import { SmartLinkResult } from "./SmartLinkResult";
import { ShareOptionsFields } from "./ShareOptionsFields";

/**
 * The smart link box (owner ask 2026-11-25): one box, one button, plain
 * words. Sized to the screen (owner, 2026-12-04: "way too big", keep it
 * noticeable): stacked on a phone, one row from sm up, and the campaign/note
 * options appear only once a link is in the box. A member pastes or shares a link; the site checks it and
 * says "we already have this, here it is" or "thanks, it's new, we're adding
 * it". Lives on the homepage, the dashboard and /alerts/submit (which the
 * phone's share sheet and the app icon's "Share a link" shortcut open).
 *
 * A link that arrives from the share sheet is only LOOKED at automatically.
 * Adding it still takes the member's own tap, so a crafted link can't file a
 * tip in someone's name.
 */
export function SmartLinkBox({
  initialUrl = "",
  autoCheck = false,
  heading = "Seen something about kratom? Share the link.",
  compact = false,
}: {
  initialUrl?: string;
  autoCheck?: boolean;
  heading?: string;
  compact?: boolean;
}) {
  const { user, requireSignIn } = useSignIn();
  const [url, setUrl] = useState(initialUrl);
  const [result, setResult] = useState<{ url: string; r: LinkBoxResult } | null>(null);
  const [requestCampaign, setRequestCampaign] = useState(false);
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  const checkedOnce = useRef(false);

  useEffect(() => {
    if (!autoCheck || checkedOnce.current || !user || !initialUrl.trim()) return;
    checkedOnce.current = true;
    start(async () => {
      const r = await checkLink(initialUrl).catch(() => null);
      if (r) setResult({ url: initialUrl, r });
    });
  }, [autoCheck, initialUrl, user]);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const u = url.trim();
    if (!u) {
      setResult({ url: u, r: { status: "invalid", message: "Paste a link in the box first." } });
      return;
    }
    if (!user && !(await requireSignIn())) return;
    start(async () => {
      const r = await shareLink(u, { requestCampaign, note }).catch(() => ({ status: "error", message: "Something went wrong. Please try again." }) as LinkBoxResult);
      setResult({ url: u, r });
    });
  }

  // An answer for a link that has since been changed is never shown.
  const shown = result && result.url === url.trim() ? result.r : null;
  const tall = compact ? "h-12" : "h-12 sm:h-14";

  return (
    <section
      aria-label="Share a link"
      className={`rounded-xl border-2 border-emerald-600/60 bg-emerald-950/20 ${compact ? "p-4" : "p-4 sm:p-5"}`}
    >
      <h2 className={`font-bold text-zinc-50 ${compact ? "text-lg" : "text-xl sm:text-2xl"}`}>🔗 {heading}</h2>
      <p className={`mt-0.5 text-zinc-400 ${compact ? "text-sm" : "text-base"}`}>Paste it below. We&apos;ll check if we already have it.</p>
      <form onSubmit={onSubmit} className="mt-3 space-y-3">
        <label htmlFor="smart-link-input" className="sr-only">Link</label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="smart-link-input"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="Paste a link here"
            maxLength={2000}
            className={`${tall} min-w-0 flex-1 rounded-lg border-2 border-zinc-600 bg-zinc-950 px-4 text-lg text-zinc-50 placeholder:text-zinc-500 focus:border-emerald-400 focus:outline-none`}
          />
          <button
            type="submit"
            disabled={pending}
            className={`${tall} shrink-0 rounded-lg bg-emerald-500 px-8 text-xl font-bold text-zinc-950 hover:bg-emerald-400 disabled:opacity-70`}
          >
            {pending ? "Checking…" : "Share it"}
          </button>
        </div>
        {url.trim() && <ShareOptionsFields requestCampaign={requestCampaign} onRequestCampaign={setRequestCampaign} note={note} onNote={setNote} />}
      </form>
      {!user && <p className="mt-2 text-sm text-zinc-400">You&apos;ll be asked to sign in first. It&apos;s free.</p>}
      <div aria-live="polite" className="mt-4 empty:mt-0">
        {pending && <p className="text-lg text-zinc-200">Checking…</p>}
        {!pending && shown && <SmartLinkResult result={shown} url={url.trim()} />}
      </div>
    </section>
  );
}
