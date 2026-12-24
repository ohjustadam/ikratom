/**
 * put-off.mjs: does the agenda itself say its kratom item will be put off?
 *
 * WHY (2026-12-24): Stoddard NH listed "Kratom ban request – Table until next
 * meeting" for December 28. The scan published it, and the next morning's notice
 * would have told every member to turn up for an item nobody was going to hear.
 *
 * Two mistakes to avoid. (1) The same words describe the past: Liberty MO prints
 * "(postpone to December 21, 2026)" one week and "(postponed from December 14,
 * 2026)" the next, and the second one IS being heard. So a date counts only when
 * it is after the meeting's own day. (2) The words may belong to the item next
 * door, so the agenda is first cut into items along its own lines and bullets.
 *
 * When in doubt the answer is null, "being heard". No model. The layouts and
 * wording come from 349 real agendas of 138 places.
 */
import { KRATOM_KEYWORD_RX } from "./kratom-keywords.mjs";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DATE = `(?:(?:${MONTHS.join("|")})[a-z]*\\.?\\s+\\d{1,2}(?:\\s?(?:st|nd|rd|th))?(?:,?\\s+20\\d\\d)?|\\d{1,2}/\\d{1,2}(?:/(?:20)?\\d\\d)?)\\b`;
const VERB = "tabl(?:e|ed|ing)|postpon(?:e|ed|ing|ement)|defer(?:red|ring|ral)?|continu(?:e|ed|ing|ance|ation)|carr(?:y|ied) (?:over|forward)|h(?:o|e)ld over|la(?:y|id) over|mov(?:e|ed)|reschedul(?:e|ed|ing)";
/** "the next regularly scheduled meeting", "a future agenda", "a date uncertain". */
const SOMEDAY = "(?:(?:the|our|its|an?)\\s+)?(?:(?:next|following|future|later|subsequent|upcoming)\\b(?:\\s+[\\w-]+){0,4}?\\s+(?:meetings?|dates?|sessions?|hearings?|agendas?|times?|months?|weeks?|years?)\\b(?!\\s+items?)|(?:date|time|day)\\s+(?:un)?certain\\b|further\\s+notice\\b)";
/** Words that may stand between "to" and a date: "the regular City Council meeting of Tuesday, January 19". */
const TO_DATE = `(?:(?:the|our|its|an?|regular(?:ly)?|special|scheduled|city|town|village|county|council|board|commission(?:ers)?|planning|business|study|work|session|public|hearing|meeting|of|on|(?:mon|tues|wednes|thurs|fri|satur|sun)day,?)\\s+){0,8}(${DATE})`;
const LATER_RX = new RegExp(`\\b(${VERB})\\b([^.;]{0,90}?)\\b(?:to|until|till|(?<=reschedul\\w{1,3}\\s)for)\\s+(?:(${SOMEDAY})|${TO_DATE})`, "gi");
const DATE_RX = new RegExp(DATE, "gi");

