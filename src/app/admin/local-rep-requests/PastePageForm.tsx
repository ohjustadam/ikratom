"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { closeRequestAsCurrent, previewFromPage, type SuggestionWithTier } from "@/modules/admin/local-rep-inline-actions";

type Req = { state: string; locality: string; level: "municipal" | "county" };

/**
 * "Paste the officials page" — works for any town, not only Legistar ones.
 * The site reads that one page and fills the same pick-and-accept list.
 */
export function PastePageForm({ request, onFound }: { request: Req; onFound: (officials: SuggestionWithTier[], sources: string[]) => void }) {
  const [url, setUrl] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function read() {
    setErr(null);
    start(async () => {
      try {
        const r = await previewFromPage({ ...request, url });
        if (!r.ok) setErr(r.error);
        else onFound(r.officials, r.sources);
      } catch {
        setErr("Connection error. Try again.");
      }
    });
  }

  return (
    <div className="mt-3 rounded-md border border-zinc-800 p-3">
      <p className="text-xs text-zinc-400">Have the page that lists the {request.level === "county" ? "commissioners" : "council members"}? Paste its link:</p>
      <div className="mt-1.5 flex gap-2">
        <input
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && url) read(); }}
          placeholder="https://…"
          className="min-w-0 flex-1 rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-xs"
        />
        <button type="button" onClick={read} disabled={pending || !url} className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-zinc-950 disabled:opacity-50">
          {pending ? "Reading…" : "Read page"}
        </button>
      </div>
      {err && <p className="mt-1.5 text-xs text-amber-300">{err}</p>}
    </div>
  );
}

/** For a roster check whose officials are already right: close it with nothing added. */
export function CloseCurrentButton({ request }: { request: Req }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function close() {
    if (!confirm(`Close the roster check for ${request.locality}? Use this when the officials we list are already right.`)) return;
    start(async () => {
      try {
        const r = await closeRequestAsCurrent(request);
        if (!r.ok) setErr(r.error);
        else router.refresh();
      } catch {
        setErr("Connection error. Try again.");
      }
    });
  }
  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" onClick={close} disabled={pending} className="rounded-md border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:border-emerald-500 disabled:opacity-50">
        {pending ? "Closing…" : "✓ Roster is current"}
      </button>
      {err && <span className="text-xs text-red-400">{err}</span>}
    </span>
  );
}
