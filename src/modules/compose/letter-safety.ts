import { STATE_NAMES } from "@/lib/state-names";
import { dropBanTiming, findUseAdmissions, past, rewordUseAdmissions } from "@/lib/use-admission";
import type { SafeMode } from "@/modules/campaigns/safe-mode";

/**
 * Banned-state safe mode (migration 0275) for the two letters the AI writes from
 * scratch: the one to a single official and the alert response. Same rules as
 * Personalize and the campaign letters (docs/DECISIONS.md, "Banned-state safe
 * mode for letters"):
 *
 *  - the letter never says the member uses kratom now, or ties their use to the ban;
 *  - a letter to anyone outside their own state doesn't say where they live.
 *    Their own officials still see it: they discard mail they can't place.
 *
 * A line that can't be reworded is taken out (letter-repair.ts), and where a
 * line could go either way this takes it out.
 */
export type LetterSafety = { hideHome: boolean; city: string | null; state: string | null };

/** null when safe mode doesn't apply: a legal state, or the member turned it off. */
export function letterSafety(
  safeMode: SafeMode | null,
  home: { city?: string | null; state?: string | null },
  /** The state the letter is about. Unknown or nationwide counts as "not theirs". */
  letterState: string | null | undefined,
): LetterSafety | null {
  if (!safeMode?.active) return null;
  return { hideHome: letterState !== home.state, city: home.city ?? null, state: home.state ?? null };
}

/** What to tell the AI. Empty when safe mode doesn't apply. */
export function safetyPrompt(safety: LetterSafety | null): string {
  if (!safety) return "";
  return [
    "",
    // No number in the example: the model copied "for four years" into the letter
    // of a shop owner who never said they used it (2026-12-22).
    "SAFETY: kratom is banned where this advocate lives. If the input says they used kratom, write it ONLY in",
    'plain past tense, e.g. "I used kratom". Never say or imply they use, buy, sell or have kratom now.',
    'Do NOT tie their use to the ban: never write "before the ban", "until the ban" or "before it was banned".',
    ...(safety.hideHome
      ? [
          "Do NOT say where they live (no state, city or region), even if their story mentions it. Don't call them",
          "a constituent or a resident, and don't say kratom is banned where they live. Sign with the name only.",
        ]
      : []),
    "",
  ].join("\n");
}

// rewordUseAdmissions() only knows the common phrasings, so "I take plain leaf
// kratom" gets past it. These are read after the rewording.
const DO = "use|take|drink|consume|buy|purchase|order|brew|need|rely on|depend on|sell|stock|carry";
const DOING = "using|taking|drinking|consuming|buying|relying on|depending on|selling";
const DONE = "used|taken|drunk|consumed|bought|relied on|depended on|sold";
const DOES = "uses|takes|drinks|consumes|buys|needs|relies on|depends on|sells|starts";
const IT = String.raw`(?!(?:no|issue|part|pride|action|care)\b)(?:[\w'-]+ ){0,4}(?:kratom|leaf|leaves|it|tea|extracts?|capsules?|powders?|7-OH)\b`;
const CURRENT_USE = [
  String.raw`\b(?:I|we) (?:[a-z]+ly |still |now |also |often |always )?(?:${DO}) ${IT}`,
  String.raw`\b(?:I|we)(?:'m|'re| am| are) (?:[a-z]+ ){0,2}(?:${DOING}) ${IT}`,
  String.raw`\b(?:I|we)(?:'ve| have) (?:[a-z]+ ){0,2}(?:${DOING}|${DONE}) ${IT}`,
  String.raw`\b(?:as|I am|I'm) an? (?!former\b|past\b)(?:[\w-]+ ){0,3}(?:user|consumer)\b`,
  String.raw`\b(?:as|I am|I'm|constituent|resident|advocate)\b[^.!?\n]{0,40}\bwho (?:[a-z]+ )?(?:${DOES})\b`,
  String.raw`\bmy (?!past\b|former\b|previous\b)(?:[\w-]+ ){0,2}(?:use|routine|dose|regimen)\b`,
  String.raw`\b(?:kratom|leaf|tea|it) (?:[a-z]+ )?(?:helps|keeps|allows|lets|gives|gets|makes) me\b`,
  String.raw`\b(?:buys?|gets?|orders?)\b[^.!?\n]{0,40}\bfrom (?:me|us|(?:my|our) (?:shop|store))\b`,
  String.raw`\b(?:my|our) (?:[\w-]+ ){0,3}(?:shop|store|business) (?:[a-z]+ )?(?:sells|stocks|carries|offers)\b`,
  String.raw`\band (?:I )?(?:still do|have (?:been )?since)\b`,
].map((source) => new RegExp(source, "i"));

// "Before Louisiana outlawed it last August, I took kratom": dropBanTiming()
// takes off the plain forms, this catches the rest.
const PAST_USE = /\b(?:I|we)\b[^.!?\n]*\b(?:used|took|drank|bought|consumed|sold|relied on|depended on)\b/i;
const BAN_TIME = /\b(?:before|until|till|prior to|since|when|after|once)\b[^.!?\n]{0,60}\b(?:ban|banned|outlawed|illegal|prohibited|criminali[sz]ed)\b/i;

