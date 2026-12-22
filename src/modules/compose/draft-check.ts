/**
 * An AI draft goes to an official under a real member's name, so it can't say
 * things about them that they never told us. The site's model does that even
 * when told not to: with an empty profile it wrote "I ... use kratom leaf for
 * many years" (2026-12-21). The rule in the prompt lowers the odds; this
 * decides.
 */

// Their own use, in the first person: "I use", "I've relied on", "as a
// long-time consumer", "a constituent who uses kratom".
const USE =
  /\b(?:I|I've|I'm|we|who)\b[^.!?\n]{0,40}\b(?:us(?:e|es|ed|ing)|tak(?:e|es|en|ing)|took|tried|consum(?:e|es|ed|ing)|drink(?:s|ing)?|rel(?:y|ies|ied|ying) on)\b|\bconsumer of\b|\b(?:as an?|I am an?|I'm an?)\b[^.!?\n]{0,30}\b(?:consumer|user)\b|\bmy (?:daily |own |personal )?(?:use|routine|experience)\b/i;
// How long: "for five years", "years of", "long-time".
const HOW_LONG = /\blong-?\s?time\b|\bfor (?:the (?:past|last) )?(?:\w+ ){0,2}(?:years?|months|decades?)\b|\b(?:years|decades) of\b|\bover the years\b/i;
const HAS_USE = /\b(?:us(?:e|es|ed|ing)|tak(?:e|en|ing)|took|tried|drink|drank|consum\w+|rel(?:y|ied) on|on kratom)\b/i;
const HAS_TIME = /\b(?:years?|months?|decades?|since|\d+)\b/i;

/** Plain hyphens and no invisible characters; the model emits both kinds. */
export function tidyDraft(text: string): string {
  return text
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
    .replace(/[\u2010\u2011]/g, "-")
    .replace(/[\u00A0\u202F]/g, " ")
    .replace(/\u2019/g, "'");
}

/** True when the draft claims use, or a length of time, that `facts` never mentions. */
export function inventsAboutMember(draft: string, facts: readonly string[]): boolean {
  const body = tidyDraft(draft);
  const known = facts.join("\n");
  return (USE.test(body) && !HAS_USE.test(known)) || (HOW_LONG.test(body) && !HAS_TIME.test(known));
}
