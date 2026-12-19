"use client";

import { useEffect } from "react";
import { runTour } from "@/modules/tutorials/run-tour";
import type { TourStep } from "@/modules/tutorials/tour-steps";

const SEEN = "ikratom:calls-tour-seen";

const STEPS: TourStep[] = [
  { id: "calls", title: "Make your first call", body: "Pick someone below, and your phone dials for you. A short, polite call is enough." },
  { id: "stats", title: "Your calls so far", body: "How many you've made, how many got through, and how many different people you've reached. Badges come from these.", targets: ['[data-tour="call-stats"]'], side: "bottom" },
  { id: "reps", title: "Start with your own officials", body: "Tap a name to see the number and a short script.", targets: ['[data-tour="call-reps"]'], side: "top" },
  { id: "track", title: "Keep a transcript if you want one", body: "Tick <b>Track this call</b> and your own browser writes down what it hears. Some states need everyone's OK first, and we tell you when yours does. Earbuds with a mic keep it private." },
  { id: "outcome", title: "Say how it went", body: "Reached, voicemail, busy or no answer. A voicemail with your name and town still counts. To see this again, press <b>Replay tour</b> on this page." },
];

/** First visit to /calls on this device, and again from /calls?tour=1. */
export function CallsTour() {
  useEffect(() => {
    const replay = new URLSearchParams(window.location.search).get("tour") === "1";
    try { if (!replay && localStorage.getItem(SEEN)) return; } catch { return; }
    let stop: (() => void) | null = null;
    let gone = false;
    runTour(STEPS, {
      doneLabel: "Start calling",
      onEnd: () => {
        try { localStorage.setItem(SEEN, new Date().toISOString()); } catch { /* storage blocked */ }
        if (replay) window.history.replaceState(null, "", "/calls");
      },
    })
      .then((s) => { if (gone) s(); else stop = s; })
      .catch((e) => console.error("[calls-tour]", e));
    return () => { gone = true; stop?.(); };
  }, []);

  return null;
}
