"use client";

import { useState } from "react";
import { ShareButtons } from "@/components/ShareButtons";

const SITE = process.env.NEXT_PUBLIC_APP_URL || "https://www.ikratom.org";

/**
 * "Share this page" for hub pages (PJ round 5 idea 3: a state war room, the
 * calendar, a meeting). One tap opens the phone's own share sheet; where there
 * is none (most desktops) it opens the same row of share links campaigns use.
 *
 * `path` comes from the server, so the shared link is the canonical page and
 * never carries the viewer's query string or anything else from their session.
 */
export function SharePageButton({ path, title, text, className = "" }: {
  path: string;
  title: string;
  text: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const url = `${SITE}${path}`;

  async function onClick() {
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title, text, url });
        return;
      } catch (e) {
        // A cancel is a cancel; anything else falls through to the links.
        if ((e as Error)?.name === "AbortError") return;
      }
    }
    setOpen((v) => !v);
  }

  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => void onClick()}
        aria-expanded={open}
        className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-emerald-700/50 bg-emerald-950/20 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:border-emerald-400"
      >
        <span aria-hidden>↗</span> Share this page
      </button>
      {open && (
        <div className="mt-2">
          <ShareButtons url={url} title={title} text={text} compact />
        </div>
      )}
    </div>
  );
}
