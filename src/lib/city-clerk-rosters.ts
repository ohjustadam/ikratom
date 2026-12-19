/**
 * city-clerk-rosters.ts — New York City's and Chicago's council rosters, read
 * from the clerk's own system for the LIVE local-reps lookup.
 *
 * webapi.legistar.com and every <city>.legistar.com site have refused our
 * scripts since ~2026-10-24. These two cities publish the same record on their
 * own domains and accept our named client (checked 2026-12-19). Don't add a
 * city here by sending a browser's user agent.
 *
 * Mirror of the roster half of scripts/lib/{insite-pages,chicago-clerk,
 * clerk-readers}.mjs: the Next app never imports a scripts/*.mjs file.
 * tests/clerk-readers.test.ts feeds both copies the same pages.
 */
import type { SuggestedOfficial } from "@/lib/ai/suggest-officials";

const UA = "iKratom Civic Data (contact@ikratom.org)";
const NYC = "https://legistar.council.nyc.gov/";
const CHICAGO_API = "https://api.chicityclerkelms.chicago.gov";
// The member is waiting: past this, return the roster without the remaining
// addresses. The daily sync fills them in.
const CONTACTS_DEADLINE_MS = 8_000;
const EMAIL_RX = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

export type ClerkCity = "nyc" | "chicago";
export type ClerkMember = {
  name: string;
  detailUrl?: string | null;
  district: string | null;
  title: string | null;
  start?: string | null;
  end: string | null;
  email?: string | null;
  phone?: string | null;
  website: string | null;
  party?: string | null;
};

/** Which clerk system, if either, covers this place. */
export function clerkCityFor(state: string, locality: string): ClerkCity | null {
  const place = locality.trim().toLowerCase().replace(/,\s*[a-z]{2}$/, "").replace(/\s+/g, " ");
  if (state.toUpperCase() === "NY" && (place === "new york" || place === "new york city")) return "nyc";
  if (state.toUpperCase() === "IL" && place === "chicago") return "chicago";
  return null;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘" };
const decodeEntities = (s: string) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, e: string) => {
  if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? all;
  const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
});
const textOf = (html: string | undefined) => decodeEntities((html ?? "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

function usDate(s: string): string | null {
  const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(s);
  return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : null;
}

function linkIn(html: string | undefined, suffix: string, base: string): string | null {
  for (const [tag] of (html ?? "").matchAll(/<a\b[^>]*>/gi)) {
    if (!new RegExp(`\\bid="[^"]*_${suffix}"`).test(tag)) continue;
    const href = /\bhref="([^"]*)"/i.exec(tag)?.[1];
    if (!href || href === "#") return null;
    try { return new URL(decodeEntities(href), base).href; } catch { return null; }
  }
  return null;
}