/** True when the text says the member uses (or sells) kratom now, or dates their use by the ban. */
export function admitsUse(text: string): boolean {
  return (
    findUseAdmissions(text).length > 0 ||
    CURRENT_USE.some((re) => re.test(text)) ||
    text.split(/[.!?\n]+/).some((sentence) => PAST_USE.test(sentence) && BAN_TIME.test(sentence))
  );
}

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** True when the text names the member's own state or city. */
export function namesHome(text: string, { city, state }: { city: string | null; state: string | null }): boolean {
  if (state) {
    if (STATE_NAMES[state] && new RegExp(String.raw`\b${escaped(STATE_NAMES[state])}`, "i").test(text)) return true;
    // Capitals only, after a comma or "in": "IN" and "LA" are words too.
    if (new RegExp(String.raw`(?:,|\b(?:in|from|of))\s*${escaped(state)}\b`).test(text)) return true;
  }
  const typed = city?.trim();
  if (!typed) return false;
  // Case matters, and so does what comes before: Many, LA and Mobile, AL are
  // words too. The profile may hold "lafayette"; the AI writes "Lafayette".
  const titled = typed.toLowerCase().replace(/(^|[\s-])[a-z]/g, (c) => c.toUpperCase());
  return [typed, titled].some((name) =>
    new RegExp(
      String.raw`\b(?:[Ii]n|[Ff]rom|[Nn]ear|[Aa]round|[Oo]f|[Aa]t) ${escaped(name)}\b|\b${escaped(name)},|^\s*${escaped(name)}\s*$`,
      "m",
    ).test(text),
  );
}

// "As your constituent": only their own officials' letters may say it.
const LOCAL = /\b(?:as|am|I'm) (?:an? |your |one of your )(?:[\w-]+ ){0,3}(?:constituents?|residents?)\b/i;

/** True when a letter with this in it isn't safe to sign. Always false with safe mode off. */
export function unsafe(text: string, safety: LetterSafety | null): boolean {
  return !!safety && (admitsUse(text) || (safety.hideHome && (namesHome(text, safety) || LOCAL.test(text))));
}

// Wider than rewordUseAdmissions(), which also edits letters members typed
// themselves: this one only touches an AI draft, or a story line we quote.
const ADV = String.raw`((?:also |often |always |usually |[a-z]+ly )?)`;
const NOW = "(?:currently |still |now )?";
const REWORD: [RegExp, (...m: string[]) => string][] = [
  [new RegExp(String.raw`\bI ${NOW}${ADV}(use|take|drink|consume|buy|purchase|order|brew|rely on|depend on) (?=${IT})`, "g"), (_m, adv, verb) => `I ${adv}${past(verb)} `],
  [new RegExp(String.raw`\bI(?:'m| am|'ve been| have been) ${NOW}${ADV}(using|taking|drinking|consuming|buying|relying on|depending on) (?=${IT})`, "g"), (_m, adv, verb) => `I ${adv}${past(verb)} `],
  [new RegExp(String.raw`\bI(?:'ve| have) ${ADV}(used|taken|drunk|relied on|depended on) (?=${IT})`, "g"), (_m, adv, verb) => `I ${adv}${past(verb)} `],
  [/,? and (?:I )?have (?:done so |been )?(?=for\b)/g, () => " "],
  [/,? and (?:I )?still do\b/g, () => ""],
];

// Between sentences. Not after an initial or a title, so "H.B. 12" and "Rep. Jones" stay whole.
export const BREAK = /(?<=[.!?]["”']?)(?<!\b(?:[A-Z]|Rep|Sen|Gov|Dr|Mr|Mrs|Ms|St|Lt|Jr|Sr|No|vs)\.)\s+/;

/** "I grew up fishing in Lafayette" can lose the place; "I live in Lafayette" can't, so that line goes whole. */
function dropPlace(text: string, { city, state }: LetterSafety): string {
  const typed = city?.trim();
  const names = [typed, typed?.toLowerCase().replace(/(^|[\s-])[a-z]/g, (c) => c.toUpperCase()), state && STATE_NAMES[state], state]
    .filter((n): n is string => !!n).map(escaped).join("|");
  if (!names || /\b(?:ban|banned|illegal|legal|outlawed)\b/i.test(text)) return text;
  const place = String.raw`(?:${names})(?:,\s*(?:${names}))*`;
  return text
    .replace(new RegExp(String.raw`(?<!\b(?:live|lived|living|reside|residing|based|born|raised|up|am|was|home|laws?|policy|rules?)),?\s+(?:here |back |down )?(?:in|from|near|around) ${place}(?=[\s.,;:!?)]|$)`, "g"), "")
    .replace(new RegExp(String.raw`(?<=\w),\s*${place}\s*$`), "");
}

/** The member's own use in the past tense, the ban's date off it, and the home out where it can come out cleanly. */
export function plainPast(text: string, safety: LetterSafety | null): string {
  if (!safety) return text;
  const reworded = REWORD.reduce((t, [re, fix]) => t.replace(re, fix as (m: string) => string), rewordUseAdmissions(text));
  const out = dropBanTiming(reworded);
  return safety.hideHome ? out.split("\n").map((line) => line.split(BREAK).map((s) => dropPlace(s, safety)).join(" ")).join("\n") : out;
}
