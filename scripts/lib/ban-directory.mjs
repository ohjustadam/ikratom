/**
 * ban-directory.mjs — read an opponent's public local-ban directory as LEADS.
 *
 * Global Kratom Policy Review (globalkratom.org/bans) publishes the longest
 * list of local kratom bans anywhere: 327 places in 21 states on 2026-11-22,
 * against 64 in our bills table. It is an anti-kratom site, so nothing in it
 * is truth here. Each place it lists that we don't know yet is queued in
 * locality_intel for our own two-source sweep (sweep-locality-intel.mjs),
 * which decides what is real. Pure parsing; the fetch lives in the script.
 */

export const STATE_CODE = { Alabama: "AL", Alaska: "AK", Arizona: "AZ", Arkansas: "AR", California: "CA", Colorado: "CO", Connecticut: "CT", Delaware: "DE", Florida: "FL", Georgia: "GA", Hawaii: "HI", Idaho: "ID", Illinois: "IL", Indiana: "IN", Iowa: "IA", Kansas: "KS", Kentucky: "KY", Louisiana: "LA", Maine: "ME", Maryland: "MD", Massachusetts: "MA", Michigan: "MI", Minnesota: "MN", Mississippi: "MS", Missouri: "MO", Montana: "MT", Nebraska: "NE", Nevada: "NV", "New Hampshire": "NH", "New Jersey": "NJ", "New Mexico": "NM", "New York": "NY", "North Carolina": "NC", "North Dakota": "ND", Ohio: "OH", Oklahoma: "OK", Oregon: "OR", Pennsylvania: "PA", "Rhode Island": "RI", "South Carolina": "SC", "South Dakota": "SD", Tennessee: "TN", Texas: "TX", Utah: "UT", Vermont: "VT", Virginia: "VA", Washington: "WA", "West Virginia": "WV", Wisconsin: "WI", Wyoming: "WY" };

// Tribal communities are not municipal or county governments: not this track.
const TRIBAL = /reservation|\bnation\b|^babb$|browning|heart butte|east glacier|^st\.? mary$/i;

/** "Grant County (unincorporated areas)" → "Grant County"; "Village of Bradley" → "Bradley". */
export function cleanLocality(name) {
  return String(name).replace(/\s*\((unincorporated areas?|ventura)\)/i, "").replace(/^(Village|City|Town) of /, "")
    .replace(/^San Buenaventura$/, "Ventura").replace(/\s+/g, " ").trim();
}

/** Each "State|Place":{…} record embedded in the page, parsed. */
export function parseDirectory(html) {
  const out = [];
  const h = String(html ?? "");
  for (const m of h.matchAll(/"([A-Z][A-Za-z .]+)\|([^"|]+)":\{"stage"/g)) {
    const i = m.index + m[0].length - '{"stage"'.length;
    let depth = 0, j = i, inStr = false;
    for (; j < h.length; j++) {
      const c = h[j];
      if (inStr) { if (c === "\\") j++; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true; else if (c === "{") depth++; else if (c === "}") { depth--; if (depth === 0) break; }
    }
    let rec;
    try { rec = JSON.parse(h.slice(i, j + 1)); } catch { continue; }
    const state = STATE_CODE[m[1]];
    if (!state || TRIBAL.test(m[2])) continue;
    const locality = cleanLocality(m[2]);
    out.push({
      state, locality,
      scope: /\b(county|parish|borough)\b/i.test(locality) ? "county" : "municipal",
      stage: String(rec.stage ?? ""), adopted: rec.adopted || null,
      sources: (rec.sources ?? []).map((s) => s?.url).filter((u) => /^https?:\/\//.test(u ?? "")),
    });
  }
  return out;
}

/** The headline count the page shows ("327 listed local full-sales-ban locations across 21 states"). */
export function directoryTotals(html) {
  const n = String(html ?? "").match(/data-local-total="">(\d+)</)?.[1];
  const s = String(html ?? "").match(/data-local-states="">(\d+)</)?.[1];
  return { places: n ? Number(n) : null, states: s ? Number(s) : null };
}

/** A locality_intel row for a place we don't know yet. */
export function leadRow(e, day) {
  const cites = e.sources.slice(0, 2).join(" ");
  return {
    state: e.state, locality: e.locality, scope: e.scope, sweep_status: "queued",
    sweep_note: `lead: Global Kratom Policy Review ban directory (${day}), "${e.stage}"${cites ? `; cites ${cites}` : ""}. Not verified by us.`.slice(0, 480),
  };
}