/** Said without naming a new day. */
const PLAIN_RX = [
  /\b(?:tabled|postponed|deferred|continued|withdrawn|removed|pulled)\s+(?:at|per|by|upon)\s+(?:the\s+)?(?:request\s+of\s+(?:the\s+)?\w+|applicant|petitioner|sponsor|staff)\b/gi,
  /\bwill\s+not\s+be\s+(?:heard|discussed|considered|taken\s+up|voted\s+on)\s+(?:tonight|today|until\b|(?:at|during)\s+(?:this|tonight['’]s)\s+meeting|this\s+(?:evening|week|month))/gi,
  /\b(?:request\w*|motion|recommend\w*|ask\w*|propos\w*)\W+(?:(?:to|that|this|the|item|be|for|an?)\W+){0,4}(?:(?<!\bfor\W+(?:an?\W+)?)tabled?|postponed?|postponement|defer(?:red|ral)?|continuance|withdrawn?|withdrawal)\b/gi,
  /(?<!\b(?:be|items)\s)\b(?:withdrawn|removed|pulled|stricken|struck)\s+from\s+(?:(?:the|this|tonight['’]s|today['’]s)\s+)?(?!consent)(?:[\w-]+\s+)?agenda\b/gi,
  /(?:[([*–—-]|\.\s)\s*(?:(?:item|application)\s+)?(?:withdrawn|postponed|deferred|pulled|removed)\s*(?:[)\]*.]|$)/gi,
  /\b(?:tabled?|postponed?|deferred)\s+indefinitely\b|\bindefinitely\s+(?:postponed?|tabled?|deferred)\b/gi,
];
/** What is delayed is the law, not the vote: "postpone the effective date to March 1". */
const LAW_RX = /\b(?:effective|enforc\w*|impos\w*|commenc\w*|implement\w*|moratori\w*|sunset\w*|fees?|tax(?:es)?|licens\w*)\b/i;
/** The public will be heard that day, whatever is continued after it. */
const HEARD_RX = /\b(?:open|conduct|take|receive|hear|hold(?!\s+over))\b(?:\W+(?!to\b|request)\w+){0,3}?\W+(?:hearing|comments?|testimony|input)\b/i;
/** Standing text at the foot of an agenda, about no item in particular. */
const ANY_ITEM_RX = /\b(?:any|all|outstanding|remaining|unfinished)\b[^.]{0,40}$/i;

/** "January 11", "Jan. 11, 2027", "1/11" → "2027-01-11", the year nearest the meeting when none is printed. */
function dayNear(raw, ymd) {
  const words = /^([a-z]{3})[a-z]*\.?\s+(\d{1,2})\D*(20\d\d)?/i.exec(raw), digits = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/.exec(raw);
  const m = words ? MONTHS.indexOf(words[1].toLowerCase()) + 1 : Number(digits?.[1]), d = Number(words?.[2] ?? digits?.[2]);
  const printed = words?.[3] ?? digits?.[3], y0 = Number(ymd.slice(0, 4)), gap = m - Number(ymd.slice(5, 7));
  const y = printed ? Number(printed.length === 2 ? `20${printed}` : printed) : gap < -6 ? y0 + 1 : gap > 6 ? y0 - 1 : y0;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * The words that put this one item off, or null.
 * @param {string} item  one agenda item, its remarks included
 * @param {string} ymd   the day of the meeting, "2026-12-28"
 */
export function putOffWords(item, ymd) {
  const s = String(item ?? "").replace(/\s+/g, " ").trim();
  if (HEARD_RX.test(s)) return null;
  const old = (t) => /\bfrom\b/i.test(t) || [...t.matchAll(DATE_RX)].some((d) => dayNear(d[0], ymd) < ymd);
  const rx = new RegExp(LATER_RX);
  for (let m; (m = rx.exec(s));) {
    const [words, verb, gap, someday, date] = m, before = s.slice(Math.max(0, m.index - 60), m.index);
    rx.lastIndex = m.index + verb.length; // "I move to continue … to January 19": when "move" is not it, "continue" may be
    if (LAW_RX.test(gap) || ANY_ITEM_RX.test(before)) continue;
    if (/^mov/i.test(verb) && /\bto\b|(?:\S+\s+){5}/i.test(gap)) continue;            // "move to approve … to January 19"
    if (/^continu/i.test(verb) && /^\s*to\b|\b(?:ban|prohibition)\b/i.test(gap)) continue; // "continue to be …"; the ban goes on, not the item
    if (date && dayNear(date, ymd) <= ymd) continue;                                   // put off TO this meeting
    if (someday && (old(gap) || /\b(?:was|were|been|(?:last|previous|prior) meeting)\W*$/i.test(before))) continue; // "was tabled until the next meeting": this one
    return words.trim();
  }
  for (const plain of PLAIN_RX) for (const m of s.matchAll(plain)) {
    const after = s.slice(m.index + m[0].length, m.index + m[0].length + 50);
    if (!old(after) && !LAW_RX.test(after) && !ANY_ITEM_RX.test(s.slice(Math.max(0, m.index - 60), m.index))) return m[0].replace(/^[^\w]+|[^\w]+$/g, "");
  }
  return null;
}

const BULLETS = "•●▪◦■□∙‣☐☒✔\\uf000-\\uf0ff";
const NUMBER = "\\(?(?:\\d{1,3}(?:\\.\\d{1,3})*[a-z]?|[A-Za-z]|[ivxIVX]{2,6})[.)]";
const LINE_MARK_RX = new RegExp(`^(?:[${BULLETS}*]|o\\s|${NUMBER}\\s|\\d{1,3}[a-z]?\\s+[A-Z]|\\d{1,2}:\\d{2}\\s*[ap]\\.?m)`);
const INLINE_BULLET_RX = new RegExp(`[${BULLETS}]`, "g");
const INLINE_NUMBER_RX = new RegExp(`(?<!\\b(?:${MONTHS.join("|")})[a-z]*\\.?)\\s${NUMBER}(?=\\s)`, "gi");
const LABEL_RX = /^(?:(?:recommended|staff|suggested|proposed|requested)\s+(?:motion|action|recommendation)|action|recommendation|motion|note|status)\b\s*[:–-]/i;
const JOINS_RX = /(?:[,–—&-]|\b(?:of|the|and|or|to|for|in|an?|on|by|with|from|until|till))$/i;
/** Nothing but procedure: no other subject in it, so the line belongs to the item above. */
const NO_SUBJECT_RX = /^(?:\W|\d|the|this|that|be|to|i|we|an?|it|of|on|for|at|by|until|till|from|item|matter|public|hearing|discussion|consideration|first|second|third|final|reading|ordinance|resolution|request|request(?:s|ed)|application|applicant|petitioner|sponsor|staff|motion|move[sd]?|recommend(?:s|ed)?|scheduled|regular(?:ly)?|special|city|town|village|county|council|board|commission(?:ers)?|planning|meetings?|session|agenda|next|following|future|later|date|time|month|week|year|(?:un)?certain|indefinitely|withdrawn|removed|pulled|(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|st|nd|rd|th|tabl(?:e|ed|ing)|postpon\w*|defer\w*|continu\w*|carried|over|forward|held|laid|reschedul\w*)+$/i;
const mark = (line) => line.replace(LINE_MARK_RX, "").trim();

/**
 * The agenda as one line of text, and where each item starts in it. PDFs break
 * long items over several lines, so a new line is a new item only when it is
 * marked as one, or when the line above had room to spare.
 * @returns {{ s: string, starts: number[], lined: boolean }}
 */
export function layOut(text, ymd) {
  const lines = String(text ?? "").split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim());
  const widths = lines.filter(Boolean).map((l) => l.length).sort((a, b) => a - b), full = Math.max(50, 0.7 * (widths[Math.floor(widths.length * 0.9)] ?? 0));
  const lined = widths.length > 5, starts = [0];
  let s = "", prev = "", gap = false;
  for (const line of lines) {
    if (!line) { gap = true; continue; }
    const wrapped = !LINE_MARK_RX.test(line) && (JOINS_RX.test(prev) || /^[a-z(]/.test(line) || (!gap && prev.length >= full));
    const remark = LABEL_RX.test(line) || (NO_SUBJECT_RX.test(mark(line)) && !!putOffWords(mark(line), ymd));
    if (s && !wrapped && !remark) starts.push(s.length + 1);
    s += s ? ` ${line}` : line; prev = line; gap = false;
  }
  for (const rx of lined ? [INLINE_BULLET_RX] : [INLINE_BULLET_RX, INLINE_NUMBER_RX]) for (const m of s.matchAll(rx)) starts.push(m.index);
  return { s, starts: [...new Set(starts)].sort((a, b) => a - b), lined };
}

/** The words that put off the item standing at `at`, or null. Without line breaks only words close by count. */
export function putOffAt({ s, starts, lined }, at, ymd) {
  const from = starts.findLast((i) => i <= at) ?? 0, to = starts.find((i) => i > at) ?? s.length;
  const [back, on] = lined ? [200, 400] : [60, 140];
  return putOffWords(s.slice(Math.max(from, at - back), Math.min(to, at + on)), ymd);
}

/** Every kratom mention between two places in the agenda is put off: the first one's words, else null. */
export function putOffBetween(page, from, to, ymd) {
  const found = [...page.s.slice(from, to).matchAll(new RegExp(KRATOM_KEYWORD_RX.source, "gi"))].map((m) => putOffAt(page, from + m.index, ymd));
  return found.length && found.every(Boolean) ? found[0] : null;
}

/** One note per run about items a town is putting off. @param {{ place:string, on:string, url:string, words:string, live?:boolean }[]} held */
export function putOffNote(held) {
  if (!held.length) return null;
  const live = held.filter((h) => h.live);
  return {
    title: live.length ? `On our calendar, but the town is putting it off: ${live.map((h) => h.place).join("; ")}` : `Kratom put off: ${held.map((h) => h.place).join("; ")}`,
    body: [
      "These agendas list kratom, but say the item will be put off.",
      ...held.map((h) => `${h.place}, meeting of ${h.on}\nThe agenda says: "${h.words}"\n${h.live ? "This meeting is already on our calendar and was left there. Take it off if you agree: https://www.ikratom.org/admin/meetings" : "Not put on the calendar, and no member was told. The next agenda is read as usual."}\n${h.url}`),
    ].join("\n\n"),
  };
}
