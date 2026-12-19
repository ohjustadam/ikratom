"use client";

import { useEffect, useState } from "react";
import Link from "@/components/Link";
import { liveStatus, showInBar } from "@/lib/live-events";
import type { LiveBarEvent } from "@/lib/live-events-data";

/**
 * Site-wide bar for a hearing we stream: "LIVE NOW" while it runs, a heads-up
 * the day before, and the replay for as long as the row's feature_until says.
 * Decided by the visitor's clock (re-checked each minute), because the layout
 * around it is cached for up to 15 minutes.
 */
export function LiveNowBarClient({ events }: { events: LiveBarEvent[] }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  if (now === null) return null;

  const shown = events.filter((e) => showInBar(e, now));
  if (shown.length === 0) return null;
  // A live one wins; then the next upcoming; then the latest replay.
  const pick =
    shown.find((e) => liveStatus(e, now) === "live") ??
    shown.find((e) => liveStatus(e, now) === "upcoming") ??
    shown[shown.length - 1];
  const status = liveStatus(pick, now);

  const tone =
    status === "live"
      ? "border-red-500 bg-red-950/60 text-red-100"
      : status === "upcoming"
        ? "border-amber-500 bg-amber-950/40 text-amber-100"
        : "border-emerald-600 bg-emerald-950/40 text-emerald-100";
  const label = status === "live" ? "Live now" : status === "upcoming" ? "Coming up" : "Watch the replay";
  const cta = status === "replay" ? "Watch + call →" : "Watch on iKratom →";

  return (
    <div className={`border-b-2 ${tone}`}>
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-2 sm:px-6 lg:px-8">
        <p className="min-w-0 text-sm">
          <span className="mr-2 inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest">
            {status === "live" && <span className="h-2 w-2 animate-pulse rounded-full bg-red-400" aria-hidden="true" />}
            {label}
          </span>
          <span className="font-semibold">{pick.title}</span>
        </p>
        <Link
          href={`/live/${pick.slug}`}
          className="shrink-0 rounded-md bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-zinc-100 hover:bg-zinc-900"
        >
          {cta}
        </Link>
      </div>
    </div>
  );
}
