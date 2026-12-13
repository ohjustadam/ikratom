import "server-only";

/**
 * Read local officials off ONE page an admin pasted (2026-12-12).
 *
 * The in-site "AI suggest" only knows Legistar cities; everywhere else it said
 * "use Add by hand", and the cloud batch keeps failing the same towns (a bot
 * wall, the wrong town's site, a page it couldn't parse). An admin usually
 * has the right page open already, so they paste its link and this reads it.
 *
 * Precision over recall, like the batch extractor (scripts/lib/officials-extract.mjs):
 *   - the page must say it belongs to the locality (its own heading or host);
 *   - every name must appear on the page, and an email or phone only counts
 *     when the page shows it (models invent plausible ones);
 *   - fetches are static-checked against private addresses at every redirect.
 * Public officials' data, not members': any free provider in the pool may read it.
 */

import { publicJson } from "@/lib/ai/public-lane";
import { isSafePublicUrl } from "@/lib/url-safety";
import type { SuggestedOfficial } from "@/lib/ai/suggest-officials";

const TIMEOUT_MS = 12_000;
const MAX_BYTES = 2_000_000;
const MAX_CHARS = 14_000;
const UA = "Mozilla/5.0 (compatible; iKratomBot/1.0; +https://www.ikratom.org)";

export type PageRead =
  | { ok: true; officials: SuggestedOfficial[]; url: string; host: string }
  | { ok: false; error: string };

const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'" };

