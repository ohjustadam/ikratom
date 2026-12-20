"use client";

import { useState } from "react";
import Link from "@/components/Link";
import { AskPerson, ColorPicker, PhoneAlerts } from "./HelpDoers";
import { ReminderCard } from "./ReminderCard";
import { topicById } from "./topics";
import type { ReminderDraft } from "./when";

export type HelpTurn = {
  key: number;
  question: string;
  /** Undefined while the AI is thinking. */
  answer?: string;
  ids: string[];
  reminder?: ReminderDraft;
};

/** One question and what came back: the words, the buttons, and anything that can be done right here. */
export function HelpAnswer({ turn, signedIn, vapidPublicKey, phoneAlerts, onGo, onReminderSaved }: {
  turn: HelpTurn; signedIn: boolean; vapidPublicKey: string | null; phoneAlerts: boolean; onGo: () => void; onReminderSaved: () => void;
}) {
  const [person, setPerson] = useState(false);
  const all = turn.ids.flatMap((id) => topicById(id) ?? []);
  const does = new Set(all.map((t) => t.does));
  // "Talk to a person" is the box below, so it needs no button of its own.
  // Two ways to go are plenty, and never two buttons to the same place.
  const topics = all.filter((t, i) => t.does !== "person" && all.findIndex((x) => x.href === t.href) === i).slice(0, 2);
  const askPerson = person || does.has("person");
  return (
    <li className="space-y-3">
      <p className="ml-auto w-fit max-w-[85%] break-words rounded-lg bg-zinc-800 px-3 py-2 text-sm text-zinc-100">{turn.question}</p>
      {turn.reminder ? (
        signedIn
          ? <ReminderCard draft={turn.reminder} phoneAlerts={phoneAlerts} vapidPublicKey={vapidPublicKey} onSaved={onReminderSaved} />
          : <p className="text-sm text-zinc-200">Reminders need a free account, so we know who to remind. <Link href="/signup" onClick={onGo} className="text-emerald-400 underline underline-offset-4">Create one</Link></p>
      ) : turn.answer === undefined ? (
        <p role="status" className="text-sm text-zinc-400 motion-safe:animate-pulse">Looking that up…</p>
      ) : (
        <>
          <p className="text-[15px] leading-relaxed text-zinc-100">{turn.answer}</p>
          {does.has("colors") && <ColorPicker />}
          {does.has("phone-alerts") && signedIn && vapidPublicKey && !phoneAlerts && <PhoneAlerts vapidPublicKey={vapidPublicKey} />}
          {topics.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {topics.map((t, i) => (
                <Link key={t.id} href={t.href} onClick={onGo} className={i === 0
                  ? "inline-flex min-h-11 items-center rounded-md bg-emerald-500 px-4 text-sm font-semibold text-zinc-950 hover:bg-emerald-400"
                  : "inline-flex min-h-11 items-center rounded-md border border-zinc-700 px-3 text-sm text-zinc-200 hover:border-emerald-500 hover:text-emerald-300"}>{t.label}</Link>
              ))}
              {topics[0].guide && (
                <Link href={`/tutorials/${topics[0].guide}`} onClick={onGo} className="inline-flex min-h-11 items-center rounded-md border border-zinc-700 px-3 text-sm text-zinc-200 hover:border-emerald-500 hover:text-emerald-300">📖 Show me with pictures</Link>
              )}
            </div>
          )}
          {askPerson
            ? <AskPerson question={turn.question} signedIn={signedIn} />
            : <button type="button" onClick={() => setPerson(true)} className="py-1 text-sm text-zinc-400 underline underline-offset-4 hover:text-zinc-200">Didn&apos;t help? Ask a person</button>}
        </>
      )}
    </li>
  );
}
