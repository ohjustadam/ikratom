"use client";

import { useState } from "react";
import Link from "@/components/Link";
import { leafStatusNote, type LeafTone } from "@/lib/leaf-status-note";

export type StateLeaf = { code: string; name: string; status: string | null };

const TONE: Record<LeafTone, string> = {
  stop: "border-red-700/60 bg-red-950/40 text-red-100",
  caution: "border-amber-700/60 bg-amber-950/30 text-amber-100",
  ok: "border-emerald-700/60 bg-emerald-950/30 text-emerald-100",
};

/** Pick your state: tells the reader whether the leaf route is open to them. */
export function StateLeafCheck({ states }: { states: StateLeaf[] }) {
  const [code, setCode] = useState("");
  const picked = states.find((s) => s.code === code);
  const note = picked ? leafStatusNote(picked.name, picked.status) : null;

  return (
    <section className="mb-8 rounded-lg border border-zinc-800 bg-zinc-950/60 p-5">
      <label htmlFor="leaf-state" className="block text-sm font-semibold text-zinc-200">
        Where do you live? Check this before you buy leaf.
      </label>
      <select
        id="leaf-state"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        className="mt-2 w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-base text-zinc-100 sm:w-72"
      >
        <option value="">Pick your state</option>
        {states.map((s) => (
          <option key={s.code} value={s.code}>
            {s.name}
          </option>
        ))}
      </select>

      {picked && note && (
        <div role="status" className={`mt-4 rounded-md border p-4 ${TONE[note.tone]}`}>
          <p className="text-base font-semibold">{note.headline}</p>
          <p className="mt-1 text-sm">{note.body}</p>
          <p className="mt-3 text-sm">
            <Link href={`/states/${picked.code}`} className="underline hover:text-white">
              {picked.name}: full kratom rules and bills →
            </Link>
          </p>
        </div>
      )}
    </section>
  );
}
