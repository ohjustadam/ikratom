/**
 * Lines that count synthetics or concentrates as "kratom" (PJ round 5, bug 6).
 *
 * Personalize once wrote that kratom "covers natural leaf, mitragynine, 7-OH,
 * pseudoindoxyl, and synthetic or semi-synthetic analogues". That is the
 * opponents' framing: the whole case for the KCPA is that natural leaf and
 * concentrated or synthetic 7-OH are different products. A letter that lumps
 * them together argues against its own sender, so the letter screen refuses
 * it and Personalize drops any such line it wrote.
 *
 * Deliberately narrow, like explicitBanAsk: a wrong refusal stops a real
 * advocate. Not matched:
 *   - contrasts ("kratom is not synthetic 7-OH", "unlike synthetic analogues");
 *   - a law's scope ("the KCPA covers kratom and bans synthetic analogues",
 *     "the order covers concentrated 7-OH");
 *   - chemistry ("kratom contains mitragynine and trace 7-OH").
 *
 * Client-safe (no server imports).
 */

// "kratom covers / includes / such as …". Not "means": "kratom means a lot to me".
const INCLUDES =
  /\b(?:covers?|covering|includ(?:es|e|ing)|encompass(?:es|ing)?|compris(?:es|e|ing)|consists? of|spans?|refers? to|such as|ranging from)\b/i;

// What isn't kratom: synthetics, concentrates, and 7-OH sold as a product.
// Members write "kratom got me off synthetic opioids" and "helps me
// concentrate", so a synthetic DRUG and the verb are not it.
const OTHER_DRUG = String.raw`(?!\s+(?:opioid|opiate|fentanyl|drug|narcotic|cannabinoid|marijuana|thc|pain|medication|heroin))`;
const NOT_KRATOM = new RegExp(
  String.raw`\b(?:semi-?synthetics?\b${OTHER_DRUG}|synthetics?\b${OTHER_DRUG}|(?<!fentanyl\s)analog(?:ue)?s\b|pseudoindoxyl|concentrates\b|concentrated\s+(?:7-?OH|kratom|extracts?|alkaloids?|products?|forms?|versions?)|(?:7-?OH|7-hydroxy(?:mitragynine)?)\s+(?:products?|tablets?|shots?|gumm(?:y|ies)|pills?|chews?|concentrates?)\b)`,
  "i",
);

// Between "kratom" and the verb: the sentence is about a law or a ban, not
// about what kratom is ("the kratom ban covers synthetic analogues").
const INSTRUMENT =
  /\b(?:law|laws|act|bill|bills|legislation|regulations?|rules?|ban|bans|order|statute|policy|KCPA|consumer protection)\b/i;

// Between the verb and the synthetic: a turn in the sentence ("covers the leaf
// but bans synthetic analogues").
const TURN = /\b(?:but|while|whereas|yet|however|bans?|banning|restricts?|prohibits?|schedules?|regulates?|excludes?)\b/i;

// Anywhere in the sentence: it draws the line instead of erasing it.
const CONTRAST =
  /\b(?:not|never|unlike|distinct|separate|different|rather than|as opposed to|versus|vs|instead of|isn['’]t|aren['’]t|wasn['’]t|doesn['’]t|don['’]t|excluding|except|lumps?|lumped|lumping|conflat\w*|mislabel\w*|wrongly|mistakenly|incorrectly|falsely|confus\w*)\b/i;

/** The letter's sentences. A period only ends one when a capital follows. */
function sentences(text: string): string[] {
  return String(text ?? "")
    .split(/(?<=[.!?])\s+(?=["“'‘(]?[A-Z0-9])|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function countsSynthAsKratom(sentence: string): boolean {
  if (CONTRAST.test(sentence)) return false;
  for (const k of sentence.matchAll(/\bkratom\b/gi)) {
    const after = sentence.slice((k.index ?? 0) + k[0].length);
    const verb = INCLUDES.exec(after);
    if (!verb || verb.index > 60) continue;
    if (INSTRUMENT.test(after.slice(0, verb.index))) continue;
    const rest = after.slice(verb.index + verb[0].length);
    const term = NOT_KRATOM.exec(rest);
    if (!term || term.index > 300) continue;
    if (TURN.test(rest.slice(0, term.index))) continue;
    return true;
  }
  return false;
}

/** Sentences that count synthetics or concentrates as kratom, in order. */
export function findSynthAsKratom(text: string): string[] {
  return sentences(text).filter(countsSynthAsKratom);
}

/**
 * The text without those sentences, except ones already in `keep` (the
 * campaign's own wording, which isn't Personalize's to cut).
 */
export function dropSynthAsKratom(text: string, keep = ""): string {
  let out = String(text ?? "");
  for (const s of findSynthAsKratom(out)) {
    if (keep.includes(s)) continue;
    out = out.replace(s, "");
  }
  return out.replace(/[ \t]{2,}/g, " ").replace(/ +\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
