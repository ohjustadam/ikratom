/**
 * official-contact-word.mjs: what a member's own official page says about a
 * contact detail that openstates/people wants to replace.
 *
 * Why (2026-12-22): the held contacts batch would have undone 27 addresses the
 * chambers' own lists had corrected the same day, and dropped ".web" from 30
 * Florida senators whose pages print it. The office itself outranks a
 * volunteer copy of it: a value the office prints is never replaced.
 *
 * Pure text rules; the caller does the fetching.
 */
import { extractEmails } from "./roster-emails.mjs";
import { indexTokens, nameOnPage, pageTokens, pastSession, yearsIn } from "./official-roster.mjs";
import { normalise } from "./legislator-contacts.mjs";

/** Sites we never read: Nevada's legislature and Ballotpedia (owner rule). */
export const OFF_LIMITS = /(^|\.)(state\.nv\.us|nv\.gov|ballotpedia\.org)$/i;
/** Government, legislature and caucus sites. Wikipedia, LinkedIn and campaign sites are not the office. */
const OFFICE = /\.(gov|us)$|legis|senate|house|assembly|caucus/i;
const NOT_A_PROFILE = /disclosure|billsintro|memberbills|billstatus|\.(pdf|csv|jpe?g|png)$|^ftp:/i;

/** A page of the chamber they no longer sit in still opens, and prints the old contacts. */
const OTHER_CHAMBER = { state_senate: /house|representatives|assembly/i, state_house: /senat/i };

/** The member's own pages among openstates' links, newest first, at most `max`. */
export function ownPages(links, role, year, max = 3) {
  const out = [];
  for (const raw of links ?? []) {
    let u; try { u = new URL(raw); } catch { continue; }
    if (!/^https?:$/.test(u.protocol) || !OFFICE.test(u.hostname) || OFF_LIMITS.test(u.hostname)) continue;
    if (NOT_A_PROFILE.test(u.href) || pastSession(u.href, year)) continue;
    if (OTHER_CHAMBER[role]?.test(u.href.replace(/statehouse/gi, ""))) continue;
    if (!out.includes(u.href)) out.push(u.href);
  }
  const newest = (h) => Math.max(0, ...yearsIn(h, year));
  // A link with no year in it is the standing page, so it goes first.
  return out.sort((a, b) => (newest(b) || 9999) - (newest(a) || 9999)).slice(0, max);
}

/** The room in an address: "Room 101-G, …" -> "101-G". Null when it names none. */
export const roomOf = (address) => /\b(?:room|rm\.?|suite|ste\.?)\s*#?\s*([a-z]{0,2}-?\d[a-z0-9.-]*)/i.exec(String(address ?? ""))?.[1] ?? null;
const bare = (room) => room.toLowerCase().replace(/-/g, "").replace(/\.$/, "");

/** One page, read once for every question asked of it. */
export function readPage(html) {
  const s = String(html ?? "");
  const text = s.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/gi, " ")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;|&#xa0;/gi, " ").replace(/\s+/g, " ").toLowerCase();
  const phones = new Set([...`${text} ${[...s.matchAll(/tel:([^"'>]+)/gi)].map((m) => m[1]).join(" ; ")}`
    .matchAll(/\(?\b(\d{3})\)?[\s.\-/]*(\d{3})[\s.-]*(\d{4})\b/g)].map((m) => m[1] + m[2] + m[3]));
  // "Room 2207", "Rm. 101-G", "Office: 246", "2207 Minnesota Senate Building", "352 Main Capitol".
  const rooms = new Set();
  for (const m of text.matchAll(/\b(?:room|rm\.?|suite|ste\.?|office)\s*(?:number|no\.?|#|:)?\s*:?\s*([a-z]{0,2}-?\d[a-z0-9.-]*)/g)) rooms.add(bare(m[1]));
  for (const m of text.matchAll(/\b([a-z]?\d{2,4}-?[a-z]{0,2}),? (?:[a-z]+ ){0,2}(?:senate|house|capitol|legislative) (?:office )?(?:building|bldg|annex)|\b([a-z]?\d{1,4}-?[a-z]?),? (?:main capitol|east wing|irvis|ryan office|north office|south office)/g)) rooms.add(bare(m[1] ?? m[2]));
  return { emails: extractEmails(s), phones, rooms, names: indexTokens(pageTokens(s)) };
}

const prints = (page, field, value) => {
  if (field === "email") return page.emails.has(normalise("email", value));
  if (field === "phone") return page.phones.has(normalise("phone", value));
  const room = roomOf(value);
  return !!room && page.rooms.has(bare(room));
};

/**
 * What the page says about one proposed replacement.
 * @param {{ field: string, from: string, to: string }} change
 * @param {ReturnType<typeof readPage>} page
 * @returns {"ours"|"theirs"|"neither"}  "ours" wins when it prints both
 */
export function officialWord(change, page) {
  if (prints(page, change.field, change.from)) return "ours";
  return prints(page, change.field, change.to) ? "theirs" : "neither";
}

/** Is this page about this member? A stale link can open a successor's page. */
export const isAbout = (page, name) => nameOnPage(name, page.names, { loose: true });
