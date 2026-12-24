/**
 * alert-writer.mjs: what a news alert may say, and what it is written from.
 *
 * Until 2026-12-24 classify-news-policy ran a minute BEFORE the article was
 * read, so the AI wrote every alert from the headline and filled in the rest
 * (40 of the 40 newest checked). "Meridian Kratom Users Face New 7-OH
 * Restrictions" was published as an ordinance adopted by Meridian, Indiana; the
 * article is about a truck driver in Meridian, Idaho, and reports no ordinance.
 * Keene's age limit on 7-OH was published as a rule on natural leaf that "does
 * not address" 7-OH.
 *
 * Three rules follow, all pure and tested (tests/alert-writer.test.ts):
 *   1. An alert is written from the article text. A story we have not read yet
 *      waits for the next run (readState).
 *   2. If the article can never be read, the alert says so and claims nothing
 *      beyond the headline (headlineOnlyBody).
 *   3. The AI's text is checked in code against the article (groundSummary):
 *      no claim about what a rule leaves out, no "natural leaf" and no 7-OH
 *      unless the article has it. Every name and number must be in the source
 *      (unsupportedFacts): with the article in front of it the AI still named
 *      the wrong House speaker and the wrong year for Rhode Island.
 */
import { namedStates } from "./news-state.mjs";
import { STATE_NAMES } from "./us-states.mjs";
import { findFalseClaims } from "./federal-scheduling.mjs";

/** Characters of article the writer sees: about 1,200 tokens, inside every free provider's cap. */
export const ARTICLE_CHARS = 5000;
/** Shorter than this is a caption or a paywall stub, not an article. */
export const MIN_ARTICLE_CHARS = 200;
/** An unread story waits this long, or this many failed reads, before it goes out headline-only. */
export const WAIT_HOURS = 5;
export const WAIT_ATTEMPTS = 2;

const paras = (paragraphs) => (Array.isArray(paragraphs) ? paragraphs : []).map((p) => String(p ?? "").trim()).filter(Boolean);

// A bot check, a cookie notice or a page of other headlines gets saved as the
// "article" too. Read as one, a real ban became "not an event" (Edmonds,
// 2026-12). A page that never names kratom is not the article.
const KRATOM_WORD = /kratom|mitragyn|\b7[\s\u2010-\u2015-]?OH\b|7[\s\u2010-\u2015-]?hydroxy/i;

/** The article as the writer sees it: whole paragraphs, up to `cap` characters. "" when there is no real text. */
export function articleText(paragraphs, cap = ARTICLE_CHARS) {
  const all = paras(paragraphs);
  if (all.join(" ").length < MIN_ARTICLE_CHARS) return "";
  let out = "";
  for (const p of all) {
    if (out && out.length + p.length + 1 > cap) break;
    out += (out ? "\n" : "") + p;
  }
  out = out.slice(0, cap);
  return KRATOM_WORD.test(out) ? out : "";
}

/**
 * "read": write the alert from the article. "wait": not read yet, leave the
 * story unclassified for the next run. "headline": it will not be read.
 * @param {{ body_paragraphs?: unknown, body_extracted_at?: string | null, body_extract_attempts?: number | null, scraped_at?: string | null }} item
 * @param {number} [now]
 * @returns {"read" | "wait" | "headline"}
 */
export function readState(item, now = Date.now()) {
  if (articleText(item.body_paragraphs)) return "read";
  if (item.body_extracted_at) return "headline"; // the reader finished and found no text
  if ((item.body_extract_attempts ?? 0) >= WAIT_ATTEMPTS) return "headline";
  const since = Date.parse(item.scraped_at ?? "");
  if (!Number.isFinite(since)) return "headline";
  return now - since < WAIT_HOURS * 3_600_000 ? "wait" : "headline";
}

/** Added to the system prompt. */
export const GROUNDING_RULES = `WRITE ONLY WHAT THE ARTICLE SAYS:
  - Every fact in "summary" must be in the article text you are given. Do not add, guess or explain.
  - Name the products exactly as the article does. If it only says "kratom", write "kratom". Write "natural leaf", "synthetic" or "7-OH" only where the article does.
  - Never say what a rule does NOT cover, address or mention unless the article says so itself.
  - Say who acted, what they decided and when it takes effect, if the article gives it. If a date is not given, leave it out.
  - A personal story, a health feature or a list of tips is NOT a policy event, even when its headline sounds like one. The article must report an official act or a scheduled one.
  - If you are given only a headline, set "summary" to null.`;

