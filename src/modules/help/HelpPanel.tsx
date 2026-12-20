"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import Link from "@/components/Link";
import { useChrome } from "@/components/chrome/ChromeProvider";
import { askHelp, getSetupFacts } from "./actions";
import { HelpAnswer, type HelpTurn } from "./HelpAnswer";
import { matchTopics } from "./match";
import type { SetupFacts } from "./next-steps";
import { HELP_MAX_QUESTION } from "./prompt";
import { SetupNext } from "./SetupNext";
import { topicById, topicsForPage } from "./topics";
import { parseReminder } from "./when";

const NOTHING = "I don't have an answer for that one. Send it to our team and a real person will reply.";

/**
 * The help panel. It stays open beside the page while you follow along, so it
 * is not a pop-up that blocks the screen. On a phone it covers the page, and
 * closes when you tap a link. Closed, it is only hidden, so the conversation is
 * still there when you come back.
 */
export function HelpPanel({ open, ask, onClose }: { open: boolean; ask: { question?: string; n: number }; onClose: () => void }) {
  const { me } = useChrome();
  const path = usePathname() ?? "/";
  const signedIn = !!me?.userId;
  const [turns, setTurns] = useState<HelpTurn[]>([]);
  const [text, setText] = useState("");
  const [setup, setSetup] = useState<{ facts: SetupFacts; vapidPublicKey: string | null } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const count = useRef(0);

  const refreshSetup = useCallback(() => { if (signedIn) void getSetupFacts().then(setSetup).catch(() => {}); }, [signedIn]);
  // Looked up again after each page change: they may have just done one.
  useEffect(() => { if (open) refreshSetup(); }, [open, refreshSetup, path]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  useEffect(() => { if (turns.length) end.current?.scrollIntoView({ block: "end", behavior: "smooth" }); }, [turns]);

  const add = (turn: Omit<HelpTurn, "key">) => {
    const key = ++count.current;
    setTurns((t) => [...t.slice(-11), { ...turn, key }]);
    return key;
  };

  const submit = async (raw: string) => {
    const question = raw.trim().slice(0, HELP_MAX_QUESTION);
    if (question.length < 2) return;
    setText("");
    const reminder = parseReminder(question, new Date());
    if (reminder) { add({ question, ids: [], reminder }); return; }
    const found = matchTopics(question, path).map((m) => m.topic);
    const own = found.length ? { answer: found[0].answer, ids: found.map((t) => t.id) } : { answer: NOTHING, ids: ["person"] };
    if (!signedIn) { add({ question, ...own }); return; }
    const last = turns.filter((t) => t.answer).at(-1);
    const key = add({ question, ids: [] });
    const ai = await askHelp({ question, path, before: last ? { question: last.question, answer: last.answer!, ids: last.ids } : null }).catch(() => null);
    setTurns((t) => t.map((x) => (x.key !== key ? x : ai ? { ...x, answer: ai.answer, ids: ai.ids.length ? ai.ids : own.ids } : { ...x, ...own })));
  };

  // Opened with a question from the Tutorials page, the dashboard or a link.
  const asked = useRef(0);
  useEffect(() => {
    if (asked.current === ask.n) return;
    asked.current = ask.n;
    if (ask.question) void submit(ask.question); else input.current?.focus();
  });

  const showTopic = (id: string) => { const t = topicById(id)!; add({ question: t.title, answer: t.answer, ids: [id] }); };
  const go = () => { if (window.matchMedia("(max-width: 1023px)").matches) onClose(); };
  const chip = "min-h-11 rounded-full border border-zinc-700 px-4 text-left text-sm text-zinc-200 hover:border-emerald-500 hover:text-emerald-300";

  return (
    <div role="dialog" aria-labelledby="help-title" data-help-panel hidden={!open}
      className="fixed inset-0 z-50 flex flex-col border-zinc-800 bg-zinc-950 text-zinc-100 shadow-2xl lg:inset-y-0 lg:left-auto lg:right-0 lg:w-[26rem] lg:border-l"
      style={{ paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}>
      <header className="flex items-center justify-between gap-3 border-b border-zinc-800 px-4 py-2">
        <h2 id="help-title" className="text-lg font-bold">How can I help?</h2>
        <button type="button" onClick={onClose} aria-label="Close help" className="flex h-11 w-11 items-center justify-center rounded-md text-zinc-300 hover:bg-zinc-900 hover:text-zinc-50">✕</button>
      </header>

      <div className="flex-1 space-y-6 overflow-y-auto px-4 py-4">
        {turns.length === 0 && (
          <>
            {signedIn && setup && <SetupNext facts={setup.facts} onGo={go} onDo={(what) => (what === "reminder" ? void submit("Remind me next week to send a letter") : showTopic("phone-alerts"))} />}
            {!signedIn && me !== null && <p className="text-sm text-zinc-300">New here? <Link href="/signup" onClick={go} className="text-emerald-400 underline underline-offset-4">Create a free account</Link> and I can also set reminders and show you what to set up next.</p>}
          </>
        )}
        {turns.length > 0 && (
          <ol className="space-y-6" aria-live="polite">
            {turns.map((t) => <HelpAnswer key={t.key} turn={t} signedIn={signedIn} vapidPublicKey={setup?.vapidPublicKey ?? null} phoneAlerts={setup?.facts.hasPhoneAlerts ?? false} onGo={go} onReminderSaved={refreshSetup} />)}
          </ol>
        )}
        <section aria-labelledby="help-try">
          <h3 id="help-try" className="text-sm font-semibold text-zinc-400">{turns.length ? "Something else?" : "Questions people ask here"}</h3>
          <div className="mt-2 flex flex-wrap gap-2">
            {topicsForPage(path).map((t) => <button key={t.id} type="button" onClick={() => showTopic(t.id)} className={chip}>{t.title}</button>)}
            {signedIn && <button type="button" onClick={() => { setText("Remind me "); input.current?.focus(); }} className={chip}>Remind me to…</button>}
          </div>
        </section>
        <div ref={end} />
      </div>

      <form onSubmit={(e) => { e.preventDefault(); void submit(text); }} className="border-t border-zinc-800 p-3">
        <div className="flex gap-2">
          <input ref={input} value={text} onChange={(e) => setText(e.target.value)} maxLength={HELP_MAX_QUESTION} aria-label="Ask a question" placeholder="Ask how to do something" enterKeyHint="send"
            className="min-h-11 min-w-0 flex-1 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-base text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none" />
          <button type="submit" disabled={text.trim().length < 2} className="min-h-11 rounded-md bg-emerald-500 px-4 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50">Ask</button>
        </div>
        <p className="mt-2 text-xs text-zinc-400">
          {signedIn ? "Answers come from a free AI, so check anything important. Leave out private details." : "Answers come from our guides."} <Link href="/tutorials" onClick={go} className="underline underline-offset-2 hover:text-zinc-200">All tutorials</Link>
        </p>
      </form>
    </div>
  );
}
