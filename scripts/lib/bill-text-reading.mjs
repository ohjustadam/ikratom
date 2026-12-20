/**
 * What an AI reader is shown of a bill too long to send whole (PJ, 2026-12-19).
 *
 * The readers used to send the first 4,000 to 14,000 characters. Scheduling
 * bills reprint the state's whole drug list, so the one line that matters sits
 * deep in the text: KS HB 2765 adds 7-OH at character 19,056, and our page said
 * the bill "did not incorporate" it. Now the opening is kept and every passage
 * that names kratom or its alkaloids comes with it, however deep it is.
 */

import { isTrackedRelevance } from "./kratom-stance.mjs";

const WORDS = String.raw`kratom|mitragyn|speciosa|pseudoindoxyl|\b7-?\s?OH\b`;

/** How often a text names kratom or one of its alkaloids. */
export function kratomMentions(text) {
  return [...String(text ?? "").matchAll(new RegExp(WORDS, "gi"))].length;
}

// The lengths our fetchers cut a version at (fetch-bill-texts.mjs, older runs,
// enrich-bill-journey.mjs). A text exactly that long has an end we never saw.
const CUT_AT = [60_000, 120_000, 200_000, 400_000];

/** True when we hold a version's whole text, so "never names kratom" is a fact. */
export function isWholeText(text) {
  const n = String(text ?? "").length;
  return n > 400 && !CUT_AT.includes(n);
}

/**
 * At most `cap` characters: the opening, then each passage around a kratom
 * word, with every gap marked. Text under the cap comes back unchanged.
 */
export function billTextForReading(text, cap) {
  const t = String(text ?? "");
  if (t.length <= cap) return t;
  const hits = [...t.matchAll(new RegExp(WORDS, "gi"))].map((m) => m.index);
  const NOTE = 60; // the longest gap note, counted against the cap for each passage
  const room = cap - 200;
  if (hits.length === 0) {
    return `${t.slice(0, room)}\n[... ${t.length - room} more characters, none of which name kratom, mitragynine or 7-OH ...]`;
  }
  // Half for the opening (title, definitions), half shared by the passages.
  const head = Math.floor(room / 2);
  const deep = hits.filter((i) => i >= head);
  if (deep.length === 0) {
    return `${t.slice(0, room)}\n[... ${t.length - room} more characters, none of which name kratom, mitragynine or 7-OH ...]`;
  }
  const around = Math.max(150, Math.min(700, Math.floor((room - head) / deep.length / 2)));
  const spans = [[0, head]];
  let used = head;
  let left = 0;
  for (const i of deep) {
    const last = spans[spans.length - 1];
    const from = Math.max(last[1], i - around);
    const to = Math.min(t.length, i + around);
    if (to <= last[1]) continue; // already inside the last passage
    const joined = from === last[1];
    const cost = to - from + (joined ? 0 : NOTE);
    if (used + cost > room) { left++; continue; }
    if (joined) last[1] = to; else spans.push([from, to]);
    used += cost;
  }
  let out = t.slice(0, spans[0][1]);
  let end = spans[0][1];
  for (const [from, to] of spans.slice(1)) {
    out += `\n[... ${from - end} characters skipped ...]\n${t.slice(from, to)}`;
    end = to;
  }
  if (end < t.length) {
    out += `\n[... ${t.length - end} more characters${left ? `, with ${left} more mentions` : ""} ...]`;
  }
  return out;
}

/**
 * The correction for a bill tagged pro or anti whose own text never names
 * kratom, or null. Needs the whole text of every version we hold and a title
 * that doesn't name it either, so a cut-off or missing text never untags a bill.
 * A tag a person set (confidence 1) is left alone.
 */
export function untagIfNotKratom(bill) {
  if (!isTrackedRelevance(bill.kratom_relevance)) return null;
  if (Number(bill.relevance_confidence ?? 0) >= 1) return null;
  if (kratomMentions(bill.title) > 0) return null;
  const texts = (Array.isArray(bill.bill_text_versions) ? bill.bill_text_versions : [])
    .map((v) => v?.text)
    .filter((t) => typeof t === "string" && t.trim().length > 0);
  if (texts.length === 0 || !texts.every(isWholeText)) return null;
  if (texts.some((t) => kratomMentions(t) > 0)) return null;
  return {
    kratom_relevance: "neutral",
    targets_natural_leaf: false,
    targets_synthetic_only: false,
    advocacy_callout: null,
    // The summary written from the title alone is what claimed kratom.
    ...(kratomMentions(bill.summary_ai) > 0 ? { summary_ai: null } : {}),
  };
}
