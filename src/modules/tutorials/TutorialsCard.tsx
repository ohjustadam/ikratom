"use client";

import { useState, useTransition } from "react";
import Link from "@/components/Link";
import { useChrome } from "@/components/chrome/ChromeProvider";
import { startLeaderTourReplay } from "@/modules/dashboard/LeaderTourController";
import { OPEN_SETUP_REFRESHER } from "@/modules/onboarding/SetupRefresher";
import { resetTourSeen } from "@/modules/tour/actions";
import { openHelp } from "@/modules/help/open-help";
import { clearDeviceTutorials } from "./reset-device";

const chip = "inline-flex min-h-11 items-center gap-1.5 rounded-md border border-zinc-700 px-3 text-sm text-zinc-200 hover:border-emerald-500 hover:text-emerald-300";

/**
 * Every tutorial in one place, on the dashboard, in Settings and on /tutorials:
 * take the tour again, run a short one, open the picture guides, or reset them
 * all. Each role sees its own extras.
 */
export function TutorialsCard({ guidesLink = true }: { guidesLink?: boolean }) {
  const { me, loading } = useChrome();
  const [pending, startTransition] = useTransition();
  const [note, setNote] = useState<string | null>(null);

  if (!loading && !me?.userId) {
    return (
      <section className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
        <h2 className="font-bold text-zinc-100">Take the guided tour</h2>
        <p className="mt-1 text-sm text-zinc-400">It runs on your own dashboard, so you need a free account first.</p>
        <a href="/signup" className="mt-3 inline-block rounded-md bg-emerald-500 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-emerald-400">Create a free account</a>
      </section>
    );
  }

  const reset = () => startTransition(async () => {
    const r = await resetTourSeen().catch(() => ({ error: "That didn't save. Try again." }));
    if ("error" in r && r.error) { setNote(r.error); return; }
    clearDeviceTutorials();
    setNote("Done. The tour starts the next time you open your dashboard, and every tip shows again.");
  });

  return (
    <section data-tour="tutorials" className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
      <h2 className="font-bold text-zinc-100">{guidesLink ? "Tutorials" : "Prefer to be shown? Take the tour"}</h2>
      <p className="mt-1 text-sm text-zinc-400">{guidesLink ? "Forgot how something works? Take the tour again or open a guide. Nothing here changes your account." : "It walks you through your own dashboard in about two minutes. Take it as often as you like."}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <a href="/dashboard?replay=tour" className="inline-flex min-h-11 items-center rounded-md bg-emerald-500 px-4 text-sm font-semibold text-zinc-950 hover:bg-emerald-400">▶ Take the tour</a>
        {guidesLink && <Link href="/tutorials" className={chip}>📖 Picture guides</Link>}
        {guidesLink && <button type="button" onClick={() => openHelp()} className={chip}>💬 Ask for help</button>}
        <button type="button" onClick={() => window.dispatchEvent(new Event(OPEN_SETUP_REFRESHER))} className={chip}>✉️ Sending letters</button>
        <a href="/calls?tour=1" className={chip}>📞 Making calls</a>
        {me?.isLeader && <button type="button" onClick={startLeaderTourReplay} className={chip}>🎖 Leader walkthrough</button>}
        {me?.isAdmin && <a href="/admin/checklist" className={chip}>🛠 Admin checklist</a>}
      </div>
      <div className="mt-4 border-t border-zinc-800 pt-3">
        <button type="button" onClick={reset} disabled={pending} className="min-h-11 text-sm font-medium text-emerald-400 underline underline-offset-4 hover:text-emerald-300 disabled:opacity-50">
          {pending ? "Resetting…" : "↻ Reset all tutorials"}
        </button>
        <p aria-live="polite" className="text-sm text-zinc-400">{note ?? "Shows the tour and every first-time tip again, from the start."}</p>
      </div>
    </section>
  );
}
