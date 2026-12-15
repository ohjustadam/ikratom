"use client";

import { useEffect, useState } from "react";
import Link from "@/components/Link";
import { formatEventTime, liveStatus, showInBar } from "@/lib/live-events";
import type { LiveBarEvent } from "@/lib/live-events-data";

/**
 * The big card at the top of the home and news pages while a hearing we stream
 * is coming up, live, or featured as a replay. Shown to everyone, signed in or
 * not. First paint uses the server's clock (so the card is in the HTML, no
 * layout jump); then the visitor's clock takes over, re-checked each minute.
 */
export function LiveHomeFeatureClient({ events, serverNow }: { events: LiveBarEvent[]; serverNow: number }) {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const shown = events.filter((e) => showInBar(e, now));
  if (shown.length === 0) return null;
  const pick =
    shown.find((e) => liveStatus(e, now) === "live") ??
    shown.find((e) => liveStatus(e, now) === "upcoming") ??
    shown[shown.length - 1];
  const status = liveStatus(pick, now);
  const href = `/live/${pick.slug}`;

  const frame =
    status === "live"
      ? "border-red-500 bg-gradient-to-br from-red-950/70 to-zinc-950"
      : status === "upcoming"
        ? "border-amber-500 bg-gradient-to-br from-amber-950/50 to-zinc-950"
        : "border-emerald-500 bg-gradient-to-br from-emerald-950/60 to-zinc-950";
  const chip =
    status === "live"
      ? "bg-red-600 text-white"
      : status === "upcoming"
        ? "bg-amber-500 text-zinc-950"
        : "bg-emerald-500 text-zinc-950";
  const label =
    status === "live" ? "Live now" : status === "upcoming" ? `Coming up · ${formatEventTime(pick.starts_at)}` : "Watch the replay";

  return (
    <section aria-label="Live hearing" className={`mb-8 rounded-xl border-2 p-5 sm:p-6 ${frame}`}>
      <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-bold uppercase tracking-widest ${chip}`}>
        {status === "live" && <span className="h-2 w-2 animate-pulse rounded-full bg-white" aria-hidden="true" />}
        {label}
      </span>
      <h2 className="mt-3 text-2xl font-bold leading-tight text-zinc-50 sm:text-3xl">
        <Link href={href} className="hover:underline">
          {pick.title}
        </Link>
      </h2>
      {pick.host_body && (
        <p className="mt-1 text-xs text-zinc-400">
          {pick.host_body} · {formatEventTime(pick.starts_at)}
        </p>
      )}
      {pick.summary && <p className="mt-3 max-w-3xl text-base text-zinc-200">{pick.summary}</p>}
      <div className="mt-4 flex flex-wrap gap-3">
        <Link href={href} className="rounded-md bg-zinc-50 px-4 py-2 text-sm font-bold text-zinc-950 hover:bg-white">
          {status === "upcoming" ? "Watch it here live →" : "▶ Watch the hearing"}
        </Link>
        <Link
          href={`${href}#call-list`}
          className="rounded-md border border-emerald-500 px-4 py-2 text-sm font-bold text-emerald-200 hover:bg-emerald-950"
        >
          📞 Call the senators
        </Link>
      </div>
    </section>
  );
}
