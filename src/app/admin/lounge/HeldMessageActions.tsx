"use client";

import { useState, useTransition } from "react";
import { releaseHeldMessage, dismissHeldMessage } from "@/modules/admin/lounge-actions";

/**
 * Release / Dismiss for one held Lounge message. Plain buttons calling the
 * actions (not form actions), so a 2FA refusal comes back as a result: the
 * code pop-up opens on the page and the click finishes once the code is in.
 */
export function HeldMessageActions({ id }: { id: string }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function run(action: typeof releaseHeldMessage) {
    setError(null);
    startTransition(async () => {
      const r = await action(id);
      if ("error" in r) setError(r.error);
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={pending}
        onClick={() => run(releaseHeldMessage)}
        className="rounded bg-emerald-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-60"
      >
        Release
      </button>
      <button
        type="button"
        disabled={pending}
        onClick={() => run(dismissHeldMessage)}
        className="rounded bg-zinc-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-zinc-600 disabled:opacity-60"
      >
        Dismiss
      </button>
      {error && <span className="text-xs text-red-300">{error}</span>}
    </div>
  );
}
