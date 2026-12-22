/**
 * open-agendas.mjs: read council agendas from three systems that publish them
 * openly, with no key: CivicPlus AgendaCenter (the city's own site), CivicClerk
 * and PrimeGov. No model anywhere: date, body, hour and agenda text come from the
 * clerk's own records.
 *
 * WHY (2026-12-21): 25 places had passed a kratom ban since May and we read none
 * of their agendas; the scans covered big cities on Legistar and Granicus, while
 * the bans happen in smaller ones. 9 of the 20 we checked publish on one of these
 * three.
 *
 * Each reader has the shape scan-legistar-tenants.mjs uses: meetings() lists
 * events, items() returns the kratom passages of one event's agenda. We send our
 * own name with every request and keep to each site's crawl delay.
 */
import { createRequire } from "node:module";
import { KRATOM_KEYWORD_RX } from "./kratom-keywords.mjs";
import { kratomExcerpts } from "./legistar-events.mjs";
import { classifyItemContext, extractDateCandidates } from "./meeting-discover.mjs";

export const CLIENT_NAME = "iKratom Civic Data (contact@ikratom.org)";
/** CivicPlus sites ask for 10 s between requests in robots.txt. */
export const PAUSE = Object.freeze({ civicplus: 10_000, civicclerk: 700, primegov: 700 });
/** Some clerks post one packet with every attachment (Corinth TX: over 25 MB). */
const MAX_BYTES = 80_000_000;

const strip = (h) => String(h ?? "").replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;|&#160;|&thinsp;/gi, " ").replace(/&mdash;|&ndash;/gi, "-").replace(/&#0?39;|&rsquo;/gi, "'").replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim();

const OFF_RX = /\bcancel+(?:ed|ation)\b|\bpostponed\b|\brescheduled to\b/i;
/** Bodies that vote on or advise about an ordinance; read first when a place has many. */
const LAWMAKER_RX = /\b(council|commission(?:ers)?|supervisors|selectmen|select board|aldermen|trustees|legislature|board of health|health|public safety|town meeting|town board|fiscal court|quorum court|police jury|ordinance|committee of the whole)\b/i;

/* ---------- parsers (pure, tested on saved copies) ---------- */

/** CivicPlus: one event per agenda row. The date is in the file name, the hour only inside the agenda. */
export function parseAgendaCenter(html, host) {
  const out = [];
  for (const m of String(html ?? "").matchAll(/<tr[^>]*class="[^"]*catAgendaRow[^"]*"[\s\S]*?<\/tr>/gi)) {
    const row = m[0];
    const f = /\/AgendaCenter\/ViewFile\/Agenda\/_(\d{2})(\d{2})(\d{4})-(\d+)/i.exec(row);
    if (!f) continue;
    const title = strip(/<p>[\s\S]*?<\/p>/i.exec(row)?.[0]);
    out.push({
      EventId: f[4], EventBodyName: title.slice(0, 160) || null, EventDate: `${f[3]}-${f[1]}-${f[2]}`, EventTime: null, EventLocation: null,
      EventInSiteURL: `https://${host}/AgendaCenter`, EventAgendaFile: `https://${host}${f[0]}`, EventOff: OFF_RX.test(title), doc: `https://${host}${f[0]}`,
    });
  }
  return out;
}

const clock12 = (hh, mm) => `${hh % 12 || 12}:${String(mm).padStart(2, "0")} ${hh < 12 ? "AM" : "PM"}`;
/** "2027-01-06T18:30:00" (local wall clock) → { date, time }. A midnight start means no hour was entered. */
export function wallClock(s) {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(String(s ?? ""));
  if (!m) return null;
  return { date: m[1], time: m[2] === "00" && m[3] === "00" ? null : clock12(Number(m[2]), Number(m[3])) };
}

/** CivicClerk: startDateTime is the LOCAL clock, although it is printed with a Z. */
export function parseCivicClerk(json, client) {
  if (!Array.isArray(json?.value)) return null;
  return json.value.filter((e) => !e.isDeleted).map((e) => {
    const at = wallClock(e.startDateTime);
    const files = e.publishedFiles ?? [];
    const doc = files.find((f) => /^agenda$/i.test(f.type ?? "")) ?? files.find((f) => /agenda/i.test(`${f.type} ${f.name}`));
    const page = `https://${client}.portal.civicclerk.com/event/${e.id}/overview`;
    return {
      EventId: e.id, EventBodyName: strip(e.eventName).slice(0, 160) || null, EventDate: at?.date ?? null, EventTime: at?.time ?? null,
      EventLocation: strip(e.eventLocation?.address1) || null, EventInSiteURL: page, EventAgendaFile: page,
      EventOff: OFF_RX.test(`${e.eventName} ${files.map((f) => f.name).join(" ")}`),
      doc: doc ? `https://${client}.api.civicclerk.com/v1/Meetings/GetMeetingFileStream(fileId=${doc.fileId},plainText=true)` : null,
    };
  }).filter((e) => e.EventDate);
}

