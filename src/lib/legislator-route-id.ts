/**
 * What the segment in /legislators/<segment> is.
 *
 * WHY (2026-12-08, PJ): site search linked every legislator as
 * /legislators/LA#<id>. The fragment never reaches the server, so the page
 * looked up a legislator whose id is "LA", Postgres rejected the non-uuid and
 * the visitor got "Something broke" instead of the person. Search links
 * correctly now; this keeps any old link, and any other junk address, from
 * crashing the page: a state code goes to that state's list, anything else
 * is a plain not-found.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type LegislatorRouteId =
  | { kind: "id"; id: string }
  | { kind: "state"; state: string }
  | { kind: "none" };

export function readLegislatorRouteId(raw: string): LegislatorRouteId {
  let seg: string;
  try {
    seg = decodeURIComponent(String(raw ?? "")).trim();
  } catch {
    return { kind: "none" }; // a malformed %-escape is junk, not a crash
  }
  if (UUID_RE.test(seg)) return { kind: "id", id: seg.toLowerCase() };
  if (/^[a-z]{2}$/i.test(seg)) return { kind: "state", state: seg.toUpperCase() };
  return { kind: "none" };
}

/** Where an old /legislators/<state> link should land. */
export function stateListHref(state: string): string {
  return `/legislators?state=${encodeURIComponent(state)}`;
}
