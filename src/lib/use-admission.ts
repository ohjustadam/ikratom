/**
 * Lines in a letter that say the writer uses, or sells, kratom NOW.
 *
 * Asking lawmakers to change a law is protected speech; a written statement
 * that you currently use a substance your state has scheduled is something
 * else: a signed admission sent to a government inbox. Banned-state safe mode
 * (2026-10-23, from a Louisiana member's feedback) flags these lines in the
 * composer and offers past-tense wording. It never rewrites behind the
 * member's back: the composer shows the change and they can edit it.
 *
 * Client-safe (no server imports): the composer runs it on every keystroke.
 */

type Rule = { re: RegExp; fix: ((match: string, ...groups: string[]) => string) | null };

const PAST: Record<string, string> = {
  use: "used", take: "took", drink: "drank", consume: "consumed", buy: "bought", purchase: "purchased",
  order: "ordered", brew: "brewed", need: "needed",
  "depend on": "depended on", "rely on": "relied on",
  using: "used", taking: "took", drinking: "drank", consuming: "consumed", buying: "bought",
  "relying on": "relied on", "depending on": "depended on",
  used: "used", taken: "took", drunk: "drank",
  uses: "used", takes: "took", drinks: "drank", consumes: "consumed", buys: "bought", needs: "needed",
  "relies on": "relied on", "depends on": "depended on",
  helps: "helped", keeps: "kept", allows: "allowed", lets: "let", gives: "gave", gets: "got", makes: "made",
  relies: "relied", rely: "relied", depends: "depended", depend: "depended",
};
export const past = (verb: string) => PAST[verb.toLowerCase().replace(/\s+/g, " ")] ?? verb;
// "kratom", "plain leaf kratom", "whole-leaf kratom": people describe it, so any
// few of these words may come first (one word was allowed until 2026-12-22).
const LEAF = "(?:(?:natural|plain|pure|whole|raw|loose|ground|powdered|leaf|natural-leaf|plain-leaf|whole-leaf)[ -]){0,4}";
const ADJ = "((?:daily |regular |long-?time |responsible )?)";