/** PrimeGov: dateTime is the local clock; the agenda is one of the meeting's documents. */
export function parsePrimeGov(json, client) {
  if (!Array.isArray(json)) return null;
  return json.map((e) => {
    const at = wallClock(e.dateTime);
    const docs = e.documentList ?? [];
    const rank = (d) => (/^(html )?agenda$/i.test(d.templateName) ? 0 : /agenda/i.test(d.templateName) && !/packet/i.test(d.templateName) ? 1 : 9);
    const doc = [...docs].sort((a, b) => rank(a) - rank(b))[0];
    const url = doc && rank(doc) < 9 ? `https://${client}.primegov.com/Public/CompiledDocument?meetingTemplateId=${doc.templateId}&compileOutputType=1` : null;
    const page = `https://${client}.primegov.com/public/portal`;
    return {
      EventId: e.id, EventBodyName: strip(e.title).slice(0, 160) || null, EventDate: at?.date ?? null, EventTime: at?.time ?? null, EventLocation: strip(e.location) || null,
      EventInSiteURL: page, EventAgendaFile: url ?? page, EventOff: OFF_RX.test(`${e.title} ${docs.map((d) => d.templateName).join(" ")}`), doc: url,
    };
  }).filter((e) => e.EventDate);
}

/**
 * The start time an agenda prints for its own date ("Monday, December 21, 2026,
 * 6:30 p.m."), as "6:30 PM", or null. Only a time printed right beside that date
 * counts, before or after it, and two different ones cancel out: an agenda also
 * prints office hours, sign-up deadlines and the posting time, and no time (shown
 * as "TBA") is better than a wrong one.
 */
export function timeFromAgenda(text, ymd) {
  const s = String(text ?? "").replace(/\s+/g, " ").slice(0, 6000);
  const [y, m, d] = String(ymd).split("-").map(Number);
  const now = new Date(Date.UTC(y, m - 1, d));
  const T = /\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*([ap])\.?\s?m\b\.?/gi;
  const found = new Set();
  for (const c of extractDateCandidates(s, { now, windowDays: 1, maxCandidates: 12 })) {
    if (c.y !== y || c.m !== m || c.d !== d) continue;
    const before = s.slice(Math.max(0, c.index - 40), c.index), after = s.slice(c.index, c.index + c.raw.length + 45);
    if (/\b(posted|published|deadline|by|until|before|no later than|revised|updated)\b[^.]{0,25}$/i.test(before)) continue;
    const near = [...after.matchAll(T)][0] ?? [...before.matchAll(T)].at(-1);
    if (!near) continue;
    const hh = (Number(near[1]) % 12) + (near[3].toLowerCase() === "p" ? 12 : 0);
    if (hh >= 6) found.add(clock12(hh, Number(near[2] ?? 0)));
  }
  return found.size === 1 ? [...found][0] : null;
}

const PACKET_CHARS = 20_000;
const NOT_ON_DOCKET_RX = /\b(correspondence|communications received|letters? (?:from|received)|(?:public|written) comments? received|minutes of|approv\w* (?:of )?(?:the )?(?:\w+ ){0,3}minutes|attachment|appendix)\b/i;

/**
 * Kratom passages of an agenda, split into items on the docket and mentions that
 * may not be: old minutes, letters from the public, attachments. Nobody should be
 * told to turn up for those, so a meeting with only such mentions waits for a
 * person. A long file is a packet full of attachments, so there the passage must
 * read like an item (classifyItemContext, the same gate the web search uses).
 * @returns {{ onDocket: {EventItemTitle:string}[], mentions: {EventItemTitle:string}[] }}
 */
export function docketItems(text) {
  const s = String(text ?? "").replace(/\s+/g, " ");
  const out = { onDocket: [], mentions: [] };
  for (const item of kratomExcerpts(s)) {
    const quote = item.EventItemTitle.replace(/^…|…$/g, "");
    const at = quote.search(KRATOM_KEYWORD_RX);
    const ok = s.length > PACKET_CHARS ? classifyItemContext(s, quote) === "agenda_item" : !NOT_ON_DOCKET_RX.test(quote.slice(Math.max(0, at - 130), at));
    (ok ? out.onDocket : out.mentions).push(item);
  }
  return out;
}

