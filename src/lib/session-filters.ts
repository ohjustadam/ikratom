"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Filters that survive "open a campaign, press Back" but start fresh on a new
 * visit (PJ, round 5 bug 1: "Not sent yet" kept resetting). sessionStorage is
 * per tab and cleared when the tab closes, which is exactly that lifetime.
 *
 * The page is server-rendered, so the first render uses the defaults and the
 * saved values are applied after mount; reading storage during render would
 * make the server and client HTML disagree.
 */
export function readSavedFilters<T extends Record<string, string>>(
  raw: string | null,
  defaults: T,
  allowed: { [K in keyof T]?: readonly string[] },
): T {
  if (!raw) return defaults;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return defaults;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return defaults;
  const out = { ...defaults };
  for (const key of Object.keys(defaults) as (keyof T)[]) {
    const v = (parsed as Record<string, unknown>)[key as string];
    if (typeof v !== "string" || v.length > 200) continue;
    const ok = allowed[key];
    if (ok && !ok.includes(v)) continue;
    out[key] = v as T[keyof T];
  }
  return out;
}

export function useSessionFilters<T extends Record<string, string>>(
  storageKey: string,
  defaults: T,
  allowed: { [K in keyof T]?: readonly string[] },
): [T, <K extends keyof T>(key: K, value: T[K]) => void] {
  const [values, setValues] = useState<T>(defaults);
  // Writes wait until the saved values are back, so the defaults of the first
  // render never overwrite what the member picked before pressing Back.
  const [ready, setReady] = useState(false);
  // Captured once: callers pass literals, and a new object each render must
  // not re-run the restore.
  const init = useRef({ defaults, allowed });

  useEffect(() => {
    // Restoring after mount is the point: the server HTML uses the defaults.
    try {
      const raw = window.sessionStorage.getItem(storageKey);
      setValues(readSavedFilters(raw, init.current.defaults, init.current.allowed));
    } catch {
      /* storage blocked (private mode): keep the defaults */
    }
    setReady(true);
  }, [storageKey]);

  useEffect(() => {
    if (!ready) return;
    try {
      window.sessionStorage.setItem(storageKey, JSON.stringify(values));
    } catch {
      /* quota or blocked storage: the filters still work for this view */
    }
  }, [storageKey, values, ready]);

  const set = useCallback(<K extends keyof T>(key: K, value: T[K]) => {
    setValues((prev) => (prev[key] === value ? prev : { ...prev, [key]: value }));
  }, []);

  return [values, set];
}
