"use client";

import { useState } from "react";
import { openHelp } from "./open-help";

const TRY = ["How do I connect my email?", "Remind me Monday at 9 to send a letter", "Make the colors lighter"];

/** The question box on /tutorials. It opens the help panel with the question asked. */
export function AskBox() {
  const [text, setText] = useState("");
  return (
    <section aria-labelledby="ask-box" className="rounded-lg border border-emerald-700/50 bg-emerald-950/20 p-5">
      <h2 id="ask-box" className="text-xl font-bold text-zinc-100">Ask for help</h2>
      <p className="mt-1 text-sm text-zinc-300">Type what you&apos;re trying to do. The same helper is behind the Help tab on every page.</p>
      <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); openHelp(text.trim() || undefined); setText(""); }}>
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={400} aria-label="Ask for help" placeholder="How do I…" className="min-h-11 min-w-0 flex-1 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-base text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none" />
        <button type="submit" className="min-h-11 rounded-md bg-emerald-500 px-5 text-sm font-semibold text-zinc-950 hover:bg-emerald-400">Ask</button>
      </form>
      <div className="mt-3 flex flex-wrap gap-2">
        {TRY.map((q) => <button key={q} type="button" onClick={() => openHelp(q)} className="min-h-11 rounded-full border border-zinc-700 px-4 text-left text-sm text-zinc-200 hover:border-emerald-500 hover:text-emerald-300">{q}</button>)}
      </div>
    </section>
  );
}
