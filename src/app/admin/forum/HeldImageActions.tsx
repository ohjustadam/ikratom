"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { reviewForumImage } from "@/modules/forum/image-moderation-actions";
import { reviewGroupImage } from "@/modules/coalitions/image-review-actions";

/** Approve / remove one held forum or group image. */
export function HeldImageActions({ photoId, from = "forum" }: { photoId: string; from?: "forum" | "group" }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function review(decision: "approve" | "remove") {
    setError(null);
    startTransition(async () => {
      const r = await (from === "group" ? reviewGroupImage : reviewForumImage)({ photoId, decision });
      if ("error" in r && r.error) setError(r.error);
      else router.refresh();
    });
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <button onClick={() => review("approve")} disabled={pending}
        className="rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50">
        {pending ? "…" : "Approve"}
      </button>
      <button onClick={() => review("remove")} disabled={pending}
        className="rounded-md border border-red-800/60 px-3 py-1.5 text-xs font-semibold text-red-300 hover:border-red-500 disabled:opacity-50">
        Remove
      </button>
      {error && <span className="text-red-300">{error}</span>}
    </div>
  );
}
