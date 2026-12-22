/**
 * Where kratom has come up lately, read from our own tables: the fuel for
 * lib/hot-places.mjs. Newest day per place, `why` in plain words for the logs.
 */
import { RING_DAYS } from "./hot-places.mjs";

const DAY = 86_400_000, PLACE_RX = /^[A-Z][A-Za-z.' -]{2,60}, [A-Z]{2}$/;
// Votes and watches are stored as a bare "Edmonds" with the state beside it; an
// alert's `locality` IS the state, and the town is in specific_locality.
const full = (name, state) => (!name || /, [A-Z]{2}$/.test(name) ? name : `${name}, ${state}`);

/** @returns {Promise<{ place: string, at: string, why: string }[]>} newest first */
export async function sparks(sb, { days = RING_DAYS, now = Date.now() } = {}) {
  const since = new Date(now - days * DAY).toISOString(), today = new Date(now).toISOString();
  const all = async (make) => { const out = []; for (let i = 0; ; i += 1000) { const { data, error } = await make().range(i, i + 999); if (error) throw new Error(error.message); out.push(...data); if (data.length < 1000) return out; } };
  const [watches, ahead, votes, alerts, sightings] = await Promise.all([
    all(() => sb.from("local_vote_watches").select("place, state, last_seen_at").eq("status", "pending").order("id")),
    all(() => sb.from("municipal_meetings").select("locality, state, created_at").eq("moderation_status", "approved").gte("meeting_at", today).order("id")),
    all(() => sb.from("local_vote_outcomes").select("locality, state, vote_date").gte("vote_date", since.slice(0, 10)).order("id")),
    all(() => sb.from("policy_alerts").select("specific_locality, locality, created_at").eq("moderation_status", "approved").not("specific_locality", "is", null).gte("created_at", since).order("id")),
    all(() => sb.from("agenda_sources").select("locality, last_kratom_on").gte("last_kratom_on", since.slice(0, 10)).order("id")),
  ]);
  const rows = [
    ...watches.map((r) => ({ place: full(r.place, r.state), at: today, why: "a vote is pending" })),
    ...ahead.map((r) => ({ place: full(r.locality, r.state), at: today, why: "a meeting is ahead" })),
    ...sightings.map((r) => ({ place: r.locality, at: r.last_kratom_on, why: "kratom in its own documents" })),
    ...votes.map((r) => ({ place: full(r.locality, r.state), at: r.vote_date, why: "it voted" })),
    ...alerts.map((r) => ({ place: full(r.specific_locality, r.locality), at: r.created_at, why: "a local story" })),
  ].filter((r) => PLACE_RX.test(r.place ?? ""));
  const newest = new Map();
  for (const r of rows) if (!newest.has(r.place) || new Date(r.at) > new Date(newest.get(r.place).at)) newest.set(r.place, r);
  return [...newest.values()].sort((a, b) => new Date(b.at) - new Date(a.at));
}
