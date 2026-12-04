"use client";

import { useState } from "react";

/**
 * Share it v2 (owner ask 2026-11-28): "ask for a letter campaign" and an
 * optional one-line note. Both go to the moderator with the link; a person
 * still decides whether a campaign starts.
 */
export function ShareOptionsFields({
  requestCampaign,
  onRequestCampaign,
  note,
  onNote,
}: {
  requestCampaign: boolean;
  onRequestCampaign: (v: boolean) => void;
  note: string;
  onNote: (v: string) => void;
}) {
  const [showNote, setShowNote] = useState(note.length > 0);
  return (
    <div className="space-y-2">
      <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-zinc-700 bg-zinc-950/60 p-2.5 text-base text-zinc-200 hover:border-emerald-600">
        <input
          type="checkbox"
          checked={requestCampaign}
          onChange={(e) => onRequestCampaign(e.target.checked)}
          className="mt-0.5 h-5 w-5 shrink-0 accent-emerald-500"
        />
        <span>
          <span className="font-semibold">Ask for a letter campaign about this</span>
          <span className="block text-sm text-zinc-400">A moderator decides. If there&apos;s already a letter to send, we&apos;ll show it to you.</span>
        </span>
      </label>
      {showNote ? (
        <div>
          <label htmlFor="smart-link-note" className="block text-sm font-semibold text-zinc-300">
            Anything we should know? <span className="font-normal text-zinc-500">(optional, only moderators see it)</span>
          </label>
          <input
            id="smart-link-note"
            type="text"
            value={note}
            maxLength={280}
            onChange={(e) => onNote(e.target.value)}
            placeholder="For example: the vote is next Tuesday"
            className="mt-1 h-11 w-full rounded-lg border-2 border-zinc-700 bg-zinc-950 px-3 text-base text-zinc-50 placeholder:text-zinc-600 focus:border-emerald-400 focus:outline-none"
          />
        </div>
      ) : (
        <button type="button" onClick={() => setShowNote(true)} className="text-sm font-semibold text-emerald-300 underline underline-offset-4">
          + Add a note for the moderator
        </button>
      )}
    </div>
  );
}