/** Same body, allowing for "City Council" vs "Everett City Council Regular Meeting". */
export function sameBody(a, b) {
  const core = (s) => new Set(String(s ?? "").toLowerCase().replace(/\b(regular|special|formal|meeting|session|agenda|of|the|city|town|county|village|board|preliminary|final)\b/g, " ").match(/[a-z]{3,}/g) ?? []);
  const x = core(a), y = core(b);
  if (!x.size || !y.size) return true;
  return [...x].some((w) => y.has(w));
}

/* ---------- network ---------- */

export async function fetchDoc(url, accept = "text/html,application/pdf") {
  try {
    const r = await fetch(url, { headers: { "User-Agent": CLIENT_NAME, Accept: accept }, signal: AbortSignal.timeout(60_000) });
    if (!r.ok) return { fail: r.status === 403 ? "blocked" : `http-${r.status}` };
    if (Number(r.headers.get("content-length") ?? 0) > MAX_BYTES) return { fail: "too-big" };
    return { url: r.url, type: r.headers.get("content-type") ?? "", body: Buffer.from(await r.arrayBuffer()) };
  } catch (e) { return { fail: e?.name === "TimeoutError" ? "timeout" : "error" }; }
}

let PDFParse = null;
/** Plain text of a fetched page, PDF or text file; "" when a PDF is only a scan. */
export async function docText(res) {
  if (/pdf/i.test(res.type) || res.body.subarray(0, 5).toString("latin1") === "%PDF-") {
    PDFParse ??= createRequire(import.meta.url)("pdf-parse").PDFParse;
    try { return (await new PDFParse({ data: new Uint8Array(res.body) }).getText()).text ?? ""; } catch { return ""; }
  }
  const s = res.body.toString("utf8");
  return /html/i.test(res.type) ? strip(s) : s;
}

const listJson = async (url, parse) => {
  const r = await fetchDoc(url, "application/json");
  if (r.fail) return r;
  try { const data = parse(JSON.parse(r.body.toString("utf8"))); return data ? { data } : { fail: "bad-shape" }; } catch { return { fail: "bad-shape" }; }
};

const LISTS = {
  async civicplus(client) {
    const r = await fetchDoc(`https://${client}/AgendaCenter`);
    if (r.fail) return r;
    const html = r.body.toString("utf8");
    return /AgendaCenter/i.test(html) ? { data: parseAgendaCenter(html, client) } : { fail: "bad-shape" };
  },
  /** CivicClerk answers 15 at a time whatever we ask for, so walk the pages. */
  async civicclerk(client, { from, until }) {
    const filter = encodeURIComponent(`startDateTime ge ${from}T00:00:00Z and startDateTime le ${until}T23:59:59Z`), data = [];
    for (let page = 0; page < 8; page++) {
      const r = await listJson(`https://${client}.api.civicclerk.com/v1/Events?$filter=${filter}&$orderby=startDateTime&$skip=${data.length}`, (j) => (Array.isArray(j?.value) ? { events: parseCivicClerk(j, client), size: j.value.length } : null));
      if (r.fail) return data.length ? { data: data.filter(Boolean) } : r;
      if (!r.data.size) break;
      data.push(...r.data.events, ...Array(r.data.size - r.data.events.length).fill(null)); // skip counts deleted events too
      if (r.data.size < 15) break;
    }
    return { data: data.filter(Boolean) };
  },
  primegov: (client) => listJson(`https://${client}.primegov.com/api/v2/PublicPortal/ListUpcomingMeetings`, (j) => parsePrimeGov(j, client)),
};

/** @returns {{ pause:number, label:string, meetings:(w:{from:string,until:string})=>Promise<any>, items:(e:any)=>Promise<any> } | null} */
export function openReader(vendor, client) {
  if (!Object.hasOwn(LISTS, vendor)) return null;
  return {
    pause: PAUSE[vendor],
    label: { civicplus: `${client} Agenda Center`, civicclerk: `CivicClerk (${client})`, primegov: `PrimeGov (${client})` }[vendor],
    async meetings({ from, until }) {
      const r = await LISTS[vendor](client, { from, until });
      if (r.fail) return r;
      const seen = new Set();
      const data = r.data.filter((e) => e.EventDate >= from && e.EventDate <= until && !seen.has(e.EventId) && seen.add(e.EventId))
        .sort((a, b) => Number(LAWMAKER_RX.test(b.EventBodyName ?? "")) - Number(LAWMAKER_RX.test(a.EventBodyName ?? "")) || a.EventDate.localeCompare(b.EventDate));
      return { data, listed: r.data.length };
    },
    async items(e) {
      if (!e.doc) return { pending: true };
      const r = await fetchDoc(e.doc);
      if (r.fail) return r;
      const text = await docText(r);
      if (text.trim().length < 40) return { fail: "no-text" };
      const { onDocket, mentions } = docketItems(text);
      return { data: onDocket, mentions, time: e.EventTime ?? timeFromAgenda(text, e.EventDate), off: OFF_RX.test(text.slice(0, 600)) };
    },
  };
}

