"use client";

import { useState, useTransition } from "react";
import { turnOffDoNotDisturb } from "../actions";

/**
 * Says, at the top of the bell's list, that Do Not Disturb is holding every
 * phone alert, with one tap to end it. A member had it on for eight weeks and
 * thought alerts were broken (PJ round 7). We never switch it off for anyone.
 */
export function PhoneAlertNotice({ dnd, onTurnedOn }: { dnd: boolean; onTurnedOn: () => void }) {
  const [pending, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);
  if (!dnd) return null;

  function turnOn() {
    setFailed(false);
    startTransition(async () => {
      const res = await turnOffDoNotDisturb().catch(() => ({ error: "failed" }));
      if ("error" in res) setFailed(true);
      else onTurnedOn();
    });
  }

  return (
    <div className="flex items-center justify-between gap-3 border-b border-amber-800/50 bg-amber-950/20 px-4 py-2 text-xs text-amber-100">
      <span>
        🔕 {failed ? "That didn't save. Please try again." : "Do Not Disturb is on, so your phone gets no alerts."}
      </span>
      <button
        type="button"
        onClick={turnOn}
        disabled={pending}
        className="shrink-0 rounded bg-amber-700 px-2 py-1 font-semibold text-white hover:bg-amber-600 disabled:opacity-60"
      >
        {pending ? "Saving…" : "Turn alerts on"}
      </button>
    </div>
  );
}
