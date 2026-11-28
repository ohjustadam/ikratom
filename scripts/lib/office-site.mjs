/**
 * office-site.mjs — does a statewide office's own website agree with the
 * roster about who holds it?
 *
 * openstates/people is the weekly source for governors, lieutenant
 * governors, attorneys general and secretaries of state. It lags on the
 * changes that happen between elections: Ohio's attorney general resigned
 * on 2026-06-07 and the roster still listed him in November, so every weekly
 * sync put him back. The office's own homepage names whoever holds it today
 * ("Attorney General Andy Wilson"), so it is the tie-breaker.
 *
 * Pure functions; the fetch lives in sync-state-executives.mjs.
 */

const TITLES = {
  governor: ["(?<!Lieutenant\\s|Lt\\.?\\s|Former\\s|former\\s)Governor"],
  lt_governor: ["Lieutenant Governor", "Lt\\.? Governor"],
  attorney_general: ["(?<!Former\\s|former\\s|Assistant\\s|Deputy\\s)Attorney General"],
  secretary_of_state: ["(?<!Former\\s|former\\s|Assistant\\s|Deputy\\s)Secretary of State"],
};

// Words that follow a title on a government homepage but are not a name.
const NOT_NAME = new Set(`office offices opinion opinions home page press release releases news report reports
statement statements announces announce announced logo seal mansion portal contact biography bio cabinet staff
executive order orders proclamation proclamations appointment appointments elect candidate election elections
services service division department the of and for to in on at our your his her is was has will can section
unit legal consumer protection charitable law enforcement rules forms search menu about meet welcome message
youtube instagram facebook twitter linkedin flickr email newsletter subscribe calendar events media gallery
photo photos video videos initiatives priorities issues resources programs agency agencies state`.split(/\s+/));

const strip = (html) => String(html ?? "")
  .replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
  // alt and title attributes carry the name on many sites ("Attorney General Andy Wilson")
  .replace(/<[^>]*?\b(?:alt|title|aria-label)\s*=\s*"([^"]*)"[^>]*>/gi, " $1 ")
  .replace(/<[^>]*>/g, " ")
  .replace(/&nbsp;|&#160;/gi, " ").replace(/&rsquo;|&#8217;/gi, "’").replace(/&amp;/gi, "&")
  .replace(/\s+/g, " ");

const fold = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const surnameOf = (name) => {
  const parts = String(name).replace(/,?\s+(jr|sr|ii|iii|iv)\.?$/i, "").trim().split(/\s+/);
  return parts[parts.length - 1] ?? "";
};

/**
 * Every given name in a roster of real officials ("Andy", "Gentner"), so a
 * phrase after a title only counts as a person when it starts with one.
 * Built from our own legislators table at run time: real data, no word list.
 */
export function givenNameSet(fullNames) {
  const out = new Set();
  for (const n of fullNames ?? []) {
    const first = String(n).trim().split(/\s+/)[0];
    if (first && /^[A-Za-z’'-]{2,}$/.test(first)) out.add(fold(first));
  }
  return out;
}

/**
 * Names that appear right after the seat's own title, most frequent first.
 * @param {string} html
 * @param {string} role
 * @param {Set<string> | null} [givenNames]
 */
export function namesAfterTitle(html, role, givenNames = null) {
  const text = strip(html);
  const counts = new Map();
  for (const t of TITLES[role] ?? []) {
    // A lookahead, so a name that runs into the next title ("Andy Wilson
    // Attorney General Dave Brown") doesn't swallow it.
    const re = new RegExp(`${t}\\s+(?=((?:[A-Z][a-z’'-]+|[A-Z]\\.)(?:\\s+(?:[A-Z]\\.|[A-Z][a-zA-Z’'-]+)){1,2}))`, "g");
    for (const m of text.matchAll(re)) {
      const tok = m[1].split(/\s+/);
      if (NOT_NAME.has(tok[0].toLowerCase()) || tok[0].length < 2) continue;
      if (givenNames && !givenNames.has(fold(tok[0]))) continue;
      // given + surname, or given + initial + surname
      const name = /^[A-Z]\.$/.test(tok[1] ?? "") && tok[2] ? tok.slice(0, 3).join(" ") : tok.slice(0, 2).join(" ");
      const sur = surnameOf(name);
      if (!sur || NOT_NAME.has(sur.toLowerCase()) || /^[A-Z]\.$/.test(sur)) continue;
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, n }));
}

/**
 * "agrees"     the roster's holder is on the page: trust the roster.
 * "names-other" the page names someone else after the title, never mentions
 *              the roster's holder, and that person's surname is on the page
 *              at least twice: the office has changed hands.
 * "unknown"    anything else (empty shell, no title phrase, two candidates):
 *              trust the roster, change nothing.
 */
/** @param {{ rosterName: string, html: string, role: string, givenNames?: Set<string> }} args */
export function officeCheck({ rosterName, html, role, givenNames }) {
  // The raw page, attributes and links included: the roster's holder counts
  // as present if their surname is anywhere at all (the safe direction).
  const text = fold(String(html ?? ""));
  const word =(w) => new RegExp(`(^|[^a-z])${fold(w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z]|$)`, "g");
  const rosterSur = surnameOf(rosterName);
  if (rosterSur && word(rosterSur).test(text)) return { verdict: "agrees" };
  // Without a given-name set the title phrase is too noisy to act on.
  if (!givenNames?.size) return { verdict: "unknown", why: "no given-name set" };
  const named = namesAfterTitle(html, role, givenNames);
  if (!named.length) return { verdict: "unknown", why: "no title phrase" };
  const [top, next] = named;
  if (next && next.n * 2 > top.n) return { verdict: "unknown", why: `two names: ${top.name} / ${next.name}` };
  const hits = text.match(word(surnameOf(top.name)))?.length ?? 0;
  if (hits < 2) return { verdict: "unknown", why: `${top.name} named once` };
  return { verdict: "names-other", name: top.name };
}
