"use client";

import { createContext, useContext, useEffect, useState } from "react";
import type { ChromeMe } from "@/app/api/me/route";
import { mergeAccountClosedNotices } from "@/components/notices/closed-store";
import { hasSupabaseAuthCookie, localeFromCookie } from "@/lib/chrome-cookies";

/**
 * ChromeProvider — the client-side replacement for the root layout's
 * per-user server reads.
 *
 * The root layout used to `await getCachedAuthProfile()` + `readLocale()`.
 * Because that is the ROOT layout, those cookie reads opted every route in the
 * app out of static generation (see `private/STATIC_CHROME_PLAN.md`). Now the
 * layout renders statically and this provider fetches `/api/me` once per real
 * browser session. Crawlers don't run JS, so they never trigger it.
 *
 * Some bots DO run page JS (an old-Chrome fleet, 2026-11), and so does every
 * first-time reader. A browser with no Supabase auth cookie skips the fetch
 * and gets the anonymous shape locally: the server could not have said
 * anything else (`src/lib/chrome-cookies.ts`).
 *
 * `loading` is exposed so chrome can render a fixed-size skeleton instead of
 * collapsing — otherwise the header would visibly reflow on every page load.
 */

export type ChromeState = { me: ChromeMe | null; loading: boolean };

const ANON: ChromeMe = {
  userId: null,
  username: null,
  avatarUrl: null,
  fullName: null,
  state: null,
  // Anonymous visitors are never prompted for a state.
  stateAnswered: true,
  emailConnected: false,
  locale: "en",
  isAdmin: false,
  isLeader: false,
  leaderTourPending: false,
  leaderAcknowledged: true,
  unreadNotifications: 0,
  unreadDms: 0,
  unreadLounge: 0,
  inviteCode: null,
  tourDue: false,
  closedNotices: [],
  ui: { theme: null, accent: null, accentHex: null, mode: null },
};

const ChromeContext = createContext<ChromeState>({ me: null, loading: true });

export function useChrome(): ChromeState {
  return useContext(ChromeContext);
}

/**
 * Convenience for the common case: treat "still loading" as anonymous for
 * boolean checks, so callers don't each re-implement the null dance.
 */
export function useChromeMe(): ChromeMe {
  const { me } = useChrome();
  return me ?? ANON;
}

/**
 * Apply the signed-in user's saved UI prefs to <html>.
 *
 * The layout used to server-render these as `data-*` attributes. The inline
 * theme <script> in layout.tsx ALREADY has a complete localStorage fallback
 * (it was written for anonymous visitors), so it has painted a sensible theme
 * long before this runs. This only corrects it when the user's DB preference
 * differs from what's in this device's localStorage — e.g. they changed the
 * accent on another device.
 */
function applyUiPrefs(ui: ChromeMe["ui"]) {
  const d = document.documentElement;
  try {
    if (ui.theme === "light" || ui.theme === "dark") {
      d.dataset.theme = ui.theme;
      localStorage.setItem("ikratom-theme", ui.theme);
    }
    if (ui.accentHex) {
      d.dataset.accent = "custom";
      d.dataset.accentHex = ui.accentHex;
      localStorage.setItem("ikratom-accent-hex", ui.accentHex);
      localStorage.setItem("ikratom-accent", "custom");
    } else if (ui.accent) {
      d.dataset.accent = ui.accent;
      localStorage.setItem("ikratom-accent", ui.accent);
      localStorage.removeItem("ikratom-accent-hex");
    }
    if (ui.mode) {
      d.dataset.mode = ui.mode;
      localStorage.setItem("ikratom-mode", ui.mode);
    }
  } catch {
    /* private-mode localStorage — theme just stays as painted */
  }
}

export function ChromeProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<ChromeState>({ me: null, loading: true });

  useEffect(() => {
    let alive = true;
    // No Supabase auth cookie = the server would answer "signed out", so skip
    // the paid function call and build that answer here (see chrome-cookies).
    let cookie: string | null = null;
    try { cookie = document.cookie; } catch { /* sandboxed: fall through to the fetch */ }
    if (cookie !== null && !hasSupabaseAuthCookie(cookie)) {
      setState({ me: { ...ANON, locale: localeFromCookie(cookie) }, loading: false });
      return;
    }
    (async () => {
      try {
        const res = await fetch("/api/me", {
          cache: "no-store",
          credentials: "same-origin",
        });
        if (!alive) return;
        if (!res.ok) {
          setState({ me: ANON, loading: false });
          return;
        }
        const me = (await res.json()) as ChromeMe;
        if (!alive) return;
        setState({ me, loading: false });
        if (me.userId) {
          applyUiPrefs(me.ui);
          mergeAccountClosedNotices(me.closedNotices);
        }
      } catch {
        // Offline / aborted — render as signed-out rather than hanging the
        // chrome in a permanent skeleton.
        if (alive) setState({ me: ANON, loading: false });
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  return <ChromeContext.Provider value={state}>{children}</ChromeContext.Provider>;
}
