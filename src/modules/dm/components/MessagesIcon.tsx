"use client";
import Link from "@/components/Link";

/**
 * Client component (2026-07-22). The unread count now arrives as a prop from
 * HeaderAuth (sourced from /api/me) instead of a per-render server action —
 * this component sits in the root layout, and its server-side read was one of
 * the cookie reads forcing every route in the app to render dynamically.
 * See `private/STATIC_CHROME_PLAN.md`.
 */
export function MessagesIcon({ count = 0 }: { count?: number }) {
  return (
    <Link
      href="/messages"
      className="relative inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-zinc-900"
      aria-label={count > 0 ? `${count} unread messages` : "Messages"}
    >
      <ChatIcon />
      {count > 0 && (
        <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500 px-1 text-[10px] font-bold text-zinc-950">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </Link>
  );
}

function ChatIcon() {
  return (
    <svg className="h-5 w-5 text-zinc-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
      <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
    </svg>
  );
}
