"use client";

import { useState, useTransition } from "react";
import { reportOfficialAddress } from "./address-report-actions";
import { ADDRESS_NOTE_MAX } from "./address-report";

/**
 * "Their auto-reply named another address?" on an official's page (PJ round
 * 5, bug 11). The report goes to an admin; nothing changes until they apply it.
 */
export function AddressReportButton({ legislatorId }: { legislatorId: string }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  if (msg?.ok) return <p role="status" className="text-xs text-emerald-400">{msg.text}</p>;
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)}
        className="text-xs text-zinc-500 underline-offset-2 hover:text-emerald-400 hover:underline">
        Did their auto-reply ask you to write to another address? Tell us
      </button>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await reportOfficialAddress({ legislatorId, email, note });
          setMsg("error" in r ? { ok: false, text: r.error } : { ok: true, text: "Thanks. An admin will check it before anything changes." });
        });
      }}
      className="flex max-w-md flex-col gap-2 rounded-md border border-zinc-700 bg-zinc-950 p-3 text-xs text-zinc-200"
    >
      <label htmlFor={`addr-${legislatorId}`} className="font-semibold">The address their auto-reply gave</label>
      <input id={`addr-${legislatorId}`} type="email" required value={email} onChange={(e) => setEmail(e.target.value)}
        placeholder="name@example.gov"
        className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1" />
      <label htmlFor={`addr-note-${legislatorId}`} className="text-zinc-400">What did it say? (optional)</label>
      <textarea id={`addr-note-${legislatorId}`} rows={3} maxLength={ADDRESS_NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)}
        placeholder="Paste the auto-reply's line about the address"
        className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1" />
      {msg && !msg.ok && <p className="text-red-300">{msg.text}</p>}
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending}
          className="rounded bg-emerald-600 px-3 py-1 font-semibold text-white hover:bg-emerald-500 disabled:opacity-60">
          {pending ? "Sending…" : "Send for review"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="text-zinc-500 hover:text-zinc-300">Cancel</button>
      </div>
    </form>
  );
}
