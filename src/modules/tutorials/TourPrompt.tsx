"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useChrome } from "@/components/chrome/ChromeProvider";
import { refresherPathAllowed } from "@/lib/setup-refresher";
import { SITE_TOUR, SITE_TOUR_DEVICE_KEY } from "./tour-steps";

const LATER_KEY = "ik:site-tour:later";
const THREE_DAYS = 3 * 24 * 3600 * 1000;

/**
 * Members who land somewhere other than their dashboard still hear about a new
 * tour: one small card, gone for three days on "Later" and for good once the
 * tour has run.
 */
export function TourPrompt() {
  const { me, loading } = useChrome();
  const path = usePathname() ?? "/";
  const [open, setOpen] = useState(false);
  const due = !loading && !!me?.userId && me.stateAnswered && me.tourDue;

  useEffect(() => {
    if (!due || !refresherPathAllowed(path)) return;
    let wait = true;
    try {
      wait = localStorage.getItem(SITE_TOUR_DEVICE_KEY) === SITE_TOUR || Date.now() - Number(localStorage.getItem(LATER_KEY) ?? 0) < THREE_DAYS;
    } catch { /* storage blocked: stay quiet, or it would show on every page */ }
    if (wait) return;
    const t = setTimeout(() => setOpen(true), 1500);
    return () => clearTimeout(t);
  }, [due, path]);

  if (!open || !due || !refresherPathAllowed(path)) return null;
  const later = () => {
    try { localStorage.setItem(LATER_KEY, String(Date.now())); } catch { /* fine */ }
    setOpen(false);
  };

  return (
    <div role="dialog" aria-label="New tour" className="fixed inset-x-3 bottom-[calc(7.5rem+env(safe-area-inset-bottom))] z-40 rounded-xl border border-emerald-700/60 bg-zinc-950 p-4 shadow-2xl sm:inset-x-auto sm:left-4 sm:w-80 lg:bottom-12">
      <p className="font-semibold text-zinc-100">There&apos;s a new two-minute tour</p>
      <p className="mt-1 text-sm text-zinc-300">Pick your colors, arrange your dashboard, and see everything in your settings.</p>
      <div className="mt-3 flex items-center gap-3">
        <a href="/dashboard?replay=tour" className="rounded-md bg-emerald-500 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-emerald-400">Start the tour</a>
        <button type="button" onClick={later} className="rounded-md px-2 py-2 text-sm text-zinc-400 hover:text-zinc-200">Later</button>
      </div>
    </div>
  );
}
