import { tidyDraft } from "./draft-check";
import { PICKED } from "./letter-facts";
import { BREAK, plainPast, unsafe, type LetterSafety } from "./letter-safety";

/**
 * Keeps an AI letter personal when part of it breaks a rule (owner, 2026-12-22:
 * members shouldn't mostly end up with the plain letter). The site's model slips
 * in about half its drafts, usually in ONE sentence, and the whole letter used
 * to go. Now:
 *
 *  1. the AI reads the member's story with the unsafe parts already taken out (`tellable`);
 *  2. a sentence that breaks a rule goes, and the member's own sentence takes its
 *     place (`ownWords`), so the letter still says who is writing and why;
 *  3. if the rest still doesn't hold up, the plain letter carries those same words.
 *
 * No second AI call: Groq allows about 100 a day for the whole site.
 */
type Draft = { subject: string; body: string };
type Member = Parameters<typeof import("./letter-facts").toldByMember>[0];

const ABOUT_ME = /\b(?:I|[Mm]e|[Mm]y|[Ww]e|[Oo]ur)\b/;
// Leans on the sentence before it, so it goes when that one does.
const LEANS = /^(?:It|That|This|These|Those|They|He|She|Since then|Without it|Because of (?:it|this|that))\b/;
const ASKS = /\?|\b(?:please|ask|asking|urge|request|would you|will you|could you)\b/i;

/** The member's story as the AI may read it: safe mode's rules already applied. */
export function tellable(text: string | null | undefined, safety: LetterSafety | null): string {
  if (!text || !safety) return text ?? "";
  return tidyDraft(text).split(/\n+/).flatMap((line) => line.trim().split(BREAK))
    .map((s) => plainPast(s, safety)).filter((s) => s && !unsafe(s, safety)).join(" ");
}

// Our letters make no health claims, and a member's troubles are theirs to
// share: a sentence with any of this is never added for them.
const PRIVATE = new RegExp(
  String.raw`\b(?:pain\w*|ach(?:e|es|ing)|anxi\w+|depress\w*|insomnia|sleep\w*|energy|moods?|focus|ptsd|arthritis|fibromyalgia|migraines?|surger\w+|injur\w+|ill|illness|sick\w*|disease|cancer|diagnos\w+|disab\w+|sober|sobriety|withdrawals?|addict\w*|recover\w*|relie[fv]\w*|cur(?:e|es|ed|ing)|treat\w*|heal\w*|medic\w+|symptoms?|doctors?|prescri\w+|opioids?|opiates?|pills?|heroin|fentanyl|alcohol\w*|drugs?|overdos\w+|suicid\w+|died|death|help\w*|sav(?:e|es|ed|ing) my|my life|life back|arrest\w*|jail|prison|illegal\w*|probation|relaps\w*)\b|@|https?:|www\.|\d{3}[-. ]\d{4}`,
  "i",
);
const CARES = /\b(?:want|care|matters?|worr(?:y|ied)|afraid|fear|deserves?|lose|believe|hope|choice)\b/i;

/**
 * A sentence or two the member wrote about themselves, ready to stand in a
 * letter: one about them, one about why they care. Short of that, what they
 * picked on their profile. "" when there is nothing.
 */
export function ownWords(p: Member, safety: LetterSafety | null): string {
  const said = [p.kratom_story, p.lose_if_banned]
    .flatMap((text) => tidyDraft(text ?? "").split(/\n+/)).flatMap((line) => line.trim().split(BREAK))
    .map((s) => plainPast(s, safety))
    .filter((s) => s.length >= 25 && s.length <= 240 && /^["“]?[A-Z].*[.!]["”]?$/.test(s) && ABOUT_ME.test(s))
    .filter((s) => !/\bmy name\b/i.test(s) && !LEANS.test(s) && !PRIVATE.test(s) && !unsafe(s, safety));
  if (said.length) {
    const why = said.slice(1).find((s) => CARES.test(s) && said[0].length + s.length <= 320);
    return why ? `${said[0]} ${why}` : said[0];
  }
  const type = p.advocate_type ?? "";
  const who = safety && ["shop_owner", "family"].includes(type) ? "" : PICKED[type] ?? "";
  const years = p.kratom_years ? `I ${safety ? "used" : "have used"} kratom for ${p.kratom_years} ${p.kratom_years === 1 ? "year" : "years"}.` : "";
  return [who, years].filter(Boolean).join(" ");
}

const keyWords = (text: string) => new Set((text.toLowerCase().match(/[a-z]{5,}/g) ?? []).filter((w) => w !== "kratom").map((w) => w.slice(0, 5)));
function alreadySays(text: string, words: string): boolean {
  const there = keyWords(text);
  const wanted = [...keyWords(words)];
  return wanted.filter((w) => there.has(w)).length * 2 > wanted.length;
}

/**
 * The letter without its bad sentences. The first bad one about the writer is
 * swapped for `words`. null when what is left isn't a letter: too short, its
 * request gone, or the bad part can't be cut cleanly.
 */
export function cutSentences(text: string, bad: (sentence: string) => boolean, words = ""): string | null {
  const lines = text.split("\n").map((line) => line.trim().split(BREAK).map((s) => ({ s, bad: !!s && bad(s) })));
  const good = lines.flat().filter((x) => !x.bad).map((x) => x.s).join(" ");
  let swap = words.split(BREAK).filter((s) => !alreadySays(good, s)).join(" ");
  let added = 0;
  const out: string[] = [];
  for (const line of lines) {
    const kept: string[] = [];
    let cut = false;
    for (const { s, bad: drop } of line) {
      cut = drop || (cut && LEANS.test(s) && !ASKS.test(s));
      if (!cut) kept.push(s);
      else if (drop && swap && ABOUT_ME.test(s)) { kept.push(swap); added = swap.length; swap = ""; }
    }
    const last = line[line.length - 1].s;
    const long = line.reduce((n, x) => n + x.s.length, 0) > 60;
    // A long line that stops mid-sentence is a wrapped paragraph: cutting it leaves half a thought.
    if (line.some((x) => x.bad) && long && !/[.!?:,"”)]$/.test(last)) return null;
    if (kept.length) out.push(kept.join(" "));
  }
  const left = out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return left.length - added >= 80 && (ASKS.test(left) || !ASKS.test(text)) ? left : null;
}

/** The AI's draft made fit to sign, or null when only the plain letter will do. */
export function mendDraft(
  draft: Draft,
  o: { safety: LetterSafety | null; invents: (text: string) => boolean; words: string; spareSubject: string },
): Draft | null {
  const fix = (text: string) => plainPast(text, o.safety);
  // Checked as written and as reworded: either way they have to have told us.
  const bad = (text: string) => o.invents(text) || o.invents(fix(text)) || unsafe(fix(text), o.safety);
  const subject = !draft.subject.trim() || bad(draft.subject) ? o.spareSubject : fix(draft.subject);
  if (draft.body.length < 80) return null;
  const cut = bad(draft.body) ? cutSentences(draft.body, bad, o.words) : draft.body;
  if (cut === null) return null;
  const body = fix(cut);
  return body.length < 80 || bad(`${subject}\n${body}`) ? null : { subject, body };
}
