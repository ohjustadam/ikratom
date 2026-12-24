"use client";

import { useEffect, useRef, useState } from "react";
import { RoleTag } from "@/components/RoleTag";
import { publicHandle, publicRole, type PublicRole } from "@/lib/public-handle";
import { createClient } from "@/lib/supabase/client";
import type { RealtimeChannel } from "@supabase/supabase-js";
import type { ChatMessage } from "./actions";
import { ReportButton } from "@/modules/reports/components/ReportButton";
import { useChromeMe } from "@/components/chrome/ChromeProvider";
import { FormattedText } from "./FormattedText";
import { useLoungeSeen } from "./use-lounge-seen";
import { useLoungeSend } from "./use-lounge-send";
import { LoungeBox } from "./LoungeBox";
import { MessageLink } from "@/modules/dm/components/MessageLink";
import { useMessageTargets } from "@/modules/dm/use-message-targets";

/**
 * Live community chat for the forum index. Three jobs in one component:
 *   1. Show last N messages, append new ones in realtime
 *   2. Show "X online now" via Realtime presence
 *   3. Let users post + delete (own messages or any if admin)
 *
 * Why this lives at /forum and not as a global widget: the goal is to make
 * the forum feel inhabited, not to replace DMs or threads. Putting it on
 * /forum specifically means people land here, see activity, and stick.
 *
 * Anti-flood UX: rate limit is enforced server-side; the client just shows
 * the error if it bounces.
 */

type Author = { id: string; name: string; isAdmin: boolean; role?: PublicRole | null };