/* ---------- which system a place uses ---------- */

/**
 * The place a CivicPlus site says it is, from its page title ("Agenda Center •
 * Woodford County, IL • CivicEngage"). The websites on file are not always the
 * place's own: Saratoga COUNTY pointed at the city of Saratoga Springs.
 */
export function titlePlace(html) {
  const t = strip(/<title>([\s\S]*?)<\/title>/i.exec(String(html ?? ""))?.[1]).replace(/&bull;|&#8226;/g, "•");
  const name = t.split("•").map((s) => s.trim()).at(-2);
  if (!name || !/CivicEngage|CivicPlus/i.test(t)) return null;
  const m = /^(.+?),\s*([A-Z]{2})$/.exec(name);
  return m ? { name: m[1].trim(), state: m[2] } : { name, state: null };
}

/** "Town of Amherst", "Amherst, MA", "Mahwah Township" → "amherst", "mahwah"; a county stays a county. */
export const placeKey = (s) => String(s ?? "").toLowerCase().replace(/,\s*[a-z]{2}$/, "").replace(/\bsaint\b/g, "st").replace(/[^a-z ]/g, "")
  .replace(/^(?:city|town|village|borough|township|county|parish) of (.+)$/, (m, n) => (/^county|^parish/.test(m) ? `${n} ${m.split(" ")[0]}` : n))
  .replace(/ (?:city|town|village|borough|township|charter township)$/, "").replace(/\s+/g, " ").trim();

/** Does a vendor subdomain ("pekinil", "desotocountyms") belong to this place? */
export function clientFits(client, locality) {
  const key = placeKey(locality), st = /,\s*([A-Z]{2})$/.exec(locality)?.[1]?.toLowerCase() ?? "";
  const county = / (county|parish)$/.test(key), bare = key.replace(/ (county|parish)$/, "").replace(/ /g, "");
  const c = client.toLowerCase().replace(/[^a-z]/g, "");
  if (bare.length < 4 || !c.includes(bare)) return false;
  const rest = c.replace(bare, "").replace(new RegExp(`${st}$`), "");
  return county ? /^(co|county|parish)$/.test(rest) : /^(cityof|townof|villageof|city|town|village)?$/.test(rest);
}

/** Vendor links printed on a city's home page. */
export function vendorsOnPage(html) {
  const out = [];
  for (const [vendor, rx] of [["civicclerk", /https?:\/\/([a-z0-9-]+)\.(?:portal|api)\.civicclerk\.com/gi], ["primegov", /https?:\/\/(?:portal-)?([a-z0-9-]+)\.primegov\.com/gi]]) {
    for (const m of String(html ?? "").matchAll(rx)) if (!out.some((o) => o.vendor === vendor && o.client === m[1].toLowerCase())) out.push({ vendor, client: m[1].toLowerCase() });
  }
  return out;
}

/** Official .gov hosts by place, from CISA's public list: "springfield|MA" → host, "desoto county|MS" → host. */
export function govHosts(csv) {
  const map = new Map();
  for (const line of String(csv ?? "").split(/\r?\n/).slice(1)) {
    const [domain, type, org, , city, state] = line.split(",");
    if (!domain || !/^[A-Z]{2}$/.test(state ?? "")) continue;
    const key = type === "County" ? (/\b(county|parish|borough)\b/i.test(org) ? org.toLowerCase().replace(/^(county|parish) of (.+)$/, "$2 $1").replace(/[^a-z ]/g, "").replace(/\b(government|board of.*|commission.*)$/, "").trim() : null)
      : type === "City" && new RegExp(`^((city|town|village|borough|township) of )?${city.replace(/[^a-zA-Z ]/g, ".")}( (city|town|village))?$`, "i").test(org.replace(/,.*$/, "").trim()) ? city.toLowerCase() : null;
    if (key && !map.has(`${key}|${state}`)) map.set(`${key}|${state}`, domain.toLowerCase());
  }
  return map;
}
