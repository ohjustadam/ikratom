"use client";

import { useState, useTransition } from "react";
import { resolveAddressReport } from "@/modules/officials/address-report-actions";

export type AddressReportItem = {
  id: string;
  legislatorId: string;
  official: string;
  currentEmail: string | null;
  reportedEmail: string;
  notes: string[];
  reporters: number;
  firstAt: string;
};

export function AddressReportRow({ item }: { item: AddressReportItem }) {
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const act = (decision: "applied" | "dismissed") =>
    start(async () => {
      setError(null);
      const r = await resolveAddressReport(item.id, decision);
      if ("error" in r) setError(r.error);
      else setDone(decision === "applied" ? `Applied: letters now go to ${item.reportedEmail}.` : "Dismissed.");
    });

  return (
    <li className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-4 text-sm">
      <a href={`/legislators/${item.legislatorId}`} className="font-semibold text-zinc-100 hover:text-emerald-300">{item.official}</a>
      <p className="mt-1 text-xs text-zinc-400">
        On file: <span className="font-mono text-zinc-300">{item.currentEmail ?? "none"}</span>
        {" → "}reported: <span className="font-mono text-emerald-300">{item.reportedEmail}</span>
      </p>
      <p className="mt-1 text-xs text-zinc-500">
        {item.reporters} member{item.reporters === 1 ? "" : "s"} · first {new Date(item.firstAt).toLocaleDateString()}
      </p>
      {item.notes.map((n, i) => (
        <blockquote key={i} className="mt-2 whitespace-pre-wrap border-l-2 border-zinc-700 pl-2 text-xs text-zinc-300">{n}</blockquote>
      ))}
      {done ? (
        <p role="status" className="mt-3 text-xs text-emerald-400">{done}</p>
      ) : (
        <div className="mt-3 flex items-center gap-2">
          <button type="button" disabled={pending} onClick={() => act("applied")}
            className="rounded bg-emerald-700 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-600 disabled:opacity-50">
            Apply
          </button>
          <button type="button" disabled={pending} onClick={() => act("dismissed")}
            className="rounded border border-zinc-700 px-3 py-1 text-xs hover:border-zinc-500 disabled:opacity-50">
            Dismiss
          </button>
          {error && <span className="text-xs text-red-300">{error}</span>}
        </div>
      )}
    </li>
  );
}
