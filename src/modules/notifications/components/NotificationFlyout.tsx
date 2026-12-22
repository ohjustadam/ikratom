"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { markNotificationRead, markAllRead } from "../actions";
import { PhoneAlertNotice } from "./PhoneAlertNotice";

/**
 * Facebook-style notification flyout. Click bell → panel slides
 * down. List in-page so users don't lose their work tab.
 *
 * Sources of notifications (subset for v1, per owner):
 *   - forum-reply-to-your-thread
 *   - intel-tip moderated (approved/rejected)
 *   - bill-status changed on a bill you're subscribed to
 *
 * Unread badge updates in real-time as user views the list.
 */

type Notification = {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  read_at: string | null;
  created_at: string;
};

export function NotificationFlyout({ initialUnreadCount }: { initialUnreadCount: number }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Notification[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [dnd, setDnd] = useState(false);
  const [unread, setUnread] = useState(initialUnreadCount);
  const [, startTransition] = useTransition();
  const ref = useRef<HTMLDivElement | null>(null);

  // Load on first open (lazy — server hit only when bell is clicked).
  // A rejected server action used to leave items=null forever ("Loading…"
  // that never resolves); the .catch now surfaces a real error state instead.
  useEffect(() => {
    if (!open || items !== null) return;
    setLoadError(false);
    // Read via a route handler (not the listNotifications server action): a
    // server action re-renders the calling page, and that render was throwing
    // (500) — which left the flyout permanently unable to load. A plain GET
    // is immune to the page render.
    fetch("/api/notifications?limit=20", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { items?: Notification[]; dnd?: boolean; error?: string }) => {
        setDnd(!!d.dnd);
        if (d.error) {
          setLoadError(true);
          setItems([]);
        } else {
          setItems((d.items ?? []) as Notification[]);
        }
      })
      .catch((e) => {
        console.error("[notifications] failed to load", e);
        setLoadError(true);
        setItems([]);
      });
  }, [open, items]);

  // Click-outside to close
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onEsc);
    };
  }, [open]);

  function onItemClick(n: Notification, e: React.MouseEvent) {
    if (n.link) {
      // Default <a> nav happens, but mark read first.
      // No e.preventDefault() — we want the navigation to proceed.
      // For safety on browsers that'd race the unmount, also fire
      // the action without awaiting.
    }
    if (!n.read_at) {
      startTransition(async () => {
        await markNotificationRead(n.id);
      });
      // Optimistic update
      setItems((prev) =>
        prev
          ? prev.map((x) => (x.id === n.id ? { ...x, read_at: new Date().toISOString() } : x))
          : prev,
      );
      setUnread((c) => Math.max(0, c - 1));
    }
    if (!n.link) {
      e.preventDefault();
    }
  }

  function onMarkAll() {
    startTransition(async () => {
      await markAllRead();
    });
    setItems((prev) =>
      prev ? prev.map((x) => ({ ...x, read_at: x.read_at ?? new Date().toISOString() })) : prev,
    );
    setUnread(0);
  }

  return (
    // Below lg the list hangs from the nearest positioned parent (the phone
    // header, or the account box in the menu) so it always fits the screen.
    <div className="lg:relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="relative inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-zinc-900"
        aria-label={unread > 0 ? `${unread} unread notifications` : "Notifications"}
        aria-expanded={open}
      >
        <BellIcon />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500 px-1 text-[10px] font-bold text-zinc-950">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="absolute inset-x-2 top-full z-40 mt-2 rounded-lg border border-zinc-700 bg-zinc-950 shadow-2xl lg:left-auto lg:right-0 lg:w-80"
        >
          <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-2">
            <h2 className="text-sm font-semibold text-zinc-100">Notifications</h2>
            {unread > 0 && (
              <button
                onClick={onMarkAll}
                className="text-[11px] text-emerald-400 hover:underline"
              >
                Mark all read
              </button>
            )}
          </div>

          <PhoneAlertNotice dnd={dnd} onTurnedOn={() => setDnd(false)} />

          <div className="max-h-[70vh] overflow-y-auto">
            {items === null ? (
              <p className="px-4 py-6 text-center text-sm text-zinc-500">Loading…</p>
            ) : loadError ? (
              <div className="px-4 py-8 text-center">
                <p className="text-2xl">⚠️</p>
                <p className="mt-2 text-sm text-zinc-400">Couldn&apos;t load notifications.</p>
                <button
                  onClick={() => setItems(null)}
                  className="mt-2 text-[11px] text-emerald-400 hover:underline"
                >
                  Try again
                </button>
              </div>
            ) : items.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <p className="text-2xl">📭</p>
                <p className="mt-2 text-sm text-zinc-400">All caught up.</p>
                <p className="mt-1 text-[11px] text-zinc-600">
                  We&apos;ll ping you here when there&apos;s a forum reply,
                  an intel-tip ruling, or a bill status change you&apos;re
                  watching.
                </p>
              </div>
            ) : (
              <ul>
                {items.map((n) => {
                  const isUnread = !n.read_at;
                  return (
                    <li
                      key={n.id}
                      className={`border-b border-zinc-800 last:border-b-0 ${
                        isUnread ? "bg-emerald-950/10" : ""
                      }`}
                    >
                      <a
                        href={n.link ?? "#"}
                        onClick={(e) => onItemClick(n, e)}
                        className="flex items-start gap-3 px-4 py-3 text-sm hover:bg-zinc-900"
                      >
                        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center text-base">
                          {iconForKind(n.kind)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className={`leading-snug ${isUnread ? "font-semibold text-zinc-100" : "text-zinc-300"}`}>
                            {n.title}
                          </p>
                          {n.body && (
                            <p className="mt-0.5 line-clamp-2 text-xs text-zinc-500">
                              {n.body}
                            </p>
                          )}
                          <p className="mt-0.5 text-[10px] text-zinc-600">
                            {timeAgo(n.created_at)}
                          </p>
                        </div>
                        {isUnread && (
                          <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
                        )}
                      </a>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="border-t border-zinc-800 px-4 py-2 text-center">
            <a href="/notifications" className="text-[11px] text-zinc-500 hover:text-emerald-400">
              See all notifications →
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

function iconForKind(kind: string): string {
  switch (kind) {
    case "forum_reply":
    case "thread_reply":
    case "post_reply":
      return "💬";
    case "intel_tip_approved":
      return "✅";
    case "intel_tip_rejected":
      return "🚫";
    case "bill_status":
    case "bill_status_change":
      return "📋";
    case "new_campaign":
      return "📣";
    case "wave_fired":
      return "📨";
    case "meeting":
    case "meeting_reminder":
      return "📅";
    case "feedback_report":
      return "💬";
    default:
      return "🔔";
  }
}

function timeAgo(iso: string): string {
  const sec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (sec < 60) return "just now";
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  const days = Math.floor(sec / 86400);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

function BellIcon() {
  return (
    <svg className="h-5 w-5 text-zinc-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
      <path d="M15 17h5l-1.4-1.4a2 2 0 01-.6-1.4V11a6 6 0 10-12 0v3.2a2 2 0 01-.6 1.4L4 17h5m6 0a3 3 0 11-6 0" />
    </svg>
  );
}
