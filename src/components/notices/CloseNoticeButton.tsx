"use client";

import { closeNotice } from "./closed-store";

/** The ✕ on a site-wide bar. 44px square, the smallest comfortable finger target. */
export function CloseNoticeButton({ noticeKey, title, className = "" }: { noticeKey: string; title: string; className?: string }) {
  return (
    <button
      type="button"
      onClick={() => closeNotice(noticeKey)}
      aria-label={`Close this notice: ${title}`}
      title="Close"
      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-md opacity-80 hover:bg-zinc-950/40 hover:opacity-100 focus-visible:outline-2 focus-visible:outline-current ${className}`}
    >
      <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <path d="M5 5l10 10M15 5L5 15" />
      </svg>
    </button>
  );
}
