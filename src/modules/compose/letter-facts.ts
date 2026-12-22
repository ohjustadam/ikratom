import { inventsAboutMember, tidyDraft } from "./draft-check";

/**
 * What an AI-written letter may say about the member who signs it: only what
 * they told us. draft-check.ts covers their kratom use and how long; this adds
 * the rest of what the site's model made up on 2026-12-21, when "Advocate type:
 * veteran" alone became "I served in the U.S. Army for 12 years ... manage my
 * chronic pain". Used by Personalize and the alert response letter.
 *
 * A wrong refusal only costs the AI draft (the member keeps a plain letter), so
 * where a line could go either way this refuses it.
 */

// What they picked on their profile, as a plain fact. "consumer" and "other"
// are left out: the model pads them into a history of use.
export const PICKED: Record<string, string> = {
  shop_owner: "I own a shop.",
  medical_pro: "I am a medical professional.",
  family: "Someone in my family uses kratom.",
  veteran: "I am a veteran.",
  researcher: "I am a researcher.",
  leader: "I am an advocacy leader.",
};

/** The member's own words and choices, without the labels our prompts put on them. */
export function toldByMember(p: {
  kratom_story?: string | null;
  lose_if_banned?: string | null;
  kratom_years?: number | null;
  advocate_type?: string | null;
}): string[] {
  return [
    p.kratom_story,
    p.lose_if_banned,
    p.kratom_years ? `${p.kratom_years} years using kratom` : null,
    PICKED[p.advocate_type ?? ""],
  ].filter((v): v is string => !!v);
}

// A word from one of these lists, said about the writer, must also be in what
// the member told us. [the lead-in that makes it about them, the words]
const HEALTH = "pain(?:ful|s)?|anxiety|anxious|depress(?:ion|ed)|insomnia|ptsd|arthritis|fibromyalgia|migraines?|surger(?:y|ies)|injur(?:y|ies|ed)|illness|diagnosed|disab(?:led|ility)|sober|sobriety|withdrawals?|addict(?:ed|ion)|recover(?:y|ing)";
const FAMILY = "wife|husband|spouse|partner|sons?|daughters?|kids?|child|children|mother|mom|father|dad|parents?|brothers?|sisters?|grand\\w+";
const A = String.raw`\b(?:as|I am|I'm|I was) an? (?:[\w-]+ ){0,3}`;
const SAME_WORD = [
  [String.raw`\b`, HEALTH],
  [String.raw`\bmy (?:[\w-]+ ){0,2}`, FAMILY],
  [A, "nurse|doctor|physician|pharmacist|therapist|counselor|teacher|driver|trucker|farmer|mechanic|carpenter|engineer|student|scientist|researcher|veteran|parent|mother|father"],
  [String.raw`\b`, "army|navy|marines?|air force|coast guard|national guard|combat|deployed|deployment|iraq|afghanistan"],
].map(([lead, words]) => ({ says: new RegExp(`${lead}(${words})\\b`, "gi"), told: new RegExp(`\\b(${words})\\b`, "gi") }));
// [what the letter says, what has to back it]
const BACKED: [RegExp, RegExp][] = [
  [/\brelief\b/i, new RegExp(`\\b(?:${HEALTH}|relie(?:f|ve[sd]?))\\b`, "i")],
  [/\b(?:my|our) (?:\w+ )?family\b/i, new RegExp(`\\b(?:family|${FAMILY})\\b`, "i")],
  [/\bI (?:\w+ )?served\b|\bmy (?:\w+ )?service\b/i, /\b(?:veteran|served|military|army|navy|marines?|air force|guard)\b/i],
  [new RegExp(String.raw`\bI (?:own|run|manage|opened)\b|${A}(?:owner|retailer)\b|\b(?:my|our) (?:[\w-]+ ){0,2}(?:shop|store|business|customers?|regulars|clients)\b`, "i"), /\b(?:my|our) (?:[\w-]+ ){0,2}(?:shop|store|business)\b|\b(?:own|owner|run|sell|opened|customers?|regulars|clients)\b/i],
  [/\bmy (?:\w+ )?patients\b/i, /\b(?:patients?|nurse|doctor|physician|pharmacist|medical|clinic|hospital)\b/i],
  [/\bmy (?:\w+ )?(?:job|shifts?|boss|employer|coworkers|career)\b/i, /\b(?:work\w*|jobs?|shifts?|boss|employer|career)\b/i],
];

