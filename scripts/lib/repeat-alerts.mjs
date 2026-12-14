/**
 * Group published intel alerts that report the same story, and pick the copy
 * each group keeps. Pure functions; scripts/collapse-repeat-alerts.mjs does the
 * reading and writing.
 *
 * Why the copies exist: the database refuses a second approved alert only when
 * the headline AND the state match, and the classifier took the state from the
 * outlet, so a wire story ran once per state that carried it (the DEA's 7-OH
 * order: 15 alerts, 2026-12-07..12).
 */
import { sameStoryHeadline, stripOutletSuffix } from "./story-dedupe.mjs";
import { mentionedStates } from "./us-states.mjs";

export const WINDOW_DAYS = 14;
export const FEDERAL_KINDS = new Set(["fda_action", "dea_action"]);

export const isState = (loc) => typeof loc === "string" && /^[A-Z]{2}$/.test(loc) && loc !== "US";

// Postal codes that are never an ordinary capitalised word or a city in a
// headline. Left out on purpose: IN, OR, ME, OK, HI, OH, ID (words) and LA
// ("LA County" is Los Angeles).
const SAFE_ABBR = new Set(
  "AK AL AR AZ CA CO CT DE FL GA IA KS KY MA MD MI MN MO MS MT NC ND NE NH NJ NM NV NY PA RI SC SD TN TX UT VA VT WA WI WV WY".split(" "),
);

/**
 * States a headline names, by full name or an unambiguous postal code ("TN
 * passes …"). "Washington" alone names no state: it is also the capital and a
 * city in a dozen states ("Washington discusses potential kratom ban" was
 * Washington, Illinois). The outlet's name is not read: "… - FOX21 News
 * Colorado" says where the station is, not where the story is.
 */
export function statesNamed(title) {
  const t = stripOutletSuffix(title);
  const out = mentionedStates(t);
  if (out.has("WA") && !/washington state|state of washington/i.test(t)) out.delete("WA");
  for (const m of t.matchAll(/\b([A-Z]{2})\b/g)) if (SAFE_ABBR.has(m[1])) out.add(m[1]);
  return out;
}

/**
 * Greedy, oldest first: an alert joins the first group created within
 * WINDOW_DAYS of it that holds a same-story headline. Returns only groups of 2+.
 * `alerts` must be sorted by created_at ascending.
 */
export function groupRepeats(alerts) {
  const groups = [];
  for (const a of alerts) {
    const t = Date.parse(a.created_at);
    const home = groups.find((g) =>
      t - Date.parse(g[0].created_at) <= WINDOW_DAYS * 86_400_000 &&
      g.some((m) => sameStoryHeadline(a.title, m.title)));
    if (home) home.push(a);
    else groups.push([a]);
  }
  return groups.filter((g) => g.length > 1);
}

/** States only the outlet's name gives ("… - South Dakota Searchlight"). */
function outletStates(title) {
  const full = mentionedStates(String(title ?? ""));
  for (const st of statesNamed(title)) full.delete(st);
  return full;
}

/** What a group's copies say about where the story happened. */
export function groupFacts(group) {
  const named = new Set(group.flatMap((a) => [...statesNamed(a.title)]));
  const outlet = new Set(group.flatMap((a) => [...outletStates(a.title)]));
  const counts = new Map();
  for (const a of group) if (isState(a.locality)) counts.set(a.locality, (counts.get(a.locality) ?? 0) + 1);
  const ranked = [...counts.entries()].sort((x, y) => y[1] - x[1]);
  const plurality = ranked.length && ranked[0][1] >= 2 && (ranked.length === 1 || ranked[0][1] > ranked[1][1])
    ? ranked[0][0]
    : null;
  return {
    federal: group.some((a) => FEDERAL_KINDS.has(a.kind)),
    named,
    outlet,
    states: [...counts.keys()],
    plurality,
    wire: named.size === 0 && !plurality && counts.size >= 3,
  };
}

/**
 * The copy a group keeps:
 *   1. a national (FED) copy, when the group is a DEA/FDA story and has one;
 *   2. a copy tagged to a state the headlines name ("TN passes full kratom ban");
 *   3. a copy tagged to the state most copies carry (2+, more than any other):
 *      a local story's own outlets outnumber the ones that pick it up;
 *   4. for a wire story (3+ states, one copy each, no state named) a nationwide
 *      copy (ALL or FED), since those states were the outlets';
 *   5. a copy tagged to a state an outlet's name gives ("Argus Leader" no,
 *      "South Dakota Searchlight" yes): weak, since a station far away carries
 *      wire stories too, so it only decides what the rules above leave open;
 *   6. otherwise a copy tagged to a specific state over one shown everywhere;
 *   7. then one with a source link; 8. then the earliest.
 */
export function pickKeeper(group) {
  const f = groupFacts(group);
  const score = (a) => [
    f.federal && a.locality === "FED" ? 1 : 0,
    f.named.has(a.locality) ? 1 : 0,
    f.plurality && a.locality === f.plurality ? 1 : 0,
    f.wire && (a.locality === "ALL" || a.locality === "FED") ? 1 : 0,
    f.outlet.has(a.locality) ? 1 : 0,
    !f.wire && isState(a.locality) ? 1 : 0,
    a.source_url ? 1 : 0,
  ];
  return [...group].sort((x, y) => {
    const sx = score(x), sy = score(y);
    for (let i = 0; i < sx.length; i++) if (sx[i] !== sy[i]) return sy[i] - sx[i];
    return Date.parse(x.created_at) - Date.parse(y.created_at);
  })[0];
}

/** Each group's keeper, the copies it hides, and whether the state is in doubt. */
export function planCollapse(alerts) {
  return groupRepeats(alerts).map((g) => {
    const keep = pickKeeper(g);
    const f = groupFacts(g);
    return {
      keep,
      hide: g.filter((a) => a.id !== keep.id),
      states: f.states,
      stateInDoubt: f.states.length > 1 && !f.named.has(keep.locality) && keep.locality !== f.plurality,
    };
  });
}
