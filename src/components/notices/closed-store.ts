"use client";

import { useMemo, useSyncExternalStore } from "react";
import { hasSupabaseAuthCookie } from "@/lib/chrome-cookies";
import { addClosedNotices, CLOSED_NOTICES_STORAGE, parseClosedNotices } from "@/lib/closed-notices";
import { saveClosedNotice } from "@/modules/notices/actions";

/**
 * Which site-wide notices this browser has closed. Kept on the device for
 * everyone; a signed-in member's closes are also saved to their account
 * (hidden_items, 0369) and come back through /api/me on their other devices.
 */

const listeners = new Set<() => void>();
/** Used only when the browser refuses storage: closed until the page reloads. */
let unsaved: string | null = null;

function readRaw(): string {
  if (unsaved !== null) return unsaved;
  try {
    return localStorage.getItem(CLOSED_NOTICES_STORAGE) ?? "";
  } catch {
    return "";
  }
}

function remember(keys: string[]) {
  const before = readRaw();
  const raw = JSON.stringify(addClosedNotices(parseClosedNotices(before), keys));
  if (raw === before) return;
  try {
    localStorage.setItem(CLOSED_NOTICES_STORAGE, raw);
    unsaved = null;
  } catch {
    unsaved = raw;
  }
  listeners.forEach((notify) => notify());
}

function subscribe(notify: () => void) {
  // "storage" fires in the visitor's other tabs, so the bar closes there too.
  const onStorage = (e: StorageEvent) => {
    if (e.key === CLOSED_NOTICES_STORAGE || e.key === null) notify();
  };
  listeners.add(notify);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(notify);
    window.removeEventListener("storage", onStorage);
  };
}

export function closedNoticeKeys(): string[] {
  return parseClosedNotices(readRaw());
}

/** Empty on the server and during hydration, so the cached page always matches. */
export function useClosedNotices(): ReadonlySet<string> {
  const raw = useSyncExternalStore(subscribe, readRaw, () => "");
  return useMemo(() => new Set(parseClosedNotices(raw)), [raw]);
}

/** Close one notice here, and on the member's account when there is a session. */
export function closeNotice(key: string) {
  remember([key]);
  if (!hasSupabaseAuthCookie(document.cookie)) return;
  // The bar is already closed on this device; a failed save only means their
  // other devices still show it.
  saveClosedNotice(key).catch(() => {});
}

/** Closes made on the member's other devices, from /api/me. */
export function mergeAccountClosedNotices(keys: string[] | undefined) {
  if (keys?.length) remember(keys.filter((k) => !closedNoticeKeys().includes(k)));
}