const RULES: Rule[] = [
  // "I'm a kratom consumer" / "I am a daily kratom user"
  {
    re: new RegExp(`\\bI(?:'m|’m| am) an? ${ADJ}kratom (user|consumer)\\b`, "gi"),
    fix: (_m, adj, noun) => `I was a ${adj}kratom ${noun}`,
  },
  // "As a kratom consumer, …"
  {
    re: new RegExp(`\\b(as) an? ${ADJ}kratom (user|consumer)\\b`, "gi"),
    fix: (_m, as, adj, noun) => `${as} a former ${adj}kratom ${noun}`,
  },
  // "I use kratom" / "I still take natural kratom" / "I always drink plain leaf kratom tea"
  {
    re: new RegExp(`\\bI (?:currently |still |now )?(?:(?:also|often|always|usually|regularly|mostly|only) )?(use|take|drink|consume|buy|purchase|depend on|rely on) ${LEAF}kratom\\b`, "gi"),
    fix: (m, verb) => m.replace(/^I (?:currently |still |now )?/i, "I ").replace(verb, past(verb)),
  },
  // "I've been using kratom" / "I have used kratom for six years"
  {
    re: new RegExp(`\\bI(?:'ve|’ve| have) (?:been )?(using|taking|drinking|buying|relying on|depending on|used|taken|drunk) ${LEAF}kratom\\b`, "gi"),
    fix: (m, verb) => m.replace(/^I(?:'ve|’ve| have) (?:been )?/i, "I ").replace(verb, past(verb)),
  },
  // "I'm using kratom" / "I am currently taking leaf kratom"
  {
    re: new RegExp(`\\bI(?:'m|’m| am) (?:currently |still |now )?(using|taking|drinking|buying|relying on|depending on) ${LEAF}kratom\\b`, "gi"),
    fix: (m, verb) => m.replace(/^I(?:'m|’m| am) (?:currently |still |now )?/i, "I ").replace(verb, past(verb)),
  },
  // "kratom helps me" / "Kratom tea lets me work"
  {
    re: /\bkratom (?:leaf |tea )?(helps|keeps|allows|lets|gives) me\b/gi,
    fix: (m, verb) => m.replace(verb, past(verb)),
  },
  // "Kratom has been my lifeline" / "Kratom is my only relief"
  {
    re: /\bkratom (?:leaf |tea )?(?:has been|is|remains) (my (?:\w+ ){0,2}(?:lifeline|life ?saver|life-saver|saving grace|relief|medicine|miracle|answer|go-to))\b/gi,
    fix: (m, what) => `${m.slice(0, 6)} was ${what}`,
  },
  // "Kratom has helped me" / "kratom has given me my life back"
  {
    re: /\bkratom (?:leaf |tea )?(?:has|'s|’s) (helped|kept|allowed|let|given|changed|saved|improved) (me|my)\b/gi,
    fix: (m, verb, who) => `${m.slice(0, 6)} ${verb.toLowerCase() === "given" ? "gave" : verb} ${who}`,
  },
  // "Without kratom I can't work" / "Thanks to kratom, I can": flag only.
  { re: new RegExp(`\\bwithout ${LEAF}kratom,? I (?:can't|can’t|cannot|won't|won’t|wouldn't|wouldn’t|would|am|'m|’m)\\b`, "gi"), fix: null },
  { re: new RegExp(`\\b(?:because of|thanks to|with) ${LEAF}kratom,? I (?:can|am|'m|’m)\\b`, "gi"), fix: null },
  // "a resident who relies on kratom"
  {
    re: new RegExp(`\\b(who|that) (relies|rely|depends|depend) on ${LEAF}kratom\\b`, "gi"),
    fix: (m, _who, verb) => m.replace(verb, past(verb)),
  },
  // "my daily kratom use": no safe automatic wording, so flag only.
  { re: /\bmy (?:daily |regular )?kratom (?:use|routine|dose|regimen)\b/gi, fix: null },
  // Selling it is an admission too, and "sold" would be a different claim: flag only.
  { re: new RegExp(`\\b(?:I|we|(?:my|our) (?:shop|store|business)) (?:currently |still |now |also |only )?(?:sells?|stocks?|carry|carries) ${LEAF}kratom\\b`, "gi"), fix: null },
  { re: new RegExp(`\\b(?:buys?|gets?|orders?) ${LEAF}kratom (?:\\w+ ){0,3}(?:from|at|in) (?:me|us|(?:my|our) (?:shop|store|business))\\b`, "gi"), fix: null },
];

/** The phrases that admit current use, in the order they appear. */
export function findUseAdmissions(text: string): string[] {
  const found: { at: number; phrase: string }[] = [];
  for (const { re } of RULES) {
    for (const m of String(text ?? "").matchAll(re)) found.push({ at: m.index ?? 0, phrase: m[0] });
  }
  return [...new Set(found.sort((a, b) => a.at - b.at).map((f) => f.phrase))];
}

/** The text with every phrase we know how to reword put in the past tense. */
export function rewordUseAdmissions(text: string): string {
  let out = String(text ?? "");
  for (const { re, fix } of RULES) {
    if (fix) out = out.replace(re, fix as (substring: string, ...args: string[]) => string);
  }
  return out;
}

// ── "Before the ban" (PJ round 5, bug 7) ───────────────────────────────────
//
// Safe mode once told Personalize to write about "life before the ban", so
// every letter said "I used kratom for four years before the ban", and PJ
// deleted it every time. Plain past tense makes the point; naming the ban only
// dates the writer's use against it. These phrases tie the WRITER's use to the
// ban; a template's own lines about the ban stay (see dropBanTiming's `keep`).
const BAN_REF = String.raw`(?:(?:the|our|my\s+state['’]s|this|[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?['’]s)\s+(?:\w+\s+)?ban|(?:kratom|it)\s+was\s+(?:banned|outlawed|made\s+illegal)(?:\s+in\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)?|(?:the\s+state|[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?|they|lawmakers|the\s+legislature)\s+banned\s+(?:it|kratom))`;
// State names need the capital, so the pattern is case-sensitive and the
// first letter of each word is spelled both ways.
const WHEN = String.raw`(?:[Rr]ight\s+|[Uu]p\s+)?(?:[Bb]efore|[Uu]ntil|[Tt]ill|[Pp]rior\s+to)`;
// "…for four years before the ban." / "…, until kratom was banned in Louisiana."
const TRAILING = new RegExp(String.raw`,?\s+${WHEN}\s+${BAN_REF}(?=\s*[.,;:!?)\n]|$)`, "g");
// "Before the ban, I used kratom daily."
const LEADING = new RegExp(String.raw`(^|[.!?]\s+|\n\s*)${WHEN}\s+${BAN_REF},\s*(\w)`, "g");

/**
 * The text with "before the ban" and its kin taken off the writer's own use,
 * except where `keep` (the campaign's own wording) already says it.
 */
export function dropBanTiming(text: string, keep = ""): string {
  const out = String(text ?? "");
  const kept = (m: string) => keep.includes(m.trim().replace(/^[,.!?]\s*/, ""));
  return out
    .replace(LEADING, (m, lead: string, first: string) => (kept(m) ? m : `${lead}${first.toUpperCase()}`))
    .replace(TRAILING, (m) => (kept(m) ? m : ""));
}
