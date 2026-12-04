"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Re-render the page's server data when the member comes back to it (the
 * installed app brought to the front, or the tab shown again), at most once
 * every `minutes`. That is what keeps the start screen's feed live without a
 * timer that renders the page while nobody is looking.
 */
export function RefreshOnReturn({ minutes = 5 }: { minutes?: number }) {
  const router = useRouter();
  useEffect(() => {
    let last = Date.now();
    const onVisible = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < minutes * 60_000) return;
      last = Date.now();
      router.refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [router, minutes]);
  return null;
}
