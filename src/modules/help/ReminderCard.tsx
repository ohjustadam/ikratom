"use client";

import { useState, useTransition } from "react";
import Link from "@/components/Link";
import { createCustomReminder } from "@/modules/notifications/custom-reminders";
import { PhoneAlerts } from "./HelpDoers";
import { toLocalInput, type ReminderDraft } from "./when";

const box = "mt-1 w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none";

/** A reminder filled in from what the member typed. Nothing is saved until they press the button. */
export function ReminderCard({ draft, phoneAlerts, vapidPublicKey, onSaved }: { draft: ReminderDraft; phoneAlerts: boolean; vapidPublicKey: string | null; onSaved: () => void }) {
  const [title, setTitle] = useState(draft.title);
  const [at, setAt] = useState(() => toLocalInput(draft.at));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const when = new Date(at);
  const readable = Number.isNaN(when.getTime()) ? "" : when.toLocaleString(undefined, { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });

  const save = () => start(async () => {
    setError(null);
    if (!readable) { setError("Pick a day and a time."); return; }
    const r = await createCustomReminder({ target_kind: "custom", target_id: null, remind_at: when.toISOString(), title }).catch(() => ({ error: "That didn't save. Try again." }));
    if ("error" in r) { setError(r.error); return; }
    setSaved(true);
    onSaved();
  });

  if (saved) {
    return (
      <div className="space-y-3"><div role="status" className="rounded-lg border border-emerald-700/50 bg-emerald-950/30 p-3 text-sm text-zinc-200">
        <p className="font-semibold text-emerald-300">✓ Reminder set for {readable}</p>
        <p className="mt-1">
          {phoneAlerts ? "It comes to your phone and your alerts, within about two hours of that time." : "It shows up in your alerts, within about two hours of that time. Turn on phone alerts to get it on your phone too."}
        </p>
        <Link href="/reminders" className="mt-2 inline-block text-emerald-400 underline underline-offset-4 hover:text-emerald-300">See all my reminders</Link>
      </div>
      {!phoneAlerts && vapidPublicKey && <PhoneAlerts vapidPublicKey={vapidPublicKey} />}</div>
    );
  }
  return (
    <div className="rounded-lg border border-zinc-700 bg-zinc-900/50 p-3">
      <p className="text-sm text-zinc-300">{draft.guessed ? "You didn't say when, so I picked tomorrow morning. Change anything you like." : "Does this look right? Change anything you like."}</p>
      <label className="mt-3 block text-sm text-zinc-400">What for
        <input type="text" value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} className={box} />
      </label>
      <label className="mt-3 block text-sm text-zinc-400">When
        <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} className={box} />
      </label>
      <p className="mt-2 text-xs text-zinc-400">{readable && `${readable}. `}It goes off once.</p>
      {error && <p role="alert" className="mt-2 text-sm text-red-400">{error}</p>}
      <button type="button" onClick={save} disabled={pending || !title.trim()} className="mt-3 min-h-11 rounded-md bg-emerald-500 px-4 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50">
        {pending ? "Saving…" : "Set this reminder"}
      </button>
    </div>
  );
}
