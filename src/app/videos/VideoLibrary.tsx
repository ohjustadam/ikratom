"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { VideoCard } from "./VideoCard";
import { TOPICS, TOPIC_LABELS } from "../../../scripts/lib/video-library.mjs";

/**
 * The searchable library on /videos (video library v2, 0346). Filtering runs
 * in the browser over the list the ISR page already holds, so a search or a
 * topic tap costs no server render and no database read. `/videos?v=<id>`
 * (the link Share it and the notices give) pins that video on top.
 */
export type LibItem = { id: string; title: string; channel: string; subscribeHref: string; dateLabel: string; topic: string };

const PAGE = 24;
const LABELS = TOPIC_LABELS as Record<string, string>;
const noop = () => () => {};
const openedFromUrl = () => {
  const v = new URLSearchParams(window.location.search).get("v");
  return v && /^[A-Za-z0-9_-]{11}$/.test(v) ? v : null;
};

export function VideoLibrary({ items }: { items: LibItem[] }) {
  const [topic, setTopic] = useState("all");
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(PAGE);
  // Read the URL without a hydration mismatch: the server snapshot is null.
  const opened = useSyncExternalStore(noop, openedFromUrl, () => null);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of items) m.set(i.topic, (m.get(i.topic) ?? 0) + 1);
    return m;
  }, [items]);
  const needle = q.trim().toLowerCase();
  const list = items.filter((i) =>
    (topic === "all" || i.topic === topic) &&
    (!needle || i.title.toLowerCase().includes(needle) || i.channel.toLowerCase().includes(needle)));
  const pinned = opened
    ? items.find((i) => i.id === opened) ?? { id: opened, title: "The video you opened", channel: "YouTube", subscribeHref: `https://www.youtube.com/watch?v=${opened}`, dateLabel: "", topic: "other" }
    : null;

  const card = (i: LibItem) => (
    <VideoCard key={i.id} id={i.id} title={i.title} channelName={i.channel} subscribeHref={i.subscribeHref} dateLabel={i.dateLabel} />
  );
  const chip = (key: string, label: string, n: number) => (
    <button key={key} type="button" onClick={() => { setTopic(key); setShown(PAGE); }} aria-pressed={topic === key}
      className={`rounded-full border px-3 py-1 text-xs font-semibold ${topic === key ? "border-emerald-500 bg-emerald-500/10 text-emerald-300" : "border-zinc-700 text-zinc-400 hover:border-zinc-500"}`}>
      {label} <span className="text-zinc-500">{n}</span>
    </button>
  );

  return (
    <section className="mb-12">
      {pinned && (
        <div className="mb-8">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-emerald-400">▶ The video you opened</h2>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{card(pinned)}</ul>
        </div>
      )}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setShown(PAGE); }} placeholder="Search videos or channels"
          aria-label="Search videos" className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-sm sm:w-64" />
        {chip("all", "All", items.length)}
        {TOPICS.filter((t) => counts.has(t)).map((t) => chip(t, LABELS[t] ?? t, counts.get(t) ?? 0))}
      </div>
      {list.length === 0 ? (
        <p className="rounded-lg border border-zinc-800 p-8 text-center text-sm text-zinc-500">
          {items.length === 0 ? "Videos are on their way — check back shortly." : "No videos match. Try another word or topic."}
        </p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{list.slice(0, shown).map(card)}</ul>
      )}
      {list.length > shown && (
        <button type="button" onClick={() => setShown((s) => s + PAGE)}
          className="mt-4 rounded-md border border-zinc-700 px-4 py-2 text-sm text-zinc-300 hover:border-emerald-500">
          Show more ({list.length - shown} more)
        </button>
      )}
    </section>
  );
}
