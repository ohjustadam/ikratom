"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import Link from "@/components/Link";
import { createClient } from "@/lib/supabase/client";
import { publicHandle, publicRole, type PublicRole } from "@/lib/public-handle";
import { chatWindow } from "@/lib/live-events";
import { isSendKey } from "@/lib/enter-to-send";
import { deleteLiveChat, postLiveChat, type LiveChatMessage } from "@/modules/live/chat-actions";
import { LiveChatLine } from "./LiveChatLine";

/**
 * The watch-party chat beside a hearing's video (migration 0357). Anyone reads
 * it, like a YouTube live chat; signed-in members post, and only they get it
 * live (realtime + "N here"), which keeps a crowd of visitors off the free
 * tier's realtime connection cap. Visitors see the chat as it stood when they
 * opened the page, with a sign-in link. @handle only, every line reportable.
 */

type Profile = { id: string; username: string | null; state: string | null; is_admin?: boolean | null; is_owner?: boolean | null; is_advocate_leader?: boolean | null };
type Me = { id: string; handle: string; isAdmin: boolean };
const COLS = "id, event_id, user_id, body, created_at";

export function LiveChat({ eventId, slug, startsAt, featureUntil }: {
  eventId: string;
  slug: string;
  startsAt: string;
  featureUntil: string | null;
}) {
  const [messages, setMessages] = useState<LiveChatMessage[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [tags, setTags] = useState<Record<string, PublicRole>>({});
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [phase, setPhase] = useState<"before" | "open" | "closed" | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [here, setHere] = useState(1);
  const [pending, start] = useTransition();
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const known = useRef(new Set<string>());

  useEffect(() => {
    const tick = () => setPhase(chatWindow(startsAt, featureUntil));
    tick();
    const t = setInterval(tick, 60_000);
    return () => clearInterval(t);
  }, [startsAt, featureUntil]);

  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;
    let channel: RealtimeChannel | null = null;

    const learn = async (ids: string[]) => {
      const want = ids.filter((id) => !known.current.has(id));
      if (!want.length) return [] as Profile[];
      want.forEach((id) => known.current.add(id));
      const { data } = await supabase.rpc("get_public_profiles", { p_ids: want });
      const rows = (data ?? []) as Profile[];
      if (cancelled) return rows;
      setNames((cur) => ({ ...cur, ...Object.fromEntries(rows.map((r) => [r.id, publicHandle(r)])) }));
      setTags((cur) => {
        const next = { ...cur };
        for (const r of rows) {
          const tag = publicRole(r);
          if (tag) next[r.id] = tag;
        }
        return next;
      });
      return rows;
    };

    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      const { data } = await supabase.from("live_event_messages").select(COLS)
        .eq("event_id", eventId).order("created_at", { ascending: false }).limit(150);
      if (cancelled) return;
      const rows = ((data ?? []) as LiveChatMessage[]).reverse();
      setMessages(rows);
      const uid = session?.user.id;
      const profiles = await learn([...new Set([...rows.map((r) => r.user_id), ...(uid ? [uid] : [])])]);
      if (cancelled) return;
      if (!session || !uid) {
        setMe(null);
        return;
      }
      const mine = profiles.find((p) => p.id === uid);
      setMe({ id: uid, handle: publicHandle(mine), isAdmin: Boolean(mine?.is_admin || mine?.is_owner) });

      // The SELECT policy covers anon too, but realtime is for members only;
      // with their JWT set first (AGENTS.md pitfall 1).
      supabase.realtime.setAuth(session.access_token);
      const filter = `event_id=eq.${eventId}`;
      channel = supabase.channel(`live-chat:${eventId}`, { config: { presence: { key: uid } } });
      channel.on("postgres_changes", { event: "INSERT", schema: "public", table: "live_event_messages", filter }, (p) => {
        const m = p.new as LiveChatMessage;
        setMessages((cur) => (cur.some((x) => x.id === m.id) ? cur : [...cur, m].slice(-300)));
        learn([m.user_id]).catch(() => { /* the line shows "@member" until the next load */ });
      });
      // REPLICA IDENTITY FULL (0357) lets the event_id filter match deletes.
      channel.on("postgres_changes", { event: "DELETE", schema: "public", table: "live_event_messages", filter }, (p) => {
        const id = (p.old as { id?: string })?.id;
        if (id) setMessages((cur) => cur.filter((x) => x.id !== id));
      });
      channel.on("presence", { event: "sync" }, () => setHere(Math.max(1, Object.keys(channel!.presenceState()).length)));
      channel.subscribe(async (status) => {
        if (status === "SUBSCRIBED") await channel!.track({ at: new Date().toISOString() });
      });
    })();
    return () => {
      cancelled = true;
      if (channel) supabase.removeChannel(channel);
    };
  }, [eventId]);

  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  function send() {
    const body = draft.trim();
    if (!body) return;
    setError(null);
    setDraft("");
    stick.current = true;
    start(async () => {
      try {
        const r = await postLiveChat(eventId, body);
        if (!r.ok) { setError(r.error); setDraft(body); }
      } catch {
        setDraft(body);
        setError("Couldn't send. Check your connection and try again.");
      }
    });
  }

  async function remove(id: string) {
    if (!confirm("Delete this message?")) return;
    const r = await deleteLiveChat(id);
    if (!r.ok) setError(r.error);
    else setMessages((cur) => cur.filter((x) => x.id !== id));
  }

  return (
    <section aria-label="Watch party chat" className="flex h-full flex-col rounded-lg border border-emerald-700/30 bg-zinc-950/60">
      <p className="flex items-center gap-1.5 border-b border-zinc-900 px-3 py-2 text-xs text-zinc-400">
        <span className="font-semibold text-zinc-200">Watch party chat</span>
        <span aria-hidden="true">·</span>
        {me ? (
          <>
            <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
            {here} {here === 1 ? "member" : "members"} here now
          </>
        ) : (
          <span>{messages.length} {messages.length === 1 ? "message" : "messages"}</span>
        )}
      </p>
      <div ref={scroller} role="log" aria-live="polite"
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}
        className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3 text-sm">
        {me !== undefined && messages.length === 0 && (
          <p className="py-12 text-center text-xs text-zinc-500">No messages yet. Watch together and say what you see.</p>
        )}
        {messages.map((m) => (
          <LiveChatLine key={m.id} m={m} startsAt={startsAt}
            name={me && m.user_id === me.id ? me.handle : names[m.user_id] ?? "@member"}
            tag={tags[m.user_id]} mine={Boolean(me && m.user_id === me.id)}
            canDelete={Boolean(me && (m.user_id === me.id || me.isAdmin))} canReport={Boolean(me && m.user_id !== me.id)}
            onDelete={remove} />
        ))}
      </div>
      <div className="border-t border-zinc-900 p-3">
        {me === null ? (
          <p className="text-sm text-zinc-300">
            <Link href={`/login?redirect=${encodeURIComponent(`/live/${slug}`)}`} className="font-semibold text-emerald-400 hover:underline">
              Sign in
            </Link>{" "}
            to chat and see new messages as they come in. It&apos;s free.
          </p>
        ) : me && phase === "open" ? (
          <div className="flex gap-2">
            <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={1} maxLength={500}
              onKeyDown={(e) => { if (isSendKey(e)) { e.preventDefault(); send(); } }}
              placeholder="Say something to the watch party…" aria-label="Message"
              className="min-h-11 flex-1 resize-none rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-base text-zinc-100 placeholder-zinc-600 focus:border-emerald-500 focus:outline-none sm:text-sm" />
            <button type="button" onClick={send} disabled={pending || !draft.trim()}
              className="min-h-11 rounded-md bg-emerald-500 px-4 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40">
              Send
            </button>
          </div>
        ) : me && phase ? (
          <p className="text-xs text-zinc-500">
            {phase === "before"
              ? "The chat opens a day before the hearing."
              : "This chat is closed. It stays here as the record of what people said."}
          </p>
        ) : null}
        {error && <p role="alert" className="mt-2 text-xs text-red-300">{error}</p>}
      </div>
    </section>
  );
}