/** Page HTML → readable text (one block per line) plus every mailto: address on it. */
export function pageToText(html: string): { text: string; emails: string[] } {
  const emails = [...html.matchAll(/mailto:([^"'?>\s]+@[^"'?>\s]+)/gi)].map((m) => decodeURIComponent(m[1]).toLowerCase());
  const text = html
    .replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(br|\/p|\/li|\/tr|\/h\d|\/div|\/td|\/th|\/dt|\/dd)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#?\w+);/g, (m, e: string) => ENTITIES[e.toLowerCase()] ?? (e.startsWith("#") ? String.fromCharCode(Number(e.slice(1)) || 32) : m))
    .split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
  return { text, emails: [...new Set(emails)] };
}

const ROSTER_WORDS = /\b(commissioner|council\s?(?:member|man|woman)?|mayor|alder(?:man|woman|person)|trustee|supervisor|select(?:man|woman|board)|board of|district \d|ward \d|at[- ]large|chair(?:man|woman|person)?)\b/i;

/** The part of a long page most likely to hold the roster. */
export function rosterWindow(text: string, max = MAX_CHARS): string {
  if (text.length <= max) return text;
  const m = ROSTER_WORDS.exec(text);
  const start = m ? Math.max(0, m.index - 1500) : 0;
  return text.slice(start, start + max);
}

const squash = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");
const bare = (place: string) =>
  place.toLowerCase().replace(/,\s*[a-z]{2}$/i, "").replace(/\b(county|parish|borough|village|township|city|town|of)\b/g, " ").replace(/\s+/g, " ").trim();

/** Every real word of the name (2+ letters, no suffix) appears in the page text. */
export function nameOnPage(name: string, pageText: string): boolean {
  const page = squash(pageText);
  const words = name.split(/[\s,]+/).map(squash).filter((w) => w.length >= 2 && !/^(jr|sr|ii|iii|iv|dr|mr|mrs|ms)$/.test(w));
  return words.length >= 2 && words.every((w) => page.includes(w));
}

const SEAT_WORDS = /(bcc|board|chair|vicechair|mayor|council|commission(?:er)?|district|ward|seat|supervisor|select(?:board|man|woman)?|alder(?:man|woman|person)?|trustee|president|member|office|info|contact|\d)/g;

/**
 * An address the page shows can still belong to someone else: a new
 * commissioner listed next to the seat's old address (bccschwab@ for Mark
 * Splonskowski, Burleigh County, 2026-12-12). Keep it when its name part has
 * one of the person's names, or no one's name at all (chair@, district3@).
 */
export function emailFitsPerson(email: string, name: string): boolean {
  const local = squash(email.split("@")[0] ?? "");
  const names = name.split(/[\s,.-]+/).map(squash).filter((w) => w.length >= 3);
  if (names.some((n) => local.includes(n))) return true;
  return local.replace(SEAT_WORDS, "").length <= 2;
}

function roleFor(title: string | null, level: "municipal" | "county"): SuggestedOfficial["role"] {
  const t = (title ?? "").toLowerCase();
  if (/\bmayor\b/.test(t) && !/vice|deputy|pro tem/.test(t)) return "mayor";
  if (/county (executive|judge|mayor)|parish president|borough president/.test(t)) return "county_executive";
  if (/school|education/.test(t)) return "school_board";
  if (level === "county") return "county_commissioner";
  return "city_council";
}

const NOT_GOVERNING = /\b(clerk|treasurer|assessor|sheriff|coroner|auditor|recorder|attorney|manager|administrator|director|secretary|staff|engineer|judge of probate)\b/i;

type Raw = { full_name?: unknown; title?: unknown; district?: unknown; email?: unknown; phone?: unknown };

async function fetchHtml(start: string): Promise<{ html: string; url: string } | { error: string }> {
  let url = start;
  for (let hop = 0; hop < 4; hop++) {
    const safe = isSafePublicUrl(url);
    if (!safe.ok) return { error: `That link can't be read: ${safe.reason}` };
    let res: Response;
    try {
      res = await fetch(safe.url.toString(), {
        redirect: "manual",
        headers: { "User-Agent": UA, Accept: "text/html,text/plain;q=0.9,*/*;q=0.5" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      const err = e as Error & { cause?: { code?: string; message?: string } };
      if (err.name === "TimeoutError") return { error: "That page took too long to answer. Try again, or use “Add by hand”." };
      // A site that hangs up on an automated reader without a word is blocking it.
      if (err.cause?.code === "UND_ERR_SOCKET" || /other side closed|ECONNRESET/i.test(err.cause?.message ?? "")) {
        return { error: "That site blocks automated reading. Open it yourself and use “Add by hand”." };
      }
      return { error: "Couldn't reach that page. Check the link." };
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      url = new URL(res.headers.get("location")!, safe.url).toString();
      continue;
    }
    if ([401, 403, 429, 503].includes(res.status)) return { error: "That site blocks automated reading. Open it yourself and use “Add by hand”." };
    if (!res.ok) return { error: `That page answered ${res.status}. Check the link.` };
    const type = res.headers.get("content-type") ?? "";
    if (type && !/html|text\/plain|xml/.test(type)) return { error: "That link isn't a web page (a PDF or file). Link the page that lists the officials." };
    const reader = res.body?.getReader();
    if (!reader) return { error: "That page was empty." };
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (size < MAX_BYTES) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      size += value.byteLength;
    }
    reader.cancel().catch(() => {});
    const html = new TextDecoder().decode(Buffer.concat(chunks));
    if (/just a moment|cf-browser-verification|attention required|access denied|captcha/i.test(html.slice(0, 4000)) && html.length < 40_000) {
      return { error: "That site blocks automated reading. Open it yourself and use “Add by hand”." };
    }
    return { html, url: safe.url.toString() };
  }
  return { error: "That link redirects too many times." };
}

export async function readOfficialsFromPage(input: {
  url: string; locality: string; state: string; level: "municipal" | "county";
}): Promise<PageRead> {
  const t0 = Date.now();
  const got = await fetchHtml(input.url.trim());
  if ("error" in got) return { ok: false, error: got.error };
  const host = new URL(got.url).hostname.replace(/^www\./, "");
  const { text, emails } = pageToText(got.html);
  if (text.length < 80) return { ok: false, error: "That page has almost no text (it may load its list with JavaScript). Use “Add by hand”." };

  const place = `${input.locality.replace(/,\s*[A-Z]{2}$/, "")}, ${input.state}`;
  // Public data, so the broad free pool (public-lane.ts), never the members' model.
  const out = await publicJson({
    systemPrompt:
      `You read one web page and list the CURRENT elected members of the governing body of ${place} (${input.level === "county" ? "the county commission or board" : "the city or town council"}), including the mayor. ` +
      "Only people the page itself names as current members. Not staff, clerks, managers, candidates, former members, or other governments. " +
      'Reply with ONLY JSON: {"page_jurisdiction":"<the government this page belongs to, as the page names it>","officials":[{"full_name":"","title":"","district":null,"email":null,"phone":null}]}. ' +
      "Use null when the page does not show a value. Never guess an email or phone.",
    userPrompt: `PAGE: ${got.url}\n\n${rosterWindow(text)}${emails.length ? `\n\nEMAIL LINKS ON THE PAGE: ${emails.slice(0, 60).join(", ")}` : ""}`,
    maxTokens: 2500,
    deadlineMs: Math.max(5_000, 24_000 - (Date.now() - t0)),
  });
  if (!out || typeof out.parsed !== "object" || !out.parsed) return { ok: false, error: "The free AI didn't answer in time. Try again in a minute." };
  const parsed = out.parsed as { page_jurisdiction?: unknown; officials?: unknown };

  // The page must belong to this place: its own heading, or a host that carries its name.
  const want = bare(input.locality);
  const claimed = String(parsed.page_jurisdiction ?? "");
  if (want.length >= 3 && !bare(claimed).includes(want) && !squash(host).includes(squash(want))) {
    return { ok: false, error: `That page looks like it belongs to “${claimed || host}”, not ${place}. Check the link.` };
  }

  const pageLower = text.toLowerCase();
  const digits = text.replace(/\D/g, "");
  const seen = new Set<string>();
  const officials: SuggestedOfficial[] = [];
  for (const o of (Array.isArray(parsed.officials) ? parsed.officials : []) as Raw[]) {
    const name = typeof o.full_name === "string" ? o.full_name.replace(/^(commissioner|council\s?member|councilman|councilwoman|mayor|alderman|alderwoman|trustee|supervisor|selectman|selectwoman)\.?\s+/i, "").trim() : "";
    const title = typeof o.title === "string" && o.title.trim() ? o.title.trim().slice(0, 120) : null;
    if (name.length < 5 || !/\s/.test(name) || !nameOnPage(name, text) || seen.has(name.toLowerCase())) continue;
    if (title && NOT_GOVERNING.test(title) && !/mayor|council|commission|trustee|supervisor|select/i.test(title)) continue;
    seen.add(name.toLowerCase());
    const email = typeof o.email === "string" && /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(o.email.trim())
      && (emails.includes(o.email.trim().toLowerCase()) || pageLower.includes(o.email.trim().toLowerCase()))
      && emailFitsPerson(o.email.trim(), name) ? o.email.trim().toLowerCase() : null;
    const phoneDigits = typeof o.phone === "string" ? o.phone.replace(/\D/g, "").slice(-10) : "";
    officials.push({
      full_name: name.slice(0, 120),
      role: roleFor(title, input.level),
      title,
      district: typeof o.district === "string" && o.district.trim() ? o.district.trim().slice(0, 60) : null,
      email,
      phone: phoneDigits.length === 10 && digits.includes(phoneDigits) ? (o.phone as string).trim().slice(0, 30) : null,
      website: got.url,
      party: null,
      term_end_date: null,
      source_url: got.url,
      source_note: `Read from ${host} (link pasted by an admin), ${new Date().toISOString().slice(0, 10)}`,
      source_kind: "search",
    });
  }
  if (!officials.length) return { ok: false, error: "No current officials found on that page. Link the page that lists the council or commission members." };
  return { ok: true, officials, url: got.url, host };
}