function parseGrid(page: string, gridId: string): { rows: Record<string, string>[]; counts: number[] } | null {
  const start = page.search(new RegExp(`<table\\b[^>]*\\bid="[^"]*_${gridId}_ctl00"`));
  if (start < 0) return null;
  const bodies = [...page.matchAll(new RegExp(`<tr\\b[^>]*\\bid="[^"]*_${gridId}_ctl00__\\d+"[^>]*>([\\s\\S]*?)</tr>`, "gi"))].map((m) => m[1]);
  const headEnd = bodies.length ? page.search(new RegExp(`<tr\\b[^>]*\\bid="[^"]*_${gridId}_ctl00__0"`)) : page.length;
  const headers = [...page.slice(start, headEnd).matchAll(/<th\b[^>]*class="rgHeader[^"]*"[^>]*>([\s\S]*?)<\/th>/gi)].map((m) => textOf(m[1]));
  const rows = bodies.map((b) => {
    const row: Record<string, string> = {};
    [...b.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].forEach((c, i) => { if (headers[i]) row[headers[i]] = c[1]; });
    return row;
  });
  return { rows, counts: [...page.matchAll(/>\s*(\d+) records?\s*</gi)].map((m) => Number(m[1])) };
}

export function findDepartmentUrl(html: string, name: string, base: string): string | null {
  const row = parseGrid(html, "gridMain")?.rows.find((r) => textOf(r["Department Name"]).toLowerCase() === name.toLowerCase());
  return row ? linkIn(row["Department Name"], "hypBody", base) : null;
}

export function parseMembers(html: string, base: string): { members: ClerkMember[]; complete: boolean } | null {
  const grid = parseGrid(html, "gridPeople");
  if (!grid) return null;
  const members = grid.rows.map((r) => ({
    name: textOf(r["Person Name"]),
    detailUrl: linkIn(r["Person Name"], "hypPerson", base),
    district: /(\d+)\s*$/.exec(textOf(r["District"]))?.[1].replace(/^0+(?=\d)/, "") ?? null,
    title: textOf(r["Title"]).replace(/^The\s+/i, "") || null, // "The Speaker"
    start: usDate(textOf(r["Start Date"])),
    end: usDate(textOf(r["End Date"])),
    website: linkIn(r["Web Site"], "hypWebSite", base),
    party: textOf(r["Political Party"]) || null,
  })).filter((m) => m.name);
  return { members, complete: grid.rows.length > 0 && grid.counts.includes(grid.rows.length) };
}

export function parsePersonEmail(html: string): string | null {
  const m = /<a\b[^>]*\bid="[^"]*_hypEmail"[^>]*\bhref="mailto:([^"?]+)/i.exec(html);
  const email = m ? decodeEntities(m[1]).trim() : "";
  return EMAIL_RX.test(email) ? email : null;
}

type ChicagoMember = {
  displayName: string; ward?: string; memberType?: string; email?: string; phone?: string; phone2?: string;
  site?: string; startDate?: string | null; endDate?: string | null; isActive?: boolean;
};

export function chicagoMembers(body: { members?: ChicagoMember[] } | null | undefined, today: string): ClerkMember[] {
  const day = (d: string | null | undefined) => (d ? d.slice(0, 10) : null);
  return (body?.members ?? [])
    .filter((m) => m.isActive === true && /^\d+$/.test(m.ward ?? "")
      && (!m.startDate || day(m.startDate)! <= today) && (!m.endDate || day(m.endDate)! >= today))
    .map((m) => ({
      name: m.displayName,
      district: String(Number(m.ward)),
      title: !m.memberType || m.memberType === "Member" ? "Alderperson" : m.memberType,
      end: day(m.endDate),
      email: EMAIL_RX.test((m.email ?? "").trim()) ? (m.email ?? "").trim() : null,
      phone: (m.phone || m.phone2 || "").trim() || null,
      website: /^https?:\/\/[^\s@]+$/i.test(m.site ?? "") ? m.site! : null,
    }));
}

/** "Lee, Nicole T." → "Nicole T. Lee"; a suffix stays last. Mirror of readingOrderName. */
export function readingOrder(full: string): string {
  const s = full.trim().replace(/\s+/g, " ");
  const p = s.split(/\s*,\s*/).filter(Boolean);
  const suffix = (x: string) => /^(jr|sr|ii|iii|iv|v|phd|md|esq)$/i.test(x.replace(/\./g, ""));
  if (p.length === 2 && !suffix(p[1])) return `${p[1]} ${p[0]}`;
  if (p.length === 3 && !suffix(p[1]) && suffix(p[2])) return `${p[1]} ${p[0]}, ${p[2]}`;
  return s;
}

async function getText(url: string, timeoutMs = 15_000): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`clerk site ${res.status}`);
  return res.text();
}

async function nycMembers(today: string): Promise<ClerkMember[]> {
  const url = findDepartmentUrl(await getText(`${NYC}Departments.aspx`), "City Council", NYC);
  const parsed = url ? parseMembers(await getText(url), NYC) : null;
  // A page that doesn't show every row would read as "everyone else left office".
  if (!parsed?.complete) return [];
  const sitting = parsed.members.filter((m) => (!m.start || m.start <= today) && (!m.end || m.end >= today));
  const stopAt = Date.now() + CONTACTS_DEADLINE_MS;
  const queue = [...sitting];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let m = queue.shift(); m && Date.now() < stopAt; m = queue.shift()) {
      try { m.email = m.detailUrl ? parsePersonEmail(await getText(m.detailUrl, 6_000)) : null; } catch { /* address is best-effort */ }
    }
  }));
  return sitting.map((m) => ({ ...m, party: m.party === "Democrat" ? "Democratic" : m.party }));
}

async function chicagoCouncil(today: string): Promise<ClerkMember[]> {
  const url = `${CHICAGO_API}/body?filter=${encodeURIComponent("body eq 'City Council'")}`;
  const json = JSON.parse(await getText(url)) as { data?: { body?: string; members?: ChicagoMember[] }[] };
  return chicagoMembers(json.data?.find((b) => b.body === "City Council"), today);
}

const SYSTEMS = {
  nyc: { label: "NYC Council Legistar", rosterUrl: `${NYC}People.aspx`, read: nycMembers },
  chicago: { label: "Chicago City Clerk eLMS", rosterUrl: "https://chicityclerkelms.chicago.gov/Legislative-Members/", read: chicagoCouncil },
} as const;

/** The sitting council, or [] when the clerk's site can't be read in full. */
export async function fetchClerkCityRoster(city: ClerkCity): Promise<SuggestedOfficial[]> {
  const { label, rosterUrl, read } = SYSTEMS[city];
  const today = new Date().toISOString().slice(0, 10);
  let members: ClerkMember[];
  try { members = await read(today); } catch { return []; }
  return members
    .filter((m) => /\S\s+\S/.test(m.name) && !/\bvacan(t|cy)\b/i.test(m.name))
    .map((m) => ({
      full_name: readingOrder(m.name),
      role: "city_council",
      title: m.title ?? "Council Member",
      district: m.district,
      email: m.email ?? null,
      phone: m.phone ?? null,
      website: m.website,
      party: m.party ?? null,
      source_note: `${label} (official City Council roster), retrieved ${today}`,
      term_end_date: m.end,
      source_url: rosterUrl,
      source_kind: "legistar", // the shared flag for "the clerk's own record, already verified"
    }));
}
