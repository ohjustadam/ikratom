"use client";

import { useEffect, useState } from "react";
import { formatEventTime, liveStatus, type LiveTiming } from "@/lib/live-events";

/**
 * LIVE NOW / Starts ... / Replay, by the visitor's own clock. The page itself is
 * cached for minutes, so the server's idea of "now" can be stale; this badge
 * re-checks every 30 seconds and flips the moment the hearing starts.
 */
export function LiveBadge({ timing }: { timing: LiveTiming }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  if (now === null) return <span className="text-xs text-zinc-400">{formatEventTime(timing.starts_at)}</span>;
  const status = liveStatus(timing, now);
  if (status === "live") {
    return (
      <span className="inline-flex items-center gap-2 rounded-full bg-red-600 px-3 py-1 text-xs font-bold uppercase tracking-widest text-white">
        <span className="h-2 w-2 animate-pulse rounded-full bg-white" aria-hidden="true" />
        Live now
      </span>
    );
  }
  if (status === "upcoming") {
    return (
      <span className="inline-flex items-center rounded-full bg-amber-500 px-3 py-1 text-xs font-bold uppercase tracking-widest text-zinc-950">
        Starts {formatEventTime(timing.starts_at)}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-zinc-800 px-3 py-1 text-xs font-bold uppercase tracking-widest text-zinc-200">
      Replay · held {formatEventTime(timing.starts_at)}
    </span>
  );
}
