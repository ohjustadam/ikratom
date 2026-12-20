import { REFRESHER_KEYS } from "@/lib/setup-refresher";
import { SITE_TOUR_DEVICE_KEY } from "./tour-steps";

/** Tips that remember "seen" on this device only, not in the account. */
export const DEVICE_TUTORIAL_KEYS = [SITE_TOUR_DEVICE_KEY, "ik:site-tour:later", "ikratom:calls-tour-seen", REFRESHER_KEYS.never, REFRESHER_KEYS.lastShown, "ik:help:skipped"];
export const DEVICE_TUTORIAL_PREFIXES = ["ikratom:walkthrough-hint:"];

/** Forget them all, so each shows again. */
export function clearDeviceTutorials(store: Storage = localStorage): void {
  try {
    const keys = Array.from({ length: store.length }, (_, i) => store.key(i)).filter((k): k is string => !!k);
    for (const k of keys) {
      if (DEVICE_TUTORIAL_KEYS.includes(k) || DEVICE_TUTORIAL_PREFIXES.some((p) => k.startsWith(p))) store.removeItem(k);
    }
  } catch { /* storage blocked: there was nothing saved to forget */ }
}
