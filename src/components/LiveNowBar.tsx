import { getLiveBarEvents } from "@/lib/live-events-data";
import { LiveNowBarClient } from "./LiveNowBarClient";

/**
 * Root-layout slot for the live-hearing bar. Cookieless cached read (15 min),
 * so it keeps every page static; the client half decides what shows by its
 * own clock.
 */
export async function LiveNowBar() {
  const events = await getLiveBarEvents();
  if (events.length === 0) return null;
  return <LiveNowBarClient events={events} />;
}
