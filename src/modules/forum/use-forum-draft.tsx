"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { isDraftEmpty, readDraft, type ForumDraft } from "@/lib/forum-images";

type Fields = Pick<ForumDraft, "title" | "body" | "photoIds">;
const EMPTY: Fields = { title: "", body: "", photoIds: [] };

/**
 * A saved draft per forum (new thread) or per thread (reply), PJ round 5
 * idea 4. Kept on this device in localStorage and saved a moment after each
 * change, so a long tutorial survives closing the tab or a dropped signal.
 * Restored after mount (the server HTML has an empty composer). clear() runs
 * once the post goes up.
 */
export function useForumDraft(key: string) {
  const [fields, setFields] = useState<Fields>(EMPTY);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    try {
      const d = readDraft(window.localStorage.getItem(key));
      if (d) {
        setFields({ title: d.title, body: d.body, photoIds: d.photoIds });
        setSavedAt(d.savedAt || null);
      }
    } catch { /* storage blocked: drafts just don't persist */ }
    setReady(true);
  }, [key]);

  useEffect(() => {
    if (!ready) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      try {
        if (isDraftEmpty(fields)) {
          window.localStorage.removeItem(key);
          setSavedAt(null);
        } else {
          const at = new Date().toISOString();
          window.localStorage.setItem(key, JSON.stringify({ ...fields, savedAt: at }));
          setSavedAt(at);
        }
      } catch { /* quota: keep typing, nothing lost on screen */ }
    }, 600);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [key, fields, ready]);

  const update = useCallback((patch: Partial<Fields>) => setFields((f) => ({ ...f, ...patch })), []);
  const clear = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    try { window.localStorage.removeItem(key); } catch { /* ignore */ }
    setFields(EMPTY);
    setSavedAt(null);
  }, [key]);

  return { ...fields, savedAt, update, clear };
}

/** "Draft saved 2:41 PM", or nothing when there is no draft. */
export function DraftNote({ savedAt, onDiscard }: { savedAt: string | null; onDiscard: () => void }) {
  if (!savedAt) return null;
  const t = new Date(savedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return (
    <span className="text-xs text-zinc-500">
      Draft saved {t} ·{" "}
      <button type="button" onClick={onDiscard} className="underline hover:text-red-300">discard</button>
    </span>
  );
}
