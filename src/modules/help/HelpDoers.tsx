"use client";

import { useState, useTransition } from "react";
import { EnablePushNudgeClient } from "@/components/EnablePushNudgeClient";
import { submitFeedback } from "@/modules/feedback/actions";
import { ACCENTS } from "@/modules/ui/accents";
import { readAppearance, setAccentPreset, setTheme } from "@/modules/ui/theme-runtime";

/** Things the help panel does on the spot, so nobody has to go looking for a setting. */

export function ColorPicker() {
  const [now, setNow] = useState(() => readAppearance());
  const pick = (run: () => void) => { run(); setNow(readAppearance()); };
  const mode = "min-h-11 flex-1 rounded-md border px-3 text-sm aria-pressed:border-emerald-500 aria-pressed:text-emerald-300 border-zinc-700 text-zinc-200";
  return (
    <div className="rounded-lg border border-zinc-700 bg-zinc-900/50 p-3">
      <div className="flex flex-wrap gap-2">
        {ACCENTS.map((a) => (
          <button key={a.id} type="button" aria-label={a.label} aria-pressed={now.accent === a.id} onClick={() => pick(() => setAccentPreset(a.id))}
            className="h-11 w-11 rounded-full border-2 border-transparent ring-offset-2 ring-offset-zinc-950 aria-pressed:ring-2 aria-pressed:ring-zinc-200" style={{ background: a.swatch }} />
        ))}
      </div>
      <div className="mt-3 flex gap-2">
        <button type="button" aria-pressed={now.theme === "dark"} onClick={() => pick(() => setTheme("dark"))} className={mode}>🌙 Dark</button>
        <button type="button" aria-pressed={now.theme === "light"} onClick={() => pick(() => setTheme("light"))} className={mode}>☀️ Light</button>
      </div>
    </div>
  );
}

export function PhoneAlerts({ vapidPublicKey }: { vapidPublicKey: string }) {
  return <EnablePushNudgeClient headline="Turn on alerts on this device" sub="Your browser asks you to allow it. You can turn it off any time." vapidPublicKey={vapidPublicKey} />;
}

/** Sends the question to the team, but only when they press the button. */
export function AskPerson({ question, signedIn }: { question: string; signedIn: boolean }) {
  const [text, setText] = useState(question);
  const [note, setNote] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [pending, start] = useTransition();
  if (sent) return <p role="status" className="rounded-lg border border-emerald-700/50 bg-emerald-950/30 p-3 text-sm text-emerald-200">✓ Sent to the team. {signedIn ? "The reply shows up in your alerts." : "Want an answer? Use the Feedback tab and leave your email."}</p>;
  const send = () => start(async () => {
    const r = await submitFeedback({ message: `Help question: ${text.trim()}`, pageUrl: window.location.href, userAgent: navigator.userAgent }).catch(() => ({ error: "That didn't send. Try again." }));
    if ("error" in r) setNote(r.error); else setSent(true);
  });
  return (
    <div className="rounded-lg border border-zinc-700 bg-zinc-900/50 p-3">
      <label className="block text-sm text-zinc-400">Your message to the team
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={2000} className="mt-1 w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none" />
      </label>
      {note && <p role="alert" className="mt-2 text-sm text-red-400">{note}</p>}
      <button type="button" onClick={send} disabled={pending || text.trim().length < 3} className="mt-2 min-h-11 rounded-md bg-emerald-500 px-4 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50">{pending ? "Sending…" : "Send to a person"}</button>
    </div>
  );
}
