"use client";

import { useState } from "react";
import Link from "@/components/Link";
import type { Breakdown, PartState } from "@/lib/link-breakdown";

/**
 * The link report (Share it v2): every part of iKratom one link touches, what
 * we already have, and what the member can do now. Large type, plain words.
 */
const BADGE: Record<PartState, { text: string; cls: string }> = {
  have: { text: "We have it", cls: "bg-emerald-900/70 text-emerald-200" },
  new: { text: "Coming", cls: "bg-sky-900/70 text-sky-200" },
  asked: { text: "Asked", cls: "bg-amber-900/70 text-amber-200" },
  none: { text: "Not yet", cls: "bg-zinc-800 text-zinc-400" },
};

export function LinkBreakdown({ breakdown: b }: { breakdown: Breakdown }) {
  const [open, setOpen] = useState(true);
  return (
    <section aria-label="Link report" className="mt-4 rounded-xl border-2 border-zinc-700 bg-zinc-950/70">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left">
        <span>
          <span className="block text-xl font-bold text-zinc-50">📋 Link report</span>
          <span className="block text-base text-zinc-400">
            This link connects to {b.have} part{b.have === 1 ? "" : "s"} of iKratom
            {b.actions > 0 ? ` and gives you ${b.actions} thing${b.actions === 1 ? "" : "s"} to do` : ""}.
          </span>
        </span>
        <span aria-hidden className="text-2xl text-zinc-400">{open ? "−" : "+"}</span>
      </button>
      {open && (
        <ul className="divide-y divide-zinc-800 border-t border-zinc-800">
          {b.parts.map((p) => (
            <li key={p.key} className="flex flex-wrap items-start gap-3 px-4 py-3">
              <span aria-hidden className="text-2xl">{p.icon}</span>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-lg font-semibold text-zinc-100">
                  {p.label}
                  <span className={`rounded px-2 py-0.5 text-sm font-bold ${BADGE[p.state].cls}`}>{BADGE[p.state].text}</span>
                </p>
                <p className="break-words text-base text-zinc-300">
                  {p.href && !p.action ? <Link href={p.href} className="text-emerald-300 underline underline-offset-4">{p.detail}</Link> : p.detail}
                </p>
              </div>
              {p.action && p.href && (p.key === "share" ? <ShareOurLink href={p.href} /> : (
                <Link href={p.href} className="rounded-lg border-2 border-emerald-600 px-3 py-2 text-base font-semibold text-emerald-100 hover:border-emerald-400">
                  {p.action}
                </Link>
              ))}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ShareOurLink({ href }: { href: string }) {
  const [done, setDone] = useState(false);
  async function go() {
    const url = `${window.location.origin}${href}`;
    try {
      if (navigator.share) await navigator.share({ url });
      else await navigator.clipboard.writeText(url);
      setDone(true);
    } catch { /* the member closed the share sheet */ }
  }
  return (
    <button type="button" onClick={go}
      className="rounded-lg border-2 border-emerald-600 px-3 py-2 text-base font-semibold text-emerald-100 hover:border-emerald-400">
      {done ? "Link ready ✓" : "Share our link"}
    </button>
  );
}
