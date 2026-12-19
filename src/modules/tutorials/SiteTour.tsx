"use client";

import { useEffect } from "react";
import { useChrome } from "@/components/chrome/ChromeProvider";
import { markTourSurfaceSeen } from "@/modules/tour/actions";
import { leaderTourRunning } from "@/modules/dashboard/LeaderTourController";
import { runTour } from "./run-tour";
import { SITE_TOUR, SITE_TOUR_DEVICE_KEY, siteTourSteps } from "./tour-steps";

/**
 * The guided tour on /dashboard. Starts by itself once per member for each
 * version of the tour (tour-steps.ts), and again from any "Take the tour"
 * link (/dashboard?replay=tour).
 */
export function SiteTour({ due, replay, isShopOwner, isMedical }: { due: boolean; replay: boolean; isShopOwner: boolean; isMedical: boolean }) {
  const { me, loading } = useChrome();
  const ready = !loading && !!me?.userId;
  const { isLeader = false, isAdmin = false, emailConnected = false, leaderTourPending = false, leaderAcknowledged = true } = me ?? {};

  useEffect(() => {
    if (!ready || !(replay || due)) return;
    if (!replay) {
      // A new leader's own walkthrough runs on this page first. This waits.
      if (leaderTourRunning() || (leaderTourPending && !leaderAcknowledged)) return;
      try { if (localStorage.getItem(SITE_TOUR_DEVICE_KEY) === SITE_TOUR) return; } catch { /* storage blocked */ }
    }
    let stop: (() => void) | null = null;
    let gone = false;
    runTour(siteTourSteps({ isShopOwner, isMedical, isLeader, isAdmin, emailConnected }), {
      onEnd: () => {
        try { localStorage.setItem(SITE_TOUR_DEVICE_KEY, SITE_TOUR); } catch { /* storage blocked */ }
        void markTourSurfaceSeen(SITE_TOUR).catch(() => {});
        // Without this, refreshing the page would start the tour again.
        if (replay) window.history.replaceState(null, "", "/dashboard");
      },
    })
      .then((s) => { if (gone) s(); else stop = s; })
      .catch((e) => console.error("[site-tour]", e));
    return () => { gone = true; stop?.(); };
  }, [ready, replay, due, isShopOwner, isMedical, isLeader, isAdmin, emailConnected, leaderTourPending, leaderAcknowledged]);

  return null;
}
