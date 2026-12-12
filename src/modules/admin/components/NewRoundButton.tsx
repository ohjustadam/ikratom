"use client";

import { useState, useTransition } from "react";
import { startCampaignRound } from "../campaign-actions";

/**
 * "Start a new round" on the campaign editor (PJ round 5, idea 6). Asks once
 * before it reopens the campaign to everyone who already sent it.
 */
export function NewRoundButton({ campaignId, roundStartedAt }: { campaignId: string; roundStartedAt: string | null }) {
  const [since, setSince] = useState(roundStartedAt);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <section className="mb-8 rounded-lg border border-zinc-800 bg-zinc-950/40 p-5">
      <h2 className="text-sm font-semibold text-zinc-200">Letter rounds</h2>
      <p className="mt-1 text-xs text-zinc-400">
        Each member writes to an official once per round. They can write again on their own after 60 days or when the
        bill moves. Start a new round to let everyone who already sent this campaign send it again now.
      </p>
      <p className="mt-2 text-xs text-zinc-500">
        {since ? <>Current round started {new Date(since).toLocaleString()}.</> : <>This campaign is on its first round.</>}
      </p>
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          if (!window.confirm("Start a new round? Every member who already sent this campaign will be able to send it again.")) return;
          setMsg(null);
          start(async () => {
            const r = await startCampaignRound(campaignId);
            if ("error" in r) setMsg(r.error);
            else { setSince(r.startedAt); setMsg("New round started. Members who already sent can send again."); }
          });
        }}
        className="mt-3 rounded-md border border-emerald-700/50 bg-emerald-950/20 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:border-emerald-500 disabled:opacity-50"
      >
        {pending ? "Starting…" : "Start a new round"}
      </button>
      {msg && <p role="status" className="mt-2 text-xs text-zinc-300">{msg}</p>}
    </section>
  );
}
