/**
 * Which local governments are worth reading this week.
 *
 * The US has about 25,000 cities, towns and counties and nobody can read them
 * all every day. Kratom votes spread, though: measured 2026-12-22 over 173 towns
 * that lit up since July, 42% had a neighbor within 25 miles light up in the
 * 120 days before, often in the last weeks (Lynden, then Everson 5 miles away
 * 12 days later). So we read the towns that have lit up, then their neighbors,
 * nearest and most recent first. Pure functions; the caller reads the database.
 */
export const STATE_BY_FIPS = Object.freeze({
  "01": "AL", "02": "AK", "04": "AZ", "05": "AR", "06": "CA", "08": "CO", "09": "CT", 10: "DE", 11: "DC", 12: "FL", 13: "GA", 15: "HI", 16: "ID", 17: "IL", 18: "IN", 19: "IA", 20: "KS", 21: "KY", 22: "LA", 23: "ME", 24: "MD", 25: "MA", 26: "MI", 27: "MN", 28: "MS", 29: "MO", 30: "MT", 31: "NE", 32: "NV", 33: "NH", 34: "NJ", 35: "NM", 36: "NY", 37: "NC", 38: "ND", 39: "OH", 40: "OK", 41: "OR", 42: "PA", 44: "RI", 45: "SC", 46: "SD", 47: "TN", 48: "TX", 49: "UT", 50: "VT", 51: "VA", 53: "WA", 54: "WV", 55: "WI", 56: "WY",
});
const DAY = 86_400_000;
export const RING_MILES = 25, RING_DAYS = 120;

const norm = (s) => String(s ?? "").toLowerCase().replace(/^(?:city|town|village|borough|township) of /, "").replace(/^(county|parish) of (.+)$/, "$2 $1").replace(/^saint /, "st ").replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim();

/** us-governments.json → lookup and list. */
export function atlas(json) {
  const list = [], by = new Map();
  for (const [state, places] of Object.entries(json)) for (const [name, [lat, lng]] of Object.entries(places)) {
    const g = { state, name, locality: `${name}, ${state}`, lat, lng };
    list.push(g); by.set(`${state}|${norm(name)}`, g);
  }
  return {
    list,
    /** "Everson, WA", "Town of Amherst, MA" → its row. A bare "Oneida" is not guessed to mean the county. */
    find(place) { const m = /^(.+?),\s*([A-Z]{2})$/.exec(String(place ?? "").trim()); return m ? by.get(`${m[2]}|${norm(m[1])}`) ?? null : null; },
  };
}

export function miles(a, b) {
  const r = Math.PI / 180, h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 7918 * Math.asin(Math.sqrt(h));
}

/**
 * Neighbors of the towns that lit up, best first. A town three miles from a vote
 * last week outranks one twenty miles from a vote in the fall.
 * @param {ReturnType<typeof atlas>} map
 * @param {{ place: string, at: string|number }[]} sparks  a kratom story, vote or docket item, and its day
 * @returns {{ locality: string, near: string, miles: number, days: number }[]}
 */
export function ring(map, sparks, { now = Date.now(), maxMiles = RING_MILES, maxDays = RING_DAYS } = {}) {
  const lit = new Map();
  for (const s of sparks) {
    const g = map.find(s.place), days = (now - new Date(s.at).getTime()) / DAY;
    if (g && days <= maxDays && !(lit.get(g)?.days <= days)) lit.set(g, { g, days: Math.max(0, days) });
  }
  const best = new Map(), rank = (m, d) => m / maxMiles + d / maxDays;
  for (const { g, days } of lit.values()) for (const o of map.list) {
    if (lit.has(o) || Math.abs(o.lat - g.lat) > maxMiles / 69) continue;
    const m = miles(g, o);
    if (m > maxMiles) continue;
    const had = best.get(o);
    if (!had || rank(m, days) < rank(had.miles, had.days)) best.set(o, { locality: o.locality, near: g.locality, miles: Math.round(m), days: Math.round(days) });
  }
  return [...best.values()].sort((a, b) => rank(a.miles, a.days) - rank(b.miles, b.days));
}
