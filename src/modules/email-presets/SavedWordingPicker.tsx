"use client";

import { useState, useTransition } from "react";
import { listMySavedWording } from "./actions";
import { addToLetter, leftoverFields, type SavedWording } from "./wording";

const BTN = "rounded-md border border-zinc-700 px-2 py-1 text-xs text-zinc-200 hover:border-emerald-500 disabled:opacity-50";

/**
 * "Use my saved wording", above the letter in every editor. Puts a member's own
 * saved words into the letter they are looking at; it never sends anything, and
 * Undo puts the letter back as it was.
 */
export function SavedWordingPicker({ letter, onChange, letterState, outOfArea, fill, max }: {
  letter: string;
  onChange: (next: string) => void;
  /** The state these officials serve, so safe mode can leave the member's home out. */
  letterState?: string | null;
  outOfArea?: boolean;
  /** Fills in the official's name, where the editor holds a finished letter. */
  fill?: (text: string) => string;
  max?: number;
}) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<SavedWording[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ before: string; after: string } | null>(null);
  const [pending, startTransition] = useTransition();

  function toggle() {
    setNote(null);
    if (open) return setOpen(false);
    setOpen(true);
    startTransition(async () => {
      try {
        setItems(await listMySavedWording({ letterState: letterState ?? null, outOfArea: !!outOfArea }));
      } catch {
        setOpen(false);
        setNote("Your saved wording didn't load. Your letter is unchanged. Try again in a minute.");
      }
    });
  }

  function use(w: SavedWording, how: "add" | "replace") {
    const text = fill ? fill(w.text) : w.text;
    const next = how === "replace" ? text : addToLetter(letter, text);
    if (max && next.length > max) {
      setNote(`That makes the letter too long (${next.length} of ${max} characters). Shorten it first.`);
      return;
    }
    onChange(next);
    setUndo({ before: letter, after: next });
    setOpen(false);
    const left = fill ? leftoverFields(text) : [];
    setNote(
      (how === "replace" ? `The letter is now “${w.name}”.` : `Added “${w.name}”.`) +
      (left.length ? ` Replace ${left.join(", ")} with your own words before you send.` : " Read it through before you send."),
    );
  }

  return (
    <div className="mt-1">
      <button type="button" onClick={toggle} aria-expanded={open} className={BTN}>
        {open ? "Close my saved wording" : "Use my saved wording"}
      </button>
      {note && (
        <p role="status" className="mt-1 text-xs text-emerald-300">
          {note}{" "}
          {undo && undo.after === letter && (
            <button type="button" className="underline" onClick={() => { onChange(undo.before); setUndo(null); setNote("Your letter is back as it was."); }}>
              Undo
            </button>
          )}
        </p>
      )}
      {open && (
        <div className="mt-2 rounded-md border border-zinc-800 bg-zinc-950/60 p-2 text-xs text-zinc-300">
          {pending || !items ? (
            <p className="text-zinc-500">Loading…</p>
          ) : items.length === 0 ? (
            <p>Nothing saved yet. Save an opening, your story or a whole letter once, then add it here with one click.</p>
          ) : (
            <ul className="space-y-2">
              {items.map((w) => (
                <li key={w.id} className="rounded border border-zinc-800 p-2">
                  <p className="font-semibold text-zinc-100">{w.name}</p>
                  <p className="mt-0.5 line-clamp-2 text-zinc-400">{w.text}</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <button type="button" className={BTN} onClick={() => use(w, "add")}>Add to this letter</button>
                    <button type="button" className={BTN} onClick={() => use(w, "replace")}>Replace the whole letter</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <a href="/account/email-presets" target="_blank" rel="noreferrer" className="mt-2 inline-block text-emerald-400 hover:underline">
            {items?.length ? "Change my saved wording" : "Save some wording"} (opens a new tab)
          </a>
        </div>
      )}
    </div>
  );
}