/** The classifier's system prompt. The caller adds the federal scheduling facts. */
export const ALERT_SYSTEM = `You are a kratom-policy news analyst. Classify ONE news article and return strict JSON.

CRITICAL — REFUSE TO SPECULATE:
The article MUST be about kratom, mitragynine, 7-OH, "gas station drugs/heroin/opioids",
or tianeptine (commonly bundled with kratom in ordinances) DIRECTLY. If the title
and summary make no mention of these substances:
  - Set is_policy_event: false
  - Set confidence: 0.00
  - Do NOT invent kratom angles like "could potentially impact kratom vendors"
    or "may affect kratom retailers"
  - Do NOT write speculative summaries projecting kratom relevance onto
    unrelated topics (tobacco licensing, abortion rulings, drone regulations,
    real-estate news, etc.)
This is a CATCH-ALL refusal — if you can't quote a kratom-related phrase from
the article inputs, return is_policy_event: false.

You're looking for ACTIONABLE policy events advocates need to know about NOW:
  - city/county/town ordinances (introduced, voted, passed)
  - state legislation moving (committee, floor, signed/vetoed)
  - state Board of Pharmacy scheduling proposals
  - state Attorney General enforcement actions / cease-and-desist
  - federal FDA/DEA actions on kratom or 7-OH
  - court rulings on kratom-related cases
  - significant industry self-regulation announcements

NOT actionable (return is_policy_event: false):
  - General "kratom is dangerous" public-health editorials with no event
  - Product recalls of single brands (unless they trigger broader action)
  - Personal-injury lawsuits without policy implications
  - Articles about kratom culture / use trends with no policy hook
  - Reposts of news older than 14 days
  - Articles that don't directly mention kratom or its relatives by name
  - Articles where the kratom connection would require speculation to construct

Return JSON with EXACT fields:

{
  "is_policy_event": boolean,
  "confidence": 0.00 to 1.00,
  "kind": "city_ordinance" | "state_bill" | "bop_action" | "ag_enforcement" | "court_ruling" | "fda_action" | "dea_action" | "industry_news" | "other",
  "severity": "critical" | "alert" | "watch" | "routine",
  "locality": "FED" | "ALL" | "<two-letter state code> — use a state code ONLY if the article EXPLICITLY names that state. If the state is not stated in the article text, use \"ALL\". NEVER infer a state from a city or town name.",
  "specific_locality": "string (city/county) or null",
  "summary": "2-3 sentences in plain English, only facts from the article text, products named exactly as the article names them. null if you were given only a headline.",
  "advocate_action": "1 sentence — what should advocates do? null if no action.",
  "occurs_at": "YYYY-MM-DD if there's a future hearing/vote date, otherwise null"
}

severity guide:
  - "critical": vote or hearing in next 7 days where comment/attendance still possible
  - "alert": recent decision (last 14 days) or upcoming event > 7 days out
  - "watch": ongoing context, monitoring-worthy but no specific action
  - "routine": general news, no urgency

${GROUNDING_RULES}

Return ONLY the JSON. No prose, no markdown fences.`;

/** What the writer is given for one story. */
export function alertPrompt(item, article) {
  return `Title: ${item.title ?? "(none)"}\n` +
    `Source: ${item.source_name ?? "(unknown)"}\n` +
    `State scope: ${item.state ?? "(unknown)"}\n` +
    `Published: ${item.published_at ?? "(unknown)"}\n` +
    (item.summary ? `Summary: ${item.summary}\n` : "") +
    (article ? `Article text:\n${article}` : "Article text: (could not be read; you have only the headline)");
}

// "does not address", "doesn't mention", "without covering" ...
const SCOPE_VERB = "(?:address|mention|cover|affect|apply|include|specify|specif|target|name|restrict|distinguish|extend)";
const LEAVES_OUT = new RegExp(`\\b(?:does|do|did|would|will)(?:n['’]t| not)\\s+(?:\\w+ly\\s+)?${SCOPE_VERB}|\\bwithout\\s+(?:${SCOPE_VERB})`, "i");
const ARTICLE_LEAVES_OUT = new RegExp(`${LEAVES_OUT.source}|\\bexempt|\\bexclud|\\bexcept(?:ion)?\\b|\\bremains? legal\\b|\\bstill legal\\b|\\bnot (?:part of|subject to|included|covered|affected)`, "i");
const LEAF_WORD = /\b(?:leaf|leaves|natural(?:ly)?|botanical|organic|unprocessed|plain)\b/i;
const LEAF_KRATOM = /\b(?:all forms of )?(?:natural|plain|raw|botanical)(?:[-\s]leaf)?\s+kratom(?:\s+leaf)?\b|\bkratom leaf\b/gi;
const SEVEN_OH = /7[-‑–\s]?OH\b|7[-‑–\s]?hydroxy|hydroxymitragynine|synthetic|semi-synthetic|enriched/i;