// "I work at the warehouse": the place or trade has to be theirs too.
const WORKPLACE = /\bI (?:\w+ )?work(?:ed)? (?:as|at|in|for) (?:(?:an?|the|my) )?(\w+)/gi;
const PERSONAL = /\b(?:I|I'm|I've|me|my|we|our)\b/;
const NUMBER_WORDS = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ");
const NUMBER = new RegExp(String.raw`\b(?:\d+|${NUMBER_WORDS.join("|")})\b`, "gi");
const LENGTH = new RegExp(String.raw`\b(\d+|${NUMBER_WORDS.join("|")})\+? (?:\w+ )?(?:years?|months?|decades?)\b`, "gi");
const BILL_NUMBER = /\b(?:HB|SB|AB|HR|SR|HF|SF|LD|LB|HCR|SCR|H\.\s?B\.|S\.\s?B\.|H\.\s?R\.|(?:House|Senate|Assembly) Bill)\s?-?(\d{1,5})\b/gi;
const STATISTIC = /\b\d{1,3}(?:,\d{3})+\b|\b\d+(?:\.\d+)?(?=\s?(?:%|percent\b))/gi;

// Not after a capital, so "U.S. Army" and "H.B. 12" stay whole.
const sentences = (text: string) => text.split(/(?<=[^A-Z][.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
const found = (text: string, re: RegExp) => [...text.matchAll(re)].map((m) => m[1] ?? m[0]);
// "injured" and "injury", "mom" and "mother", "daughter" and "kids": one thing.
const SAME: Record<string, string> = { mom: "moth", dad: "fath", son: "chil", sons: "chil", daug: "chil", kid: "chil", kids: "chil" };
const stem = (word: string) => { const s = word.toLowerCase().slice(0, 4); return SAME[s] ?? s; };
const digits = (n: string) => { const i = NUMBER_WORDS.indexOf(n.toLowerCase()); return i < 0 ? n : String(i); };

/**
 * True when the letter says something about the member they never told us, or
 * quotes a bill number or statistic nobody gave it.
 *
 * `own` is the campaign's own letter: its lines aren't the AI's inventions.
 * `source` is what the letter answers (an alert): it backs bill numbers and
 * statistics, never a claim about the member.
 */
export function inventsInLetter(
  draft: string,
  { told, own = "", source = "" }: { told: readonly string[]; own?: string; source?: string },
): boolean {
  const ownLines = sentences(tidyDraft(own));
  const written = sentences(tidyDraft(draft)).filter((s) => !ownLines.includes(s));
  // The campaign may speak for its senders ("As a kratom consumer, I ..."), and
  // the AI may reword that line. Only its lines about the sender count here: a
  // date elsewhere in it says nothing about how long the member has used kratom.
  const facts = [...told.map(tidyDraft), ...ownLines.filter((s) => PERSONAL.test(s))];
  const known = facts.join("\n");
  const given = tidyDraft([known, own, source].join("\n"));

  if (inventsAboutMember(written.join("\n"), [...told, ...ownLines.filter((s) => inventsAboutMember(s, []))])) return true;

  // "Since 2019" lets the model count the years itself.
  const anyLength = /\b(?:19|20)\d\d\b/.test(told.join("\n"));
  const lengths = new Set([...(known.match(NUMBER) ?? []), ...found(given, LENGTH)].map(digits));
  const numbers = new Set(given.match(/\d+(?:[.,]\d+)*/g));

  for (const line of written) {
    if ([BILL_NUMBER, STATISTIC].some((re) => found(line, re).some((n) => !numbers.has(n)))) return true;
    if (/\bbill\b/.test(line) && !/\bbills?\b/i.test(given)) return true;
    if (!PERSONAL.test(line)) continue;
    if (!anyLength && found(line, LENGTH).some((n) => !lengths.has(digits(n)))) return true;
    if (found(line, WORKPLACE).some((w) => !new RegExp(`\\b${w}\\b`, "i").test(known))) return true;
    for (const { says, told: backing } of SAME_WORD) {
      const words = found(known, backing).map(stem);
      if (found(line, says).some((w) => !words.includes(stem(w)))) return true;
    }
    if (BACKED.some(([says, backs]) => says.test(line) && !backs.test(known))) return true;
  }
  return false;
}
