"use client";

import { useState } from "react";
import Link from "@/components/Link";
import { nextSteps, type SetupFacts, type SetupStep } from "./next-steps";

const SKIP_KEY = "ik:help:skipped";
const readSkipped = (): string[] => {
  try { const v = JSON.parse(localStorage.getItem(SKIP_KEY) ?? "[]"); return Array.isArray(v) ? v.map(String) : []; } catch { return []; }
};

/** "Set up next": up to three things this member hasn't turned on yet. */
export function SetupNext({ facts, onDo, onGo }: { facts: SetupFacts; onDo: (what: NonNullable<SetupStep["does"]>) => void; onGo: () => void }) {
  const [skipped, setSkipped] = useState(readSkipped);
  const { todo, done, total } = nextSteps(facts, skipped);
  if (todo.length === 0) {
    return done === total ? <p className="rounded-lg border border-emerald-700/50 bg-emerald-950/30 p-3 text-sm text-emerald-200">✓ You&apos;ve set up everything. Nice work.</p> : null;
  }
  const skip = (id: string) => {
    const next = [...skipped, id];
    setSkipped(next);
    try { localStorage.setItem(SKIP_KEY, JSON.stringify(next)); } catch { /* it comes back next time */ }
  };
  const button = "inline-flex min-h-11 shrink-0 items-center rounded-md bg-emerald-500 px-3 text-sm font-semibold text-zinc-950 hover:bg-emerald-400";
  return (
    <section aria-labelledby="help-next">
      <div className="flex items-baseline justify-between gap-3">
        <h3 id="help-next" className="font-semibold text-zinc-100">Set up next</h3>
        <p className="text-xs text-zinc-400">{done} of {total} done</p>
      </div>
      <ul className="mt-2 space-y-2">
        {todo.slice(0, 3).map((s) => (
          <li key={s.id} className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-3">
            <div className="flex items-center gap-3">
              <span aria-hidden className="w-7 shrink-0 text-center text-xl">{s.icon}</span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-zinc-100">{s.title}</p>
                <p className="text-sm text-zinc-400">{s.why}</p>
              </div>
              {s.does
                ? <button type="button" onClick={() => onDo(s.does!)} className={button}>{s.label}</button>
                : <Link href={s.href} onClick={onGo} className={button}>{s.label}</Link>}
            </div>
            <button type="button" onClick={() => skip(s.id)} aria-label={`Not for me: ${s.title}`} className="ml-10 mt-1 py-1 text-xs text-zinc-400 underline underline-offset-4 hover:text-zinc-200">Not for me</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