// "The federal government classified kratom as Schedule 1": wrong unless it is
// about the concentrates. findFalseClaims leaves the bare word "kratom" alone.
const PLACED = /schedule (?:i|1|one)\b/i, FEDERAL = /\bfederal|\bDEA\b|Drug Enforcement|Justice Department/i;
const NOT_WRONG = /synthetic|7.?OH\b|hydroxy|concentrat|compound|derivativ|alkaloid|product|some forms|threshold|\bnot\b|n['\u2019]t\b|would|could|should|propos|urg|call(?:s|ed|ing)? (?:for|on)|\bban all/i;
const wrongOnKratom = (article) => article.split(/\n|(?<=[.!?])\s+/).some((x) => /\bkratom\b/i.test(x) && PLACED.test(x) && FEDERAL.test(x) && !NOT_WRONG.test(x));
const FEDERAL_NOTE = /\bper (?:the )?(?:Federal Register|verified federal)|Federal Register (?:indicates|shows|lists)|^The article accurately reflects/i;

/**
 * Keep only what the article supports. Returns "" when nothing survives.
 * @param {{ summary?: string | null, title?: string | null, article: string, facts?: any }} x
 * @returns {string}
 */
export function groundSummary({ summary, title, article, facts }) {
  const source = `${title ?? ""}\n${article}`;
  const text = String(summary ?? "").trim();
  if (!text || text.toLowerCase() === "null") return "";
  // The "per the Federal Register it is not" note answers an article that got the
  // federal status wrong. The AI also added it to city bans and correct articles.
  const noteNeeded = facts ? findFalseClaims(article, facts).length > 0 || wrongOnKratom(article) : true;
  const kept = splitSentences(text).filter((s) => {
    if (FEDERAL_NOTE.test(s) && !noteNeeded) return false;
    if (LEAVES_OUT.test(s) && !ARTICLE_LEAVES_OUT.test(article)) return false;
    if (SEVEN_OH.test(s) && !SEVEN_OH.test(source)) return false;
    return true;
  });
  let out = kept.join(" ");
  if (!LEAF_WORD.test(source)) out = out.replace(LEAF_KRATOM, (m) => (/^[A-Z]/.test(m) ? "Kratom" : "kratom"));
  return out.trim();
}

// Spelled out in the summary, shortened in the article ("Gov.", "DEA", "Dec.").
const SHORT_FORMS = {
  governor: /\bgov/i, senator: /\bsen(?:ator|s)?\b/i, representative: /\brep(?:resentative|s)?\b/i, attorney: /\battorney|\bAG\b/i, general: /\bgeneral\b|\bAG\b/i,
  drug: /\bdrug|\bDEA\b|\bFDA\b/i, enforcement: /\benforce|\bDEA\b/i, administration: /\badministration|\bDEA\b|\bFDA\b/i, food: /\bfood|\bFDA\b/i,
  department: /\bdep(?:artmen)?t/i, justice: /\bjustice|\bDOJ\b/i, county: /\bcounty|\bco\./i, saint: /\bst\./i,
};
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
// Ours, not the article's: the federal correction the prompt asks for, and plain capitalised words.
const ALWAYS_OK = new Set(["federal", "register", "schedule", "kratom", "mitragynine", "the", "this", "that", "a", "an", "in", "on", "it", "its", "local", "state", "residents"]);
const NUMBER_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, sixty: 60, ninety: 90 };
const plain = (t) => String(t ?? "").normalize("NFKC").replace(/[\u2010-\u2015]/g, "-").replace(/[\u2018\u2019]/g, "'");
const numbersIn = (t) => new Set([
  ...[...t.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => m[0].replace(/,/g, "").replace(/\.0+$/, "")),
  ...Object.entries(NUMBER_WORDS).filter(([w]) => new RegExp(`\\b${w}\\b`, "i").test(t)).map(([, n]) => String(n)),
]);

/**
 * Names and numbers in the text that the headline and article don't have.
 * @param {{ summary: string, title?: string | null, article: string, publishedAt?: string | null, state?: string | null }} x
 * @returns {string[]}
 */
