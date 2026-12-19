"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useChrome } from "@/components/chrome/ChromeProvider";
import {
  REFRESHER_KEYS as K,
  cameBackAfterAWeek,
  readStamp,
  shouldShowRefresher,
} from "@/lib/setup-refresher";

/** TutorialsCard fires this to open the pop-up on demand. */
export const OPEN_SETUP_REFRESHER = "ik:open-setup-refresher";

/**
 * The setup and refresher pop-up (PJ round 5, idea 1: some members never sent
 * a batch because they never connected their email). Who sees it and how
 * often is decided in src/lib/setup-refresher.ts.
 */
export function SetupRefresher() {
  const { me, loading } = useChrome();
  const path = usePathname() ?? "/";
  const [open, setOpen] = useState(false);
  const [welcomeBack, setWelcomeBack] = useState(false);

  // Once per page load: note a return after a week away, then record this visit.
  useEffect(() => {
    if (loading || !me?.userId) return;
    try {
      const now = Date.now();
      if (cameBackAfterAWeek(now, readStamp(localStorage.getItem(K.lastVisit)))) {
        localStorage.setItem(K.due, "1");
      }
      localStorage.setItem(K.lastVisit, String(now));
    } catch { /* storage blocked: no pop-up */ }
  }, [loading, me?.userId]);

  useEffect(() => {
    // The guided tour covers the same ground, so it goes first.
    if (loading || !me?.userId || !me.stateAnswered || me.tourDue) return;
    try {
      const due = localStorage.getItem(K.due) === "1";
      const show = shouldShowRefresher({
        now: Date.now(),
        path,
        emailConnected: me.emailConnected,
        never: localStorage.getItem(K.never) === "1",
        lastShown: readStamp(localStorage.getItem(K.lastShown)),
        due,
      });
      if (!show) return;
      localStorage.setItem(K.lastShown, String(Date.now()));
      localStorage.removeItem(K.due);
      // Deferred, so the pop-up opens after this render rather than inside it.
      const t = setTimeout(() => { setWelcomeBack(due); setOpen(true); }, 0);
      return () => clearTimeout(t);
    } catch { /* storage blocked: no pop-up */ }
  }, [loading, me?.userId, me?.stateAnswered, me?.tourDue, me?.emailConnected, path]);

  useEffect(() => {
    const onOpen = () => { setWelcomeBack(false); setOpen(true); };
    window.addEventListener(OPEN_SETUP_REFRESHER, onOpen);
    return () => window.removeEventListener(OPEN_SETUP_REFRESHER, onOpen);
  }, []);

  if (!open || !me?.userId) return null;
  const close = (never: boolean) => {
    if (never) try { localStorage.setItem(K.never, "1"); } catch { /* fine */ }
    setOpen(false);
  };

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="setup-refresher-title"
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-4">
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-950 p-6 text-zinc-100 shadow-2xl">
        <h2 id="setup-refresher-title" className="text-lg font-bold">
          {welcomeBack ? "Welcome back. A quick refresher" : "Sending letters on iKratom"}
        </h2>
        <ol className="mt-4 space-y-4 text-sm leading-relaxed text-zinc-300">
          <li>
            <p className="font-semibold text-zinc-100">1. Connect your email for one-click sending</p>
            {me.emailConnected ? (
              <p className="text-emerald-300">✓ Your email is connected. Letters go out from your own mailbox in one click.</p>
            ) : (
              <p>
                Connect Gmail or your email account once, and every letter sends in one click from your own mailbox.{" "}
                <a href="/account#integrations" onClick={() => close(false)} className="font-semibold text-emerald-400 underline">
                  Connect my email
                </a>
              </p>
            )}
          </li>
          <li>
            <p className="font-semibold text-zinc-100">2. ✨ Personalize with my story</p>
            <p>
              On any campaign, this button rewrites the letter in your own voice, using the story on your{" "}
              <a href="/account/character" onClick={() => close(false)} className="text-emerald-400 underline">Character page</a>.
              Tap it again for a fresh take. Nothing is sent until you press Send.
            </p>
          </li>
          <li>
            <p className="font-semibold text-zinc-100">3. Proofread before you send</p>
            <p>
              Personalize is a free AI writer, and it can get things wrong. Read every line: the letter goes out
              over your name. The message box opens ready to edit.
            </p>
          </li>
        </ol>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => close(false)}
            className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500">
            Got it
          </button>
          <button type="button" onClick={() => close(true)} className="text-xs text-zinc-400 underline hover:text-zinc-200">
            Don&apos;t show again
          </button>
        </div>
      </div>
    </div>
  );
}
