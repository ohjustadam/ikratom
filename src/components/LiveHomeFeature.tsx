import { getLiveBarEvents } from "@/lib/live-events-data";
import { LiveHomeFeatureClient } from "./LiveHomeFeatureClient";

/**
 * Top-of-page card for the hearing we are streaming (owner 2026-12-15: "at the
 * top of the home page for all to see, even if they are not members"). Same
 * cookieless cached read as the site-wide bar, so it adds no query per visit.
 */
export async function LiveHomeFeature() {
  const events = await getLiveBarEvents();
  if (events.length === 0) return null;
  // The request time is the point: first paint matches the hearing's status now.
  // eslint-disable-next-line react-hooks/purity
  return <LiveHomeFeatureClient events={events} serverNow={Date.now()} />;
}