export function unsupportedFacts({ summary, title, article, publishedAt, state }) {
  const source = plain(`${title ?? ""}\n${article}`);
  const low = source.toLowerCase();
  const nums = numbersIn(source);
  const pub = new Date(publishedAt ?? NaN);
  if (!Number.isNaN(pub.getTime())) { nums.add(String(pub.getUTCFullYear())); if (pub.getUTCMonth() >= 10) nums.add(String(pub.getUTCFullYear() + 1)); }
  const states = new Set([...namedStates(source), ...(state ? [state] : [])]);
  const stateWords = new Set([...states].flatMap((st) => (STATE_NAMES[st] ?? "").toLowerCase().split(" ")));
  const bad = new Set();
  for (const raw of splitSentences(summary)) {
    if (/Federal Register/i.test(raw)) continue;
    const sentence = plain(raw).replace(/\b7[-\s]?(?:OH\b|hydroxy\w*)/gi, " ").replace(/\b(?:MGM|HB|SB|HR)[-\s]?\d+\b/gi, (m) => (low.includes(m.toLowerCase()) || low.includes(m.toLowerCase().replace(/[-\s]/, " ")) || low.includes(m.toLowerCase().replace(/[-\s]/, "-")) ? " " : m));
    for (const n of sentence.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
      const v = n[0].replace(/,/g, "").replace(/\.0+$/, "");
      if (v && !nums.has(v)) bad.add(n[0]);
    }
    const words = [...sentence.matchAll(/[A-Z][a-zA-Z]{2,}/g)];
    for (const w of words) {
      if (w.index === sentence.search(/\S/)) continue; // first word of the sentence
      const k = w[0].toLowerCase();
      if (ALWAYS_OK.has(k) || stateWords.has(k) || low.includes(k.replace(/s$/, ""))) continue;
      if (SHORT_FORMS[k]?.test(source)) continue;
      if (MONTHS.includes(k) && low.includes(k.slice(0, 3))) continue;
      bad.add(w[0]);
    }
  }
  return [...bad];
}

const splitSentences = (t) => String(t ?? "").trim().split(/(?<=[a-z0-9)”"'’%]{2}[.!?])\s+(?=[A-Z"“‘'0-9])/).filter(Boolean);

/**
 * The summary that may be published, or "" when none can be. A summary with a
 * name or number the article lacks is asked for once more; what is still
 * unsupported is dropped, and a summary that loses its first sentence is not used.
 * @param {{ result: any, item: any, article: string, ask?: (prompt: string) => Promise<any>, facts?: any }} x
 * @returns {Promise<string>}
 */
export async function groundedSummary({ result, item, article, ask, facts: federal }) {
  const facts = (summary) => unsupportedFacts({ summary, title: item.title, article, publishedAt: item.published_at, state: item.state });
  const check = (r) => { const text = groundSummary({ summary: r?.summary, title: item.title, article, facts: federal }); return { text, bad: text ? facts(text) : [] }; };
  let best = check(result);
  if (best.bad.length && ask) {
    try {
      const again = check(await ask(`${alertPrompt(item, article)}\n\nYour last summary used these, which are NOT in the article: ${best.bad.join(", ")}. Answer again, using only names, titles, dates and numbers the article gives.`));
      if (again.text && again.bad.length < best.bad.length) best = again;
    } catch { /* keep the first answer; the check below still applies */ }
  }
  if (!best.bad.length) return best.text;
  const all = splitSentences(best.text);
  const kept = all.filter((s) => !facts(s).length);
  return kept[0] === all[0] ? kept.join(" ") : "";
}

/** Advice is ours, so only its names and numbers are checked. */
export function groundedAdvice({ advice, item, article }) {
  const a = String(advice ?? "").trim();
  if (!a || a.toLowerCase() === "null") return null;
  return unsupportedFacts({ summary: a, title: item.title, article, publishedAt: item.published_at, state: item.state }).length ? null : a;
}

/** The place, only if the headline or the article names it. "Meridian, IN" is checked as "Meridian". */
export function groundPlace({ place, title, article }) {
  const p = String(place ?? "").trim();
  if (!p || p.toLowerCase() === "null") return null;
  const bare = p.replace(/,\s*[A-Za-z. ]+$/, "").trim().toLowerCase();
  if (bare.length < 3) return null;
  return `${title ?? ""}\n${article}`.toLowerCase().includes(bare) ? p : null;
}

/** The whole alert text for a story we could not read. */
export function headlineOnlyBody(source) {
  return `We could not read this article, so we only have its headline. Open the source for the details.\n\n**Source:** ${source ?? "(unknown)"}`;
}

/** The alert text for a story we read. Null when nothing the AI wrote holds up. */
export function alertBody({ summary, advocateAction, place, source }) {
  if (!summary) return null;
  return `${summary}\n\n**Source:** ${source ?? "(unknown)"}${advocateAction ? `\n\n**Advocate action:** ${advocateAction}` : ""}${place ? `\n**Locality:** ${place}` : ""}`;
}

/** The first paragraphs, where a story names its place; later ones name other states in passing. */
export function placeText(paragraphs, n = 3) {
  return paras(paragraphs).slice(0, n).join(" ").slice(0, 1500);
}
