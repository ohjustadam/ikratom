/**
 * An AI draft goes to an official under a real member's name, so it can't say
 * things about them that they never told us. The site's model does that even
 * when told not to: with an empty profile it wrote "I ... use kratom leaf for
 * many years" (2026-12-21). The rule in the prompt lowers the odds; this
 * decides.
 */

const VERB = String.raw`(?:us(?:e|es|ed|ing)|tak(?:e|es|en|ing)|took|tried|drink(?:s|ing)?|drank|consum(?:e|es|ed|ing)|rel(?:y|ies|ied|ying) on)`;
// Their own use: "I use", "I've relied on", "a constituent who uses", "as a
// long-time consumer". Not "someone who uses" or "my brother takes": that is
// somebody else.
const OWN_USE = new RegExp(
  [
    String.raw`\b(?:I|I've|I'm|we|we've)\b(?:(?!\b(?:who|that|my|their|people|patients|customers|regulars)\b)[^.!?\n]){0,60}\b${VERB}\b`,
    String.raw`\b(?:constituent|resident|advocate|voter|citizen)\b(?: of yours| from [^.!?\n]{2,30})?,? who (?:has |have |also )?(?:\w+ )?${VERB}\b`,
    String.raw`\bconsumer of\b`,
    String.raw`\b(?:as an?|I am an?|I'm an?|I was an?)\b[^.!?\n]{0,30}\b(?:consumer|user)\b`,
    String.raw`\bmy (?:daily |own |personal )?(?:use|routine|experience with)\b`,
  ].join("|"),
  "i",
);
// How long: "for five years", "years of", "long-time".
const HOW_LONG = /\blong-?\s?time\b|\bfor (?:the (?:past|last) )?(?:\w+ ){0,2}(?:years?|months|decades?)\b|\b(?:years|decades) of\b|\bover the years\b/i;
// Stories are often written without "I": "Been using it since 2019."
// "Kratom gave me my life back" is their own use; "my regulars buy kratom from
// me" and "kratom helps my brother" are not.
const ME = String.raw`\b(?:(?<!\b(?:from|to|with|ask|asks|asked|tell|tells|told) )me|my(?! (?:\w+ )?(?:shop|store|business|customers?|regulars|clients|patients|family|wife|husband|partner|son|daughter|kids|mother|mom|father|dad|brother|sister|friends?|neighbors?)\b))\b`;
const TOLD_USE = new RegExp(String.raw`${OWN_USE.source}|\byears using kratom\b|(?:^|[.!?\n]\s*)(?:have |been |started |began )*(?:using|used|taking|took|drinking)\b|${ME}[^.!?\n]{0,40}\bkratom\b|\bkratom\b[^.!?\n]{0,40}${ME}`, "i");
const TOLD_TIME = /\b(?:years?|months?|decades?|since|\d+)\b/i;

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
  const told = tidyDraft(facts.join("\n"));
  return (OWN_USE.test(body) && !TOLD_USE.test(told)) || (HOW_LONG.test(body) && !TOLD_TIME.test(told));
}