export function Lounge({
  room,
  initial,
  authors,
  me,
  isAdmin,
  signedIn,
}: {
  room: string;
  initial: ChatMessage[];
  authors: Record<string, { name: string; isAdmin: boolean; role?: PublicRole | null }>;
  me: { id: string; name: string } | null;
  isAdmin: boolean;
  signedIn: boolean;
}) {
  const myUsername = useChromeMe().username?.toLowerCase() ?? null;
  const [messages, setMessages] = useState<ChatMessage[]>(initial);
  const [authorMap, setAuthorMap] = useState<Record<string, { name: string; isAdmin: boolean; role?: PublicRole | null }>>(authors);
  const [error, setError] = useState<string | null>(null);
  const [presenceCount, setPresenceCount] = useState<number>(1);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);

  const people = [...new Set(messages.map((m) => authorMap[m.user_id]?.name).filter((n) => n?.startsWith("@")).map((n) => n.slice(1).toLowerCase()))]
    .filter((u) => u !== myUsername);
  const composer = useLoungeSend({ room, people, signedIn, requireSignIn: async () => false, setError });
  const canMessage = useMessageTargets(messages.map((m) => m.user_id), me?.id ?? null);

  // This is the Lounge too: being here clears the badge, same as the popup.
  useLoungeSeen(signedIn && room === "lounge", messages.length);

  // Realtime: subscribe to inserts + deletes in this room and presence
  useEffect(() => {
    if (typeof window === "undefined") return;
    const supabase = createClient();

    let cancelled = false;
    let activeChannel: RealtimeChannel | null = null;

    // chat_messages SELECT policy is `to authenticated` — Realtime evaluates
    // RLS for the receiving WebSocket, so we must attach the user's JWT
    // before subscribing or every postgres_changes payload is silently
    // dropped. (forum_posts has `to public` SELECT so realtime there
    // "just works" without this — that's the diff that hid this bug.)
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (cancelled) return;
      if (session) {
        supabase.realtime.setAuth(session.access_token);
      }

      const channel: RealtimeChannel = supabase.channel(`lounge:${room}`, {
        config: { presence: { key: me?.id ?? `anon-${Math.random().toString(36).slice(2, 8)}` } },
      });
      activeChannel = channel;

      channel.on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "chat_messages", filter: `room=eq.${room}` },
        (payload) => {
          const m = payload.new as ChatMessage;
          setMessages((cur) => (cur.some((x) => x.id === m.id) ? cur : [...cur, m]));
          // Lazy-fetch the author name via the SECURITY DEFINER RPC so we
          // can resolve names regardless of viewer's RLS scope. (Direct
          // profiles SELECT only works for admins or self.)
          if (m.user_id && !(m.user_id in authorMap)) {
            supabase
              .rpc("get_public_profile", { p_id: m.user_id })
              .then((res: { data: { id: string; username: string | null; state: string | null; is_admin: boolean | null; is_advocate_leader?: boolean | null }[] | null }) => {
                const row = res.data?.[0];
                if (cancelled || !row) return;
                setAuthorMap((cur) => ({
                  ...cur,
                  [row.id]: { name: publicHandle(row), isAdmin: !!row.is_admin, role: publicRole(row) },
                }));
              }, () => { /* RPC failed (e.g. network) — name stays "…"; non-fatal, but handle the rejection so it isn't unhandled */ });
          }
        },
      );

      channel.on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "chat_messages", filter: `room=eq.${room}` },
        (payload) => {
          const id = (payload.old as { id?: string })?.id;
          if (!id) return;
          setMessages((cur) => cur.filter((x) => x.id !== id));
        },
      );

      channel.on("presence", { event: "sync" }, () => {
        const state = channel.presenceState();
        setPresenceCount(Object.keys(state).length);
      });

      channel.subscribe(async (status) => {
        if (status === "SUBSCRIBED" && me) {
          await channel.track({ user_id: me.id, name: me.name, online_at: new Date().toISOString() });
        }
      });
    })();

    return () => {
      cancelled = true;
      if (activeChannel) supabase.removeChannel(activeChannel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, me?.id]);

  // Auto-scroll to bottom unless the user has scrolled up
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    if (stickToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length]);

  function onScroll(e: React.UIEvent<HTMLDivElement>) {
    const el = e.currentTarget;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distanceFromBottom < 60;
  }

  function send() {
    stickToBottomRef.current = true;
    void composer.send();
  }

  return (
    <div className="rounded-lg border border-emerald-700/30 bg-zinc-950/60 p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 font-semibold">
            <span className="text-lg">Lounge</span>
            <span className="rounded bg-emerald-950/40 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
              Live
            </span>
          </h2>
          <p className="text-xs text-zinc-500">
            Quick chat for everyone — no state required. Threads are still where long-form goes.
          </p>
        </div>
        <span className="flex items-center gap-1.5 rounded-md bg-zinc-900/60 px-2 py-1 text-xs text-zinc-400">
          <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
          {presenceCount} online now
        </span>
      </div>

      <div
        ref={scrollerRef}
        onScroll={onScroll}
        className="h-72 space-y-1.5 overflow-y-auto rounded-md border border-zinc-900 bg-zinc-950 p-3 text-sm"
      >
        {messages.length === 0 && (
          <p className="py-12 text-center text-xs text-zinc-600">
            Be the first to say hi.
          </p>
        )}
        {messages.map((m) => {
          const author = authorMap[m.user_id];
          const canDelete = signedIn && (isAdmin || (me && me.id === m.user_id));
          return (
            // One line of flowing text, not a flex row: the message wraps under
            // the name across the full width instead of squeezing into a thin
            // column beside it on a phone.
            <div key={m.id} className="group wrap-anywhere">
              <a
                href={`/profile/${m.user_id}`}
                className={`font-semibold ${
                  author?.isAdmin ? "text-amber-300" : "text-emerald-300"
                } hover:underline`}
              >
                {author?.name ?? "…"}
                <RoleTag role={author?.role ?? (author?.isAdmin ? "admin" : null)} />
              </a>
              <span className="text-zinc-600">: </span>
              <span className="whitespace-pre-wrap text-zinc-200"><FormattedText body={m.body} me={myUsername} /></span>
              <span className="ml-2 whitespace-nowrap text-[10px] text-zinc-700">
                {new Date(m.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </span>
              {canDelete && (
                <button
                  onClick={() => void composer.remove(m.id)}
                  className="ml-2 hidden text-[10px] text-zinc-600 hover:text-red-400 group-hover:inline pointer-coarse:inline"
                  aria-label="Delete"
                >
                  ✕
                </button>
              )}
              {canMessage.has(m.user_id) && author && (
                <MessageLink to={m.user_id} name={author.name} iconOnly className="ml-2 text-xs text-zinc-500 hover:text-emerald-400" />
              )}
              {signedIn && me?.id !== m.user_id && (
                <ReportButton targetType="lounge_message" targetId={m.id} label="⚑"
                  className="ml-2 text-[10px] text-zinc-700 hover:text-red-400" />
              )}
            </div>
          );
        })}
      </div>

      {signedIn ? (
        <LoungeBox composer={composer} error={error} onSend={send} />
      ) : (
        <p className="mt-3 rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-500">
          <a href="/login?redirect=/forum" className="text-emerald-400 hover:underline">
            Sign in
          </a>{" "}
          to join the chat.
        </p>
      )}
    </div>
  );
}

interface AuthorMap {
  [k: string]: Author;
}
// keep type referenced for d.ts consumers; not used directly above
export type { AuthorMap };
