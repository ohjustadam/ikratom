"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  createEmailPreset,
  updateEmailPreset,
  deleteEmailPreset,
  type EmailPreset,
} from "@/modules/email-presets/actions";
import { wordingText } from "@/modules/email-presets/wording";

const INPUT =
  "mt-1 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm font-normal focus:border-emerald-500 focus:outline-none";
const SMALL = "rounded-md border border-zinc-700 px-2 py-0.5 text-[11px] hover:border-emerald-500 disabled:opacity-50";

export function EmailPresetsPanel({ initial }: { initial: EmailPreset[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // "new", the id being edited, or null when the form is closed.
  const [form, setForm] = useState<string | null>(initial.length === 0 ? "new" : null);
  const editing = initial.find((p) => p.id === form) ?? null;

  function open(next: string | null) {
    setError(null);
    setForm(next);
  }

  function onSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const fd = new FormData(e.currentTarget);
    const input = {
      name: String(fd.get("name") ?? ""),
      body: String(fd.get("body") ?? ""),
      signature: String(fd.get("signature") ?? ""),
    };
    startTransition(async () => {
      const r = editing ? await updateEmailPreset({ id: editing.id, ...input }) : await createEmailPreset(input);
      if ("error" in r) setError(r.error ?? "That didn't save. Try again.");
      else {
        setForm(null);
        router.refresh();
      }
    });
  }

  function onDelete(p: EmailPreset) {
    if (!confirm(`Delete "${p.name}"? Letters you already sent don't change.`)) return;
    startTransition(async () => {
      const r = await deleteEmailPreset(p.id);
      if ("error" in r) setError(r.error ?? "That didn't delete. Try again.");
      router.refresh();
    });
  }

  return (
    <>
      {initial.length > 0 && (
        <ul className="mb-6 space-y-2">
          {initial.map((p) => (
            <li key={p.id} className="rounded-md border border-zinc-800 bg-zinc-950/40 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-zinc-100">{p.name}</span>
                <span className="ml-auto flex gap-1.5">
                  <CopyPresetButton text={wordingText(p)} />
                  <button type="button" onClick={() => open(p.id)} disabled={pending} className={SMALL}>
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(p)}
                    disabled={pending}
                    className="rounded-md border border-red-900/50 px-2 py-0.5 text-[11px] text-red-300 hover:border-red-700 disabled:opacity-50"
                  >
                    Delete
                  </button>
                </span>
              </div>
              <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap rounded bg-zinc-950 p-2 font-sans text-xs text-zinc-300">
                {wordingText(p)}
              </pre>
            </li>
          ))}
        </ul>
      )}

      {form ? (
        <form key={form} onSubmit={onSave} className="space-y-3 rounded-md border border-zinc-800 bg-zinc-950/40 p-4">
          <h2 className="text-sm font-semibold text-zinc-100">{editing ? `Edit “${editing.name}”` : "Save new wording"}</h2>
          <label className="block text-xs font-medium text-zinc-300">
            Name (only you see it)
            <input name="name" type="text" required maxLength={60} defaultValue={editing?.name} placeholder="My story" className={INPUT} />
          </label>
          <label className="block text-xs font-medium text-zinc-300">
            Your words
            <textarea
              name="body"
              rows={8}
              required
              maxLength={4000}
              defaultValue={editing?.body}
              placeholder="I'm a nurse and a mother of two in {{city}}. Here is why this matters to me..."
              className={INPUT}
            />
          </label>
          <label className="block text-xs font-medium text-zinc-300">
            Sign-off (optional, added under your words)
            <input name="signature" type="text" maxLength={500} defaultValue={editing?.signature ?? ""} placeholder="{{full_name}}, {{city}}" className={INPUT} />
          </label>

          {error && (
            <p role="alert" className="rounded-md border border-red-900/40 bg-red-950/40 px-3 py-2 text-xs text-red-300">{error}</p>
          )}

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={pending}
              className="rounded-md bg-emerald-500 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              {pending ? "Saving…" : "Save"}
            </button>
            <button type="button" onClick={() => open(null)} className="rounded-md border border-zinc-700 px-4 py-2 text-sm hover:border-zinc-500">
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <>
          {error && <p role="alert" className="mb-2 text-xs text-red-300">{error}</p>}
          <button
            type="button"
            onClick={() => open("new")}
            disabled={initial.length >= 5}
            className="rounded-md border border-zinc-700 px-4 py-2 text-sm hover:border-emerald-500 disabled:opacity-50"
          >
            {initial.length >= 5 ? "You have 5 saved, the most you can keep" : "+ Save new wording"}
          </button>
        </>
      )}
    </>
  );
}

/** Copies the wording, for pasting somewhere other than a letter here. */
function CopyPresetButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          /* the text is on screen to copy by hand */
        }
      }}
      className={SMALL}
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}
