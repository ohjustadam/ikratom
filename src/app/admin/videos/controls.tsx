"use client";

import { useState, useTransition } from "react";
import { reviewVideo, setVideoFlags, followPodcast } from "@/modules/community-videos/admin-actions";
import { updateExternalCommunity } from "@/modules/external-communities/actions";
import { TOPIC_LABELS } from "../../../../scripts/lib/video-library.mjs";

/** Small client buttons for /admin/videos. Every one calls a gated server action. */
const btn = "rounded border px-2 py-1 text-xs font-semibold disabled:opacity-50";
const LABELS = TOPIC_LABELS as Record<string, string>;

function useRun() {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const run = (fn: () => Promise<{ ok: true } | { error: string }>, okText: string) =>
    start(async () => { const r = await fn(); setMsg("error" in r ? r.error : okText); });
  return { pending, msg, run };
}

export function ReviewButtons({ id, canFollow }: { id: string; canFollow: boolean }) {
  const { pending, msg, run } = useRun();
  if (msg) return <p className="text-xs text-zinc-400">{msg}</p>;
  return (
    <div className="flex flex-wrap gap-1.5">
      <button type="button" disabled={pending} className={`${btn} border-emerald-600 text-emerald-300`}
        onClick={() => run(() => reviewVideo({ id, decision: "approve" }), "Approved. The member was told.")}>Approve</button>
      {canFollow && (
        <button type="button" disabled={pending} className={`${btn} border-emerald-600 text-emerald-300`}
          onClick={() => run(() => reviewVideo({ id, decision: "approve", follow: true }), "Approved, and the channel is followed.")}>
          Approve + follow channel
        </button>
      )}
      <button type="button" disabled={pending} className={`${btn} border-red-700 text-red-300`}
        onClick={() => run(() => reviewVideo({ id, decision: "reject" }), "Rejected. The member was told.")}>Reject</button>
    </div>
  );
}

export function VideoFlags({ id, topic, featured, hidden }: { id: string; topic: string; featured: boolean; hidden: boolean }) {
  const { pending, msg, run } = useRun();
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <select defaultValue={topic} disabled={pending} aria-label="Topic"
        onChange={(e) => run(() => setVideoFlags({ id, topic: e.target.value }), "Saved")}
        className="rounded border border-zinc-700 bg-zinc-950 px-1 py-0.5 text-xs">
        {Object.entries(LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
      <button type="button" disabled={pending} className={`${btn} ${featured ? "border-amber-500 text-amber-300" : "border-zinc-700 text-zinc-400"}`}
        onClick={() => run(() => setVideoFlags({ id, featured: !featured }), featured ? "Unfeatured" : "Featured")}>
        {featured ? "★ Featured" : "☆ Feature"}
      </button>
      <button type="button" disabled={pending} className={`${btn} border-zinc-700 text-zinc-400`}
        onClick={() => run(() => setVideoFlags({ id, hidden: !hidden }), hidden ? "Shown" : "Hidden")}>
        {hidden ? "Show" : "Hide"}
      </button>
      {msg && <span className="text-[11px] text-zinc-500">{msg}</span>}
    </div>
  );
}

export function FollowPodcastButton(props: { name: string; feedUrl: string; href: string } | { id: string }) {
  const { pending, msg, run } = useRun();
  if (msg) return <span className="text-xs text-zinc-400">{msg}</span>;
  return (
    <button type="button" disabled={pending} className={`${btn} border-emerald-600 text-emerald-300`}
      onClick={() => run(
        () => ("id" in props
          ? updateExternalCommunity({ id: props.id, is_active: true }).then((r) => ("error" in r && r.error ? { error: r.error } : { ok: true as const }))
          : followPodcast(props)),
        "Following. New episodes arrive with the next sync.",
      )}>
      Follow
    </button>
  );
}
