"use client";

import { useState } from "react";

/** The call script, with one-tap copy for reading it off the phone. */
export function CallScript({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-lg border border-emerald-800/60 bg-emerald-950/20 p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-bold uppercase tracking-widest text-emerald-300">What to say when you call</p>
        <button
          type="button"
          onClick={() => {
            navigator.clipboard?.writeText(text).then(
              () => {
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              },
              () => setCopied(false),
            );
          }}
          className="rounded-md border border-emerald-700 px-2.5 py-1 text-xs font-semibold text-emerald-200 hover:border-emerald-500"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-zinc-200">{text}</p>
    </div>
  );
}
