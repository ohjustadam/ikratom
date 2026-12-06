/**
 * The installed app's one box (owner ask 2026-12-04): the same box searches
 * iKratom or shares a link, so the member never picks a mode. This decides
 * which one a piece of text is. Pure, no I/O.
 *
 * - A web address anywhere in the text is a link. Share sheets often paste
 *   "Headline https://…", so the first http(s) address wins.
 * - A bare domain with no spaces ("kratomnews.org/story") is a link too,
 *   given https://.
 * - Anything else is a search, cut to the 80 characters /search reads.
 */
export type OneBoxInput =
  | { kind: "empty" }
  | { kind: "link"; url: string }
  | { kind: "search"; query: string };

export const SEARCH_MAX = 80;

const URL_IN_TEXT = /https?:\/\/[^\s<>"']+/i;
// host.tld with an optional path; the TLD is letters only, so "HB.1784",
// "U.S." and "7-OH" stay searches.
const BARE_DOMAIN = /^(?:www\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,24}(?::\d{2,5})?(?:[/?#]\S*)?$/i;

export function readOneBox(raw: string): OneBoxInput {
  const s = raw.trim();
  if (!s) return { kind: "empty" };
  const inText = URL_IN_TEXT.exec(s);
  if (inText) return { kind: "link", url: inText[0].replace(/[).,;!?]+$/, "") };
  if (!/\s/.test(s) && BARE_DOMAIN.test(s)) return { kind: "link", url: `https://${s}` };
  return { kind: "search", query: s.replace(/\s+/g, " ").slice(0, SEARCH_MAX) };
}

export function searchHref(query: string): string {
  return `/search?q=${encodeURIComponent(query)}`;
}
