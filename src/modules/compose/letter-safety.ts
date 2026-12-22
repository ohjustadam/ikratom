import { STATE_NAMES } from "@/lib/state-names";
import { dropBanTiming, findUseAdmissions, rewordUseAdmissions } from "@/lib/use-admission";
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
 * Unlike Personalize there is always a plain letter to hand back, and it says
 * neither thing. So a draft that can't be made safe is dropped, and where a line
 * could go either way this drops it.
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
    "SAFETY: kratom is banned where this advocate lives. Write about their own kratom use ONLY in plain past",
    'tense, e.g. "I used kratom for four years". Never say or imply they use, buy, sell or have kratom now.',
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
const IT = String.raw`(?!no\b)(?:[\w'-]+ ){0,4}(?:kratom|leaf|leaves|it|tea|extracts?|capsules?|powders?|7-OH)\b`;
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

/** The draft with the member's use in the past tense, or null when it still isn't safe to sign. */
export function safeDraft<T extends { subject: string; body: string }>(draft: T, safety: LetterSafety | null): T | null {
  if (!safety) return draft;
  const fix = (text: string) => dropBanTiming(rewordUseAdmissions(text));
  const safe = { ...draft, subject: fix(draft.subject), body: fix(draft.body) };
  const text = `${safe.subject}\n${safe.body}`;
  return admitsUse(text) || (safety.hideHome && namesHome(text, safety)) ? null : safe;
}
