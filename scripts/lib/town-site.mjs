/**
 * Read ANY town or county website for a kratom item, when the place uses no
 * agenda system we know (lib/open-agendas.mjs).
 *
 * There are about 25,000 local governments and no list of what is on their
 * agendas. Reading them all is neither possible nor polite, so this reader is
 * only pointed at the few places that have already lit up (lib/hot-places.mjs):
 * a pending vote, a story, a neighbor that just voted. For those it walks the
 * place's own site the way a person would: home page, the links that say
 * agendas, meetings or notices, then the documents dated around now.
 *
 * It says who it is, obeys robots.txt, waits between requests, opens a handful
 * of pages, and never tries to get past a site that refuses it.
 *
 * Everything here is pure except `walkSite`, which takes its fetcher.
 */
import { KRATOM_KEYWORD_RX } from "./kratom-keywords.mjs";

export const AGENT_TOKEN = "ikratom";
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad = (n) => String(n).padStart(2, "0");

/**
 * What robots.txt asks of us. The group naming us wins over "*"; inside a group
 * the longest matching rule wins, and Allow wins a tie (RFC 9309).
 * @returns {{ allow: (path:string)=>boolean, delay: number }} delay in ms
 */
export function robotsRules(txt, agent = AGENT_TOKEN) {
  const groups = [];
  let cur = null, open = false;
  for (const raw of String(txt ?? "").split(/\r?\n/)) {
    const m = /^\s*(user-agent|allow|disallow|crawl-delay)\s*:\s*([^#]*)/i.exec(raw);
    if (!m) continue;
    const field = m[1].toLowerCase(), value = m[2].trim();
    if (field === "user-agent") {
      if (!open) { cur = { agents: [], rules: [], delay: 0 }; groups.push(cur); open = true; }
      cur.agents.push(value.toLowerCase());
    } else if (cur) {
      open = false;
      if (field === "crawl-delay") cur.delay = (Number(value) || 0) * 1000;
      else if (value) cur.rules.push({ allow: field === "allow", value });
    }
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== "*" && a && agent.includes(a)));
  const used = mine.length ? mine : groups.filter((g) => g.agents.includes("*"));
  const rules = used.flatMap((g) => g.rules).map((r) => {
    const end = r.value.endsWith("$"), body = (end ? r.value.slice(0, -1) : r.value).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
    return { allow: r.allow, size: r.value.length, rx: new RegExp(`^${body}${end ? "$" : ""}`) };
  });
  return {
    delay: Math.max(0, ...used.map((g) => g.delay)),
    allow: (path) => {
      let best = null;
      for (const r of rules) if (r.rx.test(path) && (!best || r.size > best.size || (r.size === best.size && r.allow))) best = r;
      return best ? best.allow : true;
    },
  };
}

/** The day a document is about, from its link text or address; null when none is printed or two disagree. */
export function linkDate(text, href = "") {
  const read = (s) => {
    const found = new Set();
    const add = (y, m, d) => { const yy = Number(y) < 100 ? 2000 + Number(y) : Number(y); if (yy >= 2020 && yy <= 2035 && m >= 1 && m <= 12 && d >= 1 && d <= 31) found.add(`${yy}-${pad(m)}-${pad(d)}`); };
    for (const m of s.matchAll(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?[\s_-]+(\d{1,2})(?:st|nd|rd|th)?,?[\s_-]+(20\d\d)\b/gi)) add(m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, Number(m[2]));
    for (const m of s.matchAll(/(?<!\d)(20\d\d)[-_./](\d{1,2})[-_./](\d{1,2})(?!\d)/g)) add(m[1], Number(m[2]), Number(m[3]));
    for (const m of s.matchAll(/(?<!\d)(\d{1,2})[-_./](\d{1,2})[-_./](20\d\d|\d\d)(?!\d)/g)) add(m[3], Number(m[1]), Number(m[2]));
    if (!found.size) for (const m of s.matchAll(/(?<!\d)(\d{2})(\d{2})(20\d\d)(?!\d)/g)) add(m[3], Number(m[1]), Number(m[2]));
    if (!found.size) for (const m of s.matchAll(/(?<!\d)(20\d\d)(\d{2})(\d{2})(?!\d)/g)) add(m[1], Number(m[2]), Number(m[3]));
    return found;
  };
  let decoded = String(href);
  try { decoded = decodeURIComponent(decoded); } catch { /* keep as printed */ }
  // The address often carries an upload folder ("/2026/12/"), so the words win.
  for (const s of [String(text ?? ""), decoded.split("/").slice(-2).join(" ")]) {
    const f = read(s);
    if (f.size === 1) return [...f][0];
    if (f.size > 1) return null;
  }
  return null;
}

const WORTH = [
  [/\bkratom\b|7-?oh\b/i, 9], [/\bagendas?\b/i, 6], [/\bpublic (hearing|notice)s?\b|\blegal notices?\b/i, 5],
  [/\b(city|town|village|county) (council|commission|board)\b|\bboard of (commissioners|supervisors|health|trustees|aldermen)\b|\bselect ?board\b|\bcommissioners?\b/i, 4],
  [/\bmeetings?\b|\bpackets?\b/i, 4], [/\bordinances?\b/i, 2], [/\bminutes\b/i, 1], [/\bcalendar\b|\bgovernment\b|\bnews\b|\bclerk\b/i, 1],
];
const SKIP_RX = /\b(jobs?|careers?|employment|parks?|recreation|library|utility|utilities|billing|pay|login|sign in|subscribe|tourism|visit|zoning map|permits?|police|fire|sheriff|cemetery|airport|golf|school|rfp|bids?|budget|archives?|facebook|twitter|instagram|youtube)\b/i;
/** How promising a link looks to someone hunting for the next council agenda. */
export function linkScore(text, href) {
  const words = `${text} ${String(href).replace(/[-_/.%]+/g, " ")}`;
  const s = WORTH.reduce((n, [rx, w]) => n + (rx.test(words) ? w : 0), 0);
  return SKIP_RX.test(String(text)) && !/agenda|kratom/i.test(words) ? s - 5 : s;
}

const DOC_RX = /\.(?:pdf|docx?)(?:$|[?#])|download_?file|\/download\/|\/UploadFiles\/Docs\/|\/DocumentCenter\/View\/|\/ViewFile\/|showpublisheddocument|showdocument|\/ImageRepository\/Document|\/media\/\d+|\/files\/|getfile|\/AgendaCenter\/ViewFile/i;
export const isDocument = (href) => DOC_RX.test(href);

const MEDIA_RX = /\.(?:mp3|m4a|wav|wma|mp4|m4v|mov|avi|wmv|webm|jpe?g|png|gif|webp|svg|zip|ics)$/i; // recordings and pictures: big, and never an agenda we can read

const plain = (h) => h.replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
/** Links of a page: absolute address, visible words, and the words before it in its table row or list item. */
export function linksOf(html, pageUrl) {
  const out = new Map(), page = String(html ?? "");
  // Revize sites (many small towns) set <base>, and a link read without it is a 404.
  let base = pageUrl;
  try { base = new URL(/<base\b[^>]*?href\s*=\s*["']([^"']+)["']/i.exec(page)?.[1] ?? "", pageUrl).href; } catch { /* keep the page's own address */ }
  for (const m of page.matchAll(/<a\b[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = (m[1] ?? m[2] ?? "").replace(/&amp;/g, "&").trim();
    if (!href || /^(#|mailto:|tel:|javascript:|data:)/i.test(href)) continue;
    let u; try { u = new URL(href, base); } catch { continue; }
    if (!/^https?:$/.test(u.protocol) || MEDIA_RX.test(u.pathname)) continue;
    u.hash = "";
    const text = plain(`${m[3]} ${/\b(?:aria-label|title)\s*=\s*"([^"]*)"/i.exec(m[0])?.[1] ?? ""}`);
    // "December 14, 2026 | Agenda | Minutes": the day sits in another cell of the row.
    const before = page.slice(Math.max(0, m.index - 1500), m.index), row = Math.max(before.lastIndexOf("<tr"), before.lastIndexOf("<li"));
    const near = row >= 0 && !/<\/(?:tr|table|ul|ol)>/i.test(before.slice(row)) ? plain(before.slice(row)).slice(0, 300) : "";
    const had = out.get(u.href);
    if (!had || had.text.length < text.length) out.set(u.href, { text, near });
  }
  return [...out].map(([url, v]) => ({ url, ...v }));
}

const site = (host) => host.toLowerCase().replace(/^www\./, "");
/** The same site, or a store the town's own page links to for its files. */
const sameSite = (host, home) => site(host) === site(home) || site(host).endsWith(`.${site(home)}`);
const FILE_HOSTS = /(?:^|\.)(?:cloudfront\.net|amazonaws\.com|blob\.core\.(?:windows|usgovcloudapi)\.net|municodemeetings\.com|revize\.com|civiclive\.com|evogov\.com|squarespace\.com|wixstatic\.com|cms\d*\.revize\.com|filesusr\.com|govaccess\.org|municipalone\.com|egovlink\.com|townweb\.com|civicweb\.net|novusagenda\.com|iqm2\.com|escribemeetings\.com|cdn-website\.com|qscendcms\.com)$/i;
/** Older addresses of the same town ("ci.missoula.mt.us"), followed only from a link that says agenda. */
const OFFICIAL = /\.(?:gov|us)$/i;

/** One page has many addresses: "/Agendas/", "/agendas", "?month=12". */
export const pageKey = (u) => { const x = new URL(u); return `${site(x.host)}${x.pathname.toLowerCase().replace(/\/+$/, "")}?${[...x.searchParams].filter(([k]) => !/^(month|year|day|caltype|view|print|sort|lang|oc_lang|lang_update)$/i.test(k)).map((p) => p.join("=")).join("&").toLowerCase()}`; };

const CLOSED = "User-agent: *\nDisallow: /";
const PAUSE_MS = 700, PATIENCE_MS = 30_000;
/**
 * Walk one site. `get(url)` returns { fail } or { url, type, body }, and `read(res)`
 * its text, as fetchDoc and docText do. `pages` are web pages that name kratom;
 * `agendas` counts the dated agendas read, as files or as pages.
 * @returns {{ status: "ok"|"refused"|"no-agendas", why?: string, agendas: number, visited: string[], docs: {url,date,text,label}[], pages: {url,date,text,label}[], latest: string|null, unread: number }}
 */
export async function walkSite(home, { get, read, from, until, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), maxPages = 12, maxDocs = 8, stop = () => false }) {
  const out = { status: "ok", visited: [], docs: [], pages: [], agendas: 0, latest: null, unread: 0 };
  const robots = new Map();
  const rulesFor = async (u) => {
    const { origin } = new URL(u);
    if (!robots.has(origin)) {
      // No such file means no rules. A server that cannot say gets left alone. (Asking for HTML here
      // made CivicWeb answer 406, which read as "no rules" on a site closed to every script.)
      const r = await get(`${origin}/robots.txt`, "text/plain,*/*;q=0.8");
      robots.set(origin, robotsRules(r.fail ? (/^http-4(?:04|10)$/.test(r.fail) ? "" : CLOSED) : /html/i.test(r.type ?? "") ? "" : r.body.toString("utf8")));
    }
    return robots.get(origin);
  };
  // A site that wants minutes between pages is not for us.
  const mayRead = async (u) => { const r = await rulesFor(u), x = new URL(u); return r.allow(x.pathname + x.search) && r.delay <= PATIENCE_MS; };
  // Ask first, then keep the pause the site wants.
  const open = async (u) => {
    if (!(await mayRead(u))) return { fail: "robots" };
    await sleep(Math.max(PAUSE_MS, (await rulesFor(u)).delay));
    return get(u);
  };
  const inWindow = (d) => d && d >= from && d <= until;
  const readDoc = async (res, d) => {
    const text = await read(res);
    if (text.trim().length > 40) { out.docs.push({ url: d.url, date: d.date, label: d.text, text }); out.agendas++; } else out.unread++;
  };

  const seen = new Set(), queue = [{ url: home, text: "", score: 99, depth: 0 }], documents = new Map();
  let root = new URL(home).host;
  // Enough files in hand: read those rather than more of the site.
  while (queue.length && out.visited.length < maxPages && documents.size < maxDocs * 2 && !(out.visited.length >= 6 && documents.size >= 3) && !stop()) {
    queue.sort((a, b) => b.score - a.score || a.depth - b.depth);
    const next = queue.shift();
    if (seen.has(pageKey(next.url))) continue;
    seen.add(pageKey(next.url));
    const res = await open(next.url);
    if (res.fail) { if (!next.depth) return { ...out, status: "refused", why: res.fail }; continue; }
    out.visited.push(res.url);
    seen.add(pageKey(res.url));
    if (!next.depth) root = new URL(res.url).host; // the address may forward to the real one
    if (!/html/i.test(res.type)) { if (inWindow(next.date) && out.docs.length < maxDocs) await readDoc(res, next); continue; } // a file behind a plain address
    const html = res.body.toString("utf8"), text = next.depth ? await read(res) : "";
    if (inWindow(next.date) && /\bagendas?\b|\bcall to order\b|\bpublic hearing\b/i.test(text)) out.agendas++;
    if (KRATOM_KEYWORD_RX.test(text)) out.pages.push({ url: res.url, date: next.date ?? null, text, label: next.text });
    for (const l of linksOf(html, res.url)) {
      const host = new URL(l.url).host;
      if (seen.has(pageKey(l.url)) || !(sameSite(host, root) || FILE_HOSTS.test(host) || (OFFICIAL.test(host) && linkScore(l.text, "") >= 6))) continue;
      const date = linkDate(l.text, l.url) ?? linkDate(l.near), score = linkScore(l.text, l.url);
      if ((isDocument(l.url) || score > 0 || inWindow(date)) && !(await mayRead(l.url))) continue; // CivicWeb portals close to every script
      if (date && date <= until && (!out.latest || date > out.latest) && (isDocument(l.url) || score >= 4)) out.latest = date;
      if (isDocument(l.url)) {
        const hot = KRATOM_KEYWORD_RX.test(`${l.text} ${l.url}`);
        if (hot || inWindow(date)) documents.set(l.url, { ...l, date, score: score + (hot ? 20 : 0) + (/\bminutes\b/i.test(l.text) ? -3 : 0) });
      } else if (next.depth < 3 && (score >= 4 || (next.depth === 0 && score > 0) || inWindow(date))) {
        queue.push({ ...l, date, score: score + (inWindow(date) ? 3 : 0) - next.depth, depth: next.depth + 1 });
      }
    }
  }
  const pick = [...documents.values()].sort((a, b) => b.score - a.score || String(b.date).localeCompare(String(a.date))).slice(0, maxDocs);
  for (const d of pick) {
    if (stop()) break;
    const res = await open(d.url);
    if (!res.fail) await readDoc(res, d);
  }
  if (!out.latest) out.status = "no-agendas";
  return out;
}

/* ---------- is this document really the next agenda of this place? ---------- */

const BODY_RX = /\b(?:(?:city|town|village|borough|county|common|joint|metro|township|parish)\s+(?:council|commission(?:ers)?|board|legislature|supervisors)(?!\s+(?:chambers?|members?|room))|board\s+of\s+(?:county\s+|city\s+)?(?:commissioners|supervisors|health|aldermen|trustees|selectmen)|board\s+of\s+mayor\s+and\s+aldermen|select\s?board|commissioners?\s+court|fiscal\s+court|quorum\s+court|police\s+jury|planning(?:\s+(?:and|&)\s+zoning)?\s+commission|public\s+safety\s+committee|(?:mayor\s+and\s+)?council)\b/i;
/** Which body meets, from the link and the head of the document; null when neither says. */
export function bodyOf(label, text) {
  const read = (s) => BODY_RX.exec(s.replace(/\b(county|city|town|village)(?= board of\b)/gi, "")); // "Dawson County Board of Commissioners"
  const m = read(String(label ?? "").replace(/[-_]+/g, " ")) ?? read(String(text ?? "").replace(/\s+/g, " ").slice(0, 1500));
  return m ? m[0].toLowerCase().replace(/\s+/g, " ").replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\b(Of|And)\b/g, (w) => w.toLowerCase()) : null;
}

const bareName = (place) => String(place).replace(/,\s*[A-Z]{2}$/, "").replace(/^(?:city|town|village|borough|township|county) of /i, "").replace(/ (?:county|parish|city|town|village|borough|township)$/i, "").trim();
const flat = (s) => String(s ?? "").toLowerCase().replace(/\bsaint\b/g, "st").replace(/[^a-z0-9]+/g, " ");
export const namesPlace = (text, place) => ` ${flat(text)} `.includes(` ${flat(bareName(place)).trim()} `);

/** Does the document print this day anywhere near its top? */
export function printsDay(text, ymd) {
  const [y, m, d] = String(ymd).split("-").map(Number), s = String(text ?? "").replace(/\s+/g, " ").slice(0, 6000);
  const word = new RegExp(`\\b${MONTHS[m - 1]}[a-z]*\\.?\\s*0?${d}(?:st|nd|rd|th)?\\b(?!\\s*,?\\s*(?!${y})20\\d\\d)`, "i");
  return word.test(s) || new RegExp(`(?<!\\d)0?${m}[-/.]0?${d}[-/.](?:${y}|${y % 100})(?!\\d)`).test(s);
}

/**
 * A stranger's file is not a clerk's calendar entry, so before a meeting may go
 * out without a person looking, the document itself must name the place, print
 * the day, say which body meets, and read like an agenda or a hearing notice.
 * @returns {string|null} what is missing, or null when all of it is there
 */
export function agendaDoubt(text, { place, date, body }) {
  const head = String(text ?? "").replace(/\s+/g, " ").slice(0, 3000);
  if (/\bminutes\b/i.test(head.slice(0, 400)) && !/\bagenda\b/i.test(head.slice(0, 400))) return "these are minutes";
  if (!/\bagenda\b|\bpublic hearing\b|\bnotice of\b|\border of business\b|\bcall(?:ed)? to order\b/i.test(head)) return "it does not read like an agenda";
  if (!namesPlace(head, place)) return "it does not name the place";
  if (!printsDay(text, date)) return "it does not print the meeting day";
  return body ? null : "it does not say which body meets";
}

/**
 * The official website of a place on Wikidata, for towns not on the .gov list.
 * @param {(url:string)=>Promise<any>} json fetches and parses, null on failure
 */
export async function wikidataSite(place, stateName, json) {
  const name = String(place).replace(/,\s*[A-Z]{2}$/, ""), api = "https://www.wikidata.org/w/api.php?format=json&";
  const found = await json(`${api}action=wbsearchentities&language=en&type=item&limit=20&search=${encodeURIComponent(name)}`);
  const kind = / (county|parish)$/i.test(name) ? "county|parish" : "city|town|village|borough|township|municipality|county seat";
  const hit = (found?.search ?? []).filter((x) => flat(String(x.label).replace(/,.*$/, "")).trim() === flat(name).trim() && new RegExp(`\\b(?:${kind})\\b.*\\b${stateName}\\b`, "i").test(x.description ?? ""));
  if (hit.length !== 1) return null; // two towns of one name in a state: do not guess
  const claims = (await json(`${api}action=wbgetclaims&property=P856&entity=${hit[0].id}`))?.claims?.P856 ?? [];
  const url = (claims.find((c) => c.rank === "preferred") ?? claims.filter((c) => c.rank !== "deprecated").at(-1))?.mainsnak?.datavalue?.value;
  try { return url ? new URL(url).host : null; } catch { return null; }
}
