/**
 * Is this article the same news event as an item we already published?
 *
 * WHY: the headline check (sameStoryHeadline in story-dedupe.mjs) only catches
 * copies that keep the wording. Outlets rewrite: in the week of 2026-12-07 one
 * DEA order became ~40 published items ("Trump officials issue a ban...", "DEA
 * bans concentrated kratom compound...", "Feds assign Schedule I..."), and one
 * Everett council proposal became 12, filed under six states. A word-overlap
 * rule loose enough to join those would also join two different towns' bans,
 * so the classifier asks the free AI pool instead, once, only when it is about
 * to create a new item.
 *
 * Pure helpers; the classifier does the call. A failed or unclear answer means
 * "new event", which is what happened before this check existed.
 */

import { titleTokens } from "./story-dedupe.mjs";

/** How many recent items the AI is shown (~1.5k tokens). */
export const SAME_EVENT_CANDIDATES = 40;

export const SAME_EVENT_SYSTEM = `You keep a kratom policy news feed free of repeats.
You get one new article and a numbered list of items already published.
Answer whether the new article reports the SAME news event as one listed item:
the same agency order or rule, the same council or commission vote or meeting,
the same bill action, the same lawsuit, the same arrest or raid, the same
official announcement. Different outlets and different wording do not make a
new event.
These ARE new events, so answer null: a later step in the same matter (a vote
after a hearing, a law or rule taking effect after it was announced, a court
ruling in a known case), the same kind of action in a different city, county or
state, and a statement or reaction from an organization not already listed.
An item framed around one state's angle on a national action ("what it means
for Virginia") matches only an article with that same angle.
Examples:
- Listed "Everett weighs kratom ban"; new "City of Everett considering ban on kratom products": same.
- Listed "Arnold council to consider kratom restrictions"; new "Arnold bans synthetic kratom": null (the vote is a new step).
- Listed "DEA temporarily schedules 7-OH"; new "Trump officials ban synthetic kratom, spare the plant": same.
- Listed "DEA order: what it means for Virginia shops"; new "DEA cracks down on potent kratom products": null.
When unsure, answer null.
Reply with JSON only: {"same": <item number or null>, "why": "<under 15 words>"}`;

// A headline that reports an outcome is a new step after one that reported a
// proposal, whatever the AI says: "Arnold bans synthetic kratom" must not be
// filed under "Arnold City Council to consider new restrictions" (replay, 2026-12-15).
const OUTCOME = /\b(bans|banned|outlaws|outlawed|passes|passed|approves|approved|adopts|adopted|signs|signed|enacts|enacted|votes?|voted|takes effect|took effect|in effect|now illegal|charged|charges|arrested|sues|sued|rules|ruled|rejects|rejected|blocks|blocked|drops|dropped|repeals|repealed|kills|killed|fails|failed)\b/i;
const PROPOSAL = /\b(considers?|considering|consider|weighs?|weighing|eyes?|eyeing|to discuss|discuss(es)?|discussing|proposes?|proposed|proposal|could|may|might|plans?|planning|looks? to|looking at|seeks?|seeking|pushes?|push for|calls? for|urges?|hearing|introduces?|introduced|to vote|will vote|slated|set to|ahead of)\b/i;

/** True when the new headline reports an outcome and the published one only a proposal. */
export function isLaterStep(newTitle, publishedTitle) {
  const n = String(newTitle ?? ""), p = String(publishedTitle ?? "");
  return OUTCOME.test(n) && PROPOSAL.test(p) && !OUTCOME.test(p);
}

/**
 * The items worth showing the AI, oldest first: those sharing the most words
 * with the new article, newest first on a tie. A busy week publishes 150 items,
 * so "the newest 40" would drop the item a late rewrite repeats.
 * @template {{title: string}} T
 * @param {T[]} alerts  oldest first
 * @param {string} text  the new article's headline and summary
 * @returns {T[]}
 */
export function sameEventCandidates(alerts, text, limit = SAME_EVENT_CANDIDATES) {
  const words = new Set(titleTokens(String(text ?? "")));
  return alerts
    .map((a, i) => ({ a, i, score: a?.title ? titleTokens(a.title).filter((w) => words.has(w)).length : -1 }))
    .filter((c) => c.score >= 0)
    .sort((x, y) => y.score - x.score || y.i - x.i)
    .slice(0, limit)
    .sort((x, y) => x.i - y.i)
    .map((c) => c.a);
}

/**
 * @param {{title?: string|null, source_name?: string|null}} item
 * @param {{summary?: string|null, specific_locality?: string|null}|null} result  the classifier's answer
 * @param {{title: string, locality?: string|null}[]} candidates
 */
export function buildSameEventPrompt(item, result, candidates) {
  const lines = candidates.map((c, i) => `${i + 1}. [${c.locality ?? "?"}] ${String(c.title).replace(/\s+/g, " ").slice(0, 140)}`);
  const about = [
    `Headline: ${String(item.title ?? "").replace(/\s+/g, " ").slice(0, 200)}`,
    item.source_name ? `Outlet: ${item.source_name}` : null,
    result?.specific_locality ? `Place: ${result.specific_locality}` : null,
    result?.summary ? `Summary: ${String(result.summary).replace(/\s+/g, " ").slice(0, 500)}` : null,
  ].filter(Boolean).join("\n");
  return `NEW ARTICLE\n${about}\n\nALREADY PUBLISHED\n${lines.join("\n")}`;
}

/**
 * The candidate the AI named, or null for anything that is not a clear number in
 * range, or when the new headline is a later step than the one it named.
 * @template T
 * @param {unknown} parsed
 * @param {T[]} candidates
 * @param {string|null} [newTitle]
 * @returns {T|null}
 */
export function pickSameEvent(parsed, candidates, newTitle = null) {
  const hit = readSameEvent(parsed, candidates);
  if (!hit || (newTitle && isLaterStep(newTitle, /** @type {{title?: string}} */ (hit).title))) return null;
  return hit;
}

/** @template T @param {unknown} parsed @param {T[]} candidates @returns {T|null} */
function readSameEvent(parsed, candidates) {
  if (!parsed || typeof parsed !== "object") return null;
  const raw = /** @type {{same?: unknown}} */ (parsed).same;
  if (raw === null || raw === undefined || raw === "" || raw === false) return null;
  const n = typeof raw === "number" ? raw : /^\s*\d+\s*$/.test(String(raw)) ? Number(raw) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > candidates.length) return null;
  return candidates[n - 1];
}
