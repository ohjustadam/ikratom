"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { publicHandle, publicRole, type PublicRole } from "@/lib/public-handle";
import { RoleTag } from "@/components/RoleTag";
import { ReportButton } from "@/modules/reports/components/ReportButton";
import { deleteGroupChat, postGroupChat, type GroupChatMessage } from "@/modules/coalitions/chat-actions";
import { isSendKey } from "@/lib/enter-to-send";
import { MessageLink } from "@/modules/dm/components/MessageLink";
import { useMessageTargets } from "@/modules/dm/use-message-targets";
import { TagAssist } from "@/modules/tags/components/TagAssist";
import { TagText } from "@/modules/tags/components/TagText";
import { useTagBox } from "@/modules/tags/use-tag-box";

/**
 * A group's live chat (migration 0291), on the Lounge pattern: the last
 * messages from the server, then realtime inserts and deletes, plus "N here
 * now" from presence. @handle only; every line but your own can be reported.
 */
export function GroupChat({ coalitionId, slug, initial, handles, tags = {}, me, canModerate }: {
  coalitionId: string;
  slug: string;
  initial: GroupChatMessage[];
  handles: Record<string, string>;
  /** Leader / Admin tags by member id, from get_public_profiles. */
  tags?: Record<string, PublicRole>;
  me: { id: string; handle: string };
  canModerate: boolean;
}) {
  const [messages, setMessages] = useState(initial);
  const [names, setNames] = useState(handles);
  const [roleTags, setRoleTags] = useState(tags);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [here, setHere] = useState(1);
  const [pending, start] = useTransition();
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const known = useRef(new Set(Object.keys(handles)));
  const input = useRef<HTMLTextAreaElement>(null);
  const myName = me.handle.replace(/^@/, "").toLowerCase();
  // Suggestions are the group's own members, fetched when "@" is first typed.
  const box = useTagBox({ place: { kind: "group", slug, chat: true }, people: [], text: draft, setText: setDraft, inputRef: input, maxLength: 500 });
  const canMessage = useMessageTargets(messages.map((m) => m.user_id), me.id);

  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;
    let channel: RealtimeChannel | null = null;
    (async () => {
      // The SELECT policy is `to authenticated`: without the JWT, realtime
      // drops every payload silently (AGENTS.md pitfall 1).
      const { data: { session } } = await supabase.auth.getSession();
      if (cancelled) return;
      if (session) supabase.realtime.setAuth(session.access_token);
      const filter = `coalition_id=eq.${coalitionId}`;
      channel = supabase.channel(`group-chat:${coalitionId}`, { config: { presence: { key: me.id } } });
      channel.on("postgres_changes", { event: "INSERT", schema: "public", table: "coalition_chat_messages", filter }, (p) => {
        const m = p.new as GroupChatMessage;
        setMessages((cur) => (cur.some((x) => x.id === m.id) ? cur : [...cur, m].slice(-200)));
        if (!known.current.has(m.user_id)) {
          known.current.add(m.user_id);
          supabase.rpc("get_public_profiles", { p_ids: [m.user_id] }).then((res: { data: { id: string; username: string | null; state: string | null; is_admin?: boolean | null; is_advocate_leader?: boolean | null }[] | null }) => {
            const row = res.data?.[0];
            if (!cancelled && row) {
              setNames((cur) => ({ ...cur, [row.id]: publicHandle(row) }));
              const tag = publicRole(row);
              if (tag) setRoleTags((cur) => ({ ...cur, [row.id]: tag }));
            }
          }, () => { /* the line shows "@member" until the next load */ });
        }
      });
      // REPLICA IDENTITY FULL (0291) lets the coalition_id filter match deletes.
      channel.on("postgres_changes", { event: "DELETE", schema: "public", table: "coalition_chat_messages", filter }, (p) => {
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
  }, [coalitionId, me.id]);

  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  async function send() {
    const typed = draft.trim();
    if (!typed) return;
    setError(null);
    const ok = await box.confirm(typed);
    if (!ok) return;
    const body = ok.text;
    setDraft("");
    stick.current = true;
    start(async () => {
      try {
        const r = await postGroupChat(coalitionId, body, ok.words);
        if (!r.ok) { setError(r.error); setDraft(body); }
      } catch {
        setDraft(body);
        setError("Couldn't send. Check your connection and try again.");
      }
    });
  }

  async function remove(id: string) {
    if (!confirm("Delete this message?")) return;
    const r = await deleteGroupChat(id);
    if (!r.ok) setError(r.error);
    else setMessages((cur) => cur.filter((x) => x.id !== id));
  }

  return (
    <section aria-label="Group chat" className="flex flex-col rounded-lg border border-emerald-700/30 bg-zinc-950/60">
      <p className="flex items-center gap-1.5 border-b border-zinc-900 px-3 py-2 text-xs text-zinc-400">
        <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
        {here} here now · members only
      </p>
      <div ref={scroller} role="log" aria-live="polite"
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}
        className="h-[60vh] space-y-2 overflow-y-auto p-3 text-sm sm:h-96">
        {messages.length === 0 && <p className="py-12 text-center text-xs text-zinc-500">No messages yet. Say hi to your group.</p>}
        {messages.map((m) => (
          // Flowing text, not a flex row: the message wraps under the name
          // instead of squeezing into a thin column beside it on a phone.
          <div key={m.id} id={`m-${m.id}`} className="group wrap-anywhere">
            <span className={`font-semibold ${m.user_id === me.id ? "text-amber-300" : "text-emerald-300"}`}>
              {m.user_id === me.id ? me.handle : names[m.user_id] ?? "@member"}
              <RoleTag role={roleTags[m.user_id]} />
            </span>{" "}
            <span className="whitespace-pre-wrap text-zinc-200"><TagText body={m.body} me={myName} /></span>
            <span className="ml-2 whitespace-nowrap text-[10px] text-zinc-600">
              {new Date(m.created_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
            </span>
            {(m.user_id === me.id || canModerate) && (
              <button type="button" onClick={() => remove(m.id)} aria-label="Delete message"
                className="ml-2 text-[11px] text-zinc-600 hover:text-red-400">✕</button>
            )}
            {canMessage.has(m.user_id) && (
              <MessageLink to={m.user_id} name={names[m.user_id] ?? "@member"} iconOnly className="ml-2 text-xs text-zinc-500 hover:text-emerald-400" />
            )}
            {m.user_id !== me.id && (
              <ReportButton targetType="group_chat_message" targetId={m.id} label="⚑"
                className="ml-2 text-[11px] text-zinc-600 hover:text-red-400" />
            )}
          </div>
        ))}
      </div>
      <div className="border-t border-zinc-900 p-3">
        <TagAssist box={box} />
        <div className="flex gap-2">
          <textarea ref={input} value={draft} {...box.input} rows={1} maxLength={500}
            onKeyDown={(e) => { if (!box.onKeyDown(e) && isSendKey(e)) { e.preventDefault(); void send(); } }}
            placeholder="Message… (@ to tag)" aria-label="Message"
            className="min-h-11 flex-1 resize-none rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-base text-zinc-100 placeholder-zinc-600 focus:border-emerald-500 focus:outline-none sm:text-sm" />
          <button type="button" onClick={() => void send()} disabled={pending || !draft.trim()}
            className="min-h-11 rounded-md bg-emerald-500 px-4 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40">
            Send
          </button>
        </div>
        {error && <p role="alert" className="mt-2 text-xs text-red-300">{error}</p>}
      </div>
    </section>
  );
}
