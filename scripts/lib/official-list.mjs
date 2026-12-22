/**
 * official-list.mjs: read a chamber's own member list as ROWS (who holds which
 * district), whatever shape the chamber publishes it in.
 *
 * official-roster.mjs answers "is this person on the page?". That is enough to
 * confirm a winner we already know. It cannot say who holds a district when no
 * result was ever stored: after the 2026 general, 90 seats in IN, OK, PA, NH
 * and WV sat past their handover day with nobody named (2026-12-22).
 *
 * THE LAYOUT IS LEARNED FROM THE MEMBERS WE ALREADY KNOW, NOT TYPED IN. A page
 * is cut into candidate records (table rows, list items, repeated cards, JSON
 * objects, CSV or tab-separated lines). For each kind of record we look for the
 * field that holds our members' own district and the field that holds their
 * name. A layout is believed only when it puts at least MIN_COVERAGE of the
 * members the page names in the district we already have for them. The rows it
 * gives for the other districts are then the chamber's own answer. A site that
 * changes its layout is learned again on the next run; one that stops making
 * sense is not believed at all.
 *
 * Pure functions, no I/O. Callers: check-official-rosters.mjs, settle-officials.mjs.
 */
import { createRequire } from "node:module";
import { pageTokens, indexTokens, nameOnPage, nameParts, emailFor, MIN_COVERAGE } from "./official-roster.mjs";
import { samePerson, sameFullName, nearlySamePerson } from "./term-calendar.mjs";
import { extractEmails } from "./roster-emails.mjs";

const require = createRequire(import.meta.url);
const plain = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const squash = (s) => String(s ?? "").replace(/[\u200B-\u200D\uFEFF]/g, "").replace(/\s+/g, " ").trim();
const decode = (s) => String(s ?? "").replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&([a-z])(acute|grave|tilde|uml|circ|cedil);/gi, (_, l, a) => (l + { acute: "\u0301", grave: "\u0300", tilde: "\u0303", uml: "\u0308", circ: "\u0302", cedil: "\u0327" }[a.toLowerCase()]).normalize("NFC"))
  .replace(/&nbsp;/g, " ").replace(/&(?:rsquo|lsquo|apos);/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

// ── Districts ──────────────────────────────────────────────────────────────
const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth", "twentieth"];
const NOISE = /\b(legislative|state|house|senate|senatorial|assembly|representative|district|districts|dist|ward|county|and|of|the|hd|sd|ld|no)\b/g;

/**
 * One spelling for a district however it is written: "District 012", "12th",
 * "HD 12", "H12" → "12"; "10A" → "10a"; "Fifth Middlesex" and "5th Middlesex" →
 * "5 middlesex"; "Addison-1" → "addison 1". Null when it is empty.
 */
export function districtKey(text) {
  const t = plain(text).replace(/\[[^\]]*\]/g, " ").replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ").replace(NOISE, " ")
    .replace(/\b(\d+)(st|nd|rd|th)\b/g, "$1")
    .split(/\s+/).filter(Boolean)
    .map((w) => { const i = ORDINALS.indexOf(w); return i >= 0 ? String(i + 1) : w.replace(/^0+(?=\d)/, ""); });
  if (!t.length) return null;
  const joined = t.join(" ");
  const m = /^[hs]0*(\d{1,3})([a-d])?$/.exec(joined) ?? /^0*(\d{1,3}) ?([a-d])?$/.exec(joined);
  return m ? `${Number(m[1])}${m[2] ?? ""}` : joined;
}

/** Ways a district is written inside a longer text. Each gives one key or null, and the learner picks the one that fits. */
const WHOLE_CARD = 5; // the one reader trusted on a whole card's text: it needs the word "district"
const DISTRICT_READERS = [
  (v) => (v.length <= 70 ? districtKey(v) : null),
  (v) => { const m = /\bdistrict\s*0*(\d{1,3})\b.{0,20}?\bseat\s*([A-D])\b/i.exec(v); return m ? districtKey(m[1] + m[2]) : null; },
  (v) => { const m = /\(\s*0*(\d{1,3}[A-D]?)\s*[,;]/i.exec(v); return m ? districtKey(m[1]) : null; },
  (v) => { const m = /^(at[- ]large|ward\s+\d+|chairman)\b/i.exec(v); return m ? districtKey(m[1]) : null; },
  (v) => { const m = v.length <= 60 && /^0*(\d{1,3}[A-D]?)\b(?!\s*(?:st|nd|rd|th|floor|street))/i.exec(v); return m ? districtKey(m[1]) : null; },
  (v) => { const m = /\b(?:district|dist\.?|ward|HD|SD|LD)\s*:?\s*#?\s*0*(\d{1,3}\s?[A-D]?)\b/i.exec(v); return m ? districtKey(m[1]) : null; },
  (v) => { const m = /\b0*(\d{1,3})(?:st|nd|rd|th)\b(?:\s+(?:\w+\s+)?district)?/i.exec(v); return m ? districtKey(m[1]) : null; },
  (v) => { const m = /\b[RDI]\w*\s*[-–—,|]\s*(?:district\s*)?0*(\d{1,3}[A-D]?)\b/i.exec(v); return m ? districtKey(m[1]) : null; },
  (v) => { const m = /(?:district|dist|dis|hd|sd)(?:%20|[=/_-])*0*(\d{1,3}[a-d]?)(?![\da-z])/i.exec(v); return m ? districtKey(m[1]) : null; },
  (v) => { const m = /\(?\b[RDI]\w*\)?\s*(?:[-–—,|]\s*)?([A-Z][A-Za-z'. ]+[- ]\d{1,2})\b/.exec(v); return m ? districtKey(m[1]) : null; },
];

// ── Names ──────────────────────────────────────────────────────────────────
const TITLE = /^(?:(?:new member|new|ward \d+|at[- ]large|photo(?:graph)? of|image of|picture of|portrait of|headshot of|state|the|hon\.?|honorable|rep\.?|representative|reps?|sen\.?|senator|del\.?|delegate|assembly\s?(?:member|man|woman|person)|asm\.?|member|speaker(?: pro tem(?:pore)?)?|president(?: pro tem(?:pore)?)?|majority|minority|leader|dr\.?|mr\.?|mrs\.?|ms\.?|council\s?member|chairman|chair)\s+)+/i;

/** "Rep. Smith, John A. (R-12)" → "John A. Smith". Null when what is left is not a person's name. */
export function cleanName(text) {
  let s = squash(decode(text).replace(/[\u00a0]/g, " ").replace(/’/g, "'"));
  if (!s) return null;
  s = s.replace(/\([^)]*\)|\[[^\]]*\]/g, " ").replace(/\s[-–—|]\s.*$/, "").replace(/\bdistrict\b.*$/i, "").replace(/(\w)[-\s]+elect\b/i, "$1");
  s = squash(s).replace(/,\s*(?:R|D|I|Republican|Democrat(?:ic)?|Independent)\.?$/i, "").replace(/\s(?:Republican|Democrat(?:ic)?|Independent)$/, "").replace(TITLE, "")
    .replace(/^([^,]+),\s*(Jr|Sr|II|III|IV)\.?,\s*(.+)$/i, "$1 $2, $3"); // "Larvadain, III, Ed"
  const suffix = /,?\s+(Jr|Sr|II|III|IV)\.?$/i.exec(s)?.[1];
  let core = s.replace(/,?\s+(Jr|Sr|II|III|IV)\.?$/i, "").trim();
  const comma = /^([^,]+),\s*([^,]+?)(?:,\s*(Jr|Sr|II|III|IV)\.?)?$/i.exec(core);
  let suf = suffix;
  if (comma) {
    const last = comma[1].replace(/\s+(Jr|Sr|II|III|IV)\.?$/i, (m, x) => { suf ??= x; return ""; });
    core = `${comma[2].replace(TITLE, "")} ${last}`;
  }
  core = squash(core).replace(/[*†‡]+$/, "").trim();
  if (/\d|@|https?:|,/.test(core) || core.length > 60) return null;
  const words = core.split(" ");
  if (words.length < 2 || words.length > 6 || !/^[\p{L}"“(]/u.test(core) || !words.some((w) => /^\p{Lu}/u.test(w))) return null;
  if (/\b(view|sponsored|bills|profile|picture|member page|committee|office|district|email|phone|caucus|website|biography|read more|contact|services|constituent|vacant)\b/i.test(core)) return null;
  // A list printed in capitals: "ELIÁS COOP-GONZÁLEZ".
  if (core === core.toUpperCase() && core.length > 6) core = core.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
  return suf ? `${core} ${/^(jr|sr)$/i.test(suf) ? `${suf[0].toUpperCase()}${suf.slice(1).toLowerCase()}.` : suf.toUpperCase()}` : core;
}

export const isVacant = (text) => /^\W*(?:seat\s+)?vacan(?:t|cy)\b/i.test(squash(text)) || /\bvacant(?:\s+seat)?\W*$/i.test(squash(text));

/** The same first name (or a known short form of it) and surname: safe between different districts, where a shared initial is not. */
export const fullName = (a, b) => sameFullName(a, b) || nameOnPage(a, indexTokens(pageTokens(b))) || nameOnPage(b, indexTokens(pageTokens(a)));

/**
 * Are these two spellings, both printed for the SAME district, one person?
 * Stricter than a surname match (a sister took Lindsey Graham's seat), looser
 * than nameOnPage: nicknames nobody could list ("Bubba") match when the address
 * is the same.
 * @returns {"exact"|"yes"|"unsure"|"no"}
 */
export function sameHolder(ours, theirs) {
  // A second spelling openstates/people keeps for the same person ("Omar", "Jawaharial").
  if (ours.aliases?.length) { const { aliases, ...one } = ours; const got = [one.name, ...aliases].map((name) => sameHolder({ ...one, name }, theirs)); return ["exact", "yes"].find((x) => got.includes(x)) ?? got[0]; }
  const mailA = String(ours.email ?? "").trim().toLowerCase(), mailB = String(theirs.email ?? "").trim().toLowerCase();
  if (mailA && mailA === mailB) return "exact";
  if (fullName(ours.name, theirs.name)) return "exact";
  if (samePerson(ours.name, theirs.name) || nearlySamePerson(ours.name, theirs.name)) return "yes";
  const a = nameParts(ours.name), b = nameParts(theirs.name);
  if (!a || !b) return "unsure";
  const parts = (p) => p.surname.join("-").split("-").filter((w) => w.length > 2);
  const sur = parts(a).some((w) => parts(b).includes(w));
  const given = a.given.some((g) => b.given.some((h) => g[0] === h[0]));
  const whole = a.given.some((g) => g.length > 2 && b.given.includes(g));
  if (sur && given) return "yes";
  const words = (n) => plain(n).replace(/[^a-z]+/g, " ").split(" ").filter(Boolean).slice(0, -1);
  if (sur && (words(theirs.name).some((w) => w.length === 1 && a.given[0]?.startsWith(w)) || words(ours.name).some((w) => w.length === 1 && b.given[0]?.startsWith(w)))) return "yes";
  if (sur && a.given.some((g) => b.given.some((h) => Math.min(g.length, h.length) >= 4 && (g.includes(h) || h.includes(g))))) return "yes";
  // "Laura Pearson" printed as "Laura Taliaferro Pearson", a middle name taken as the surname.
  if (whole && (a.given.some((g) => parts(b).includes(g)) || b.given.some((g) => parts(a).includes(g)))) return "yes";
  // One surname with two unrelated first names, or one first name with a new surname (a marriage, or a stranger).
  if (sur || (whole && a.given[0] === b.given[0])) return "unsure";
  return "no";
}

// ── Records ────────────────────────────────────────────────────────────────
const MAX_FIELDS = 60;

function flatten(obj, prefix = "", out = {}, depth = 0) {
  for (const [k, v] of Object.entries(obj ?? {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v == null) continue;
    if (typeof v === "object") { if (depth < 6 && !(Array.isArray(v) && v.length > 4)) flatten(v, key, out, depth + 1); } else if (Object.keys(out).length < 400) out[key] = String(v);
  }
  return out;
}

function jsonGroups(data) {
  const groups = [];
  const walk = (v, path, depth) => {
    if (depth > 9 || !v || typeof v !== "object") return;
    if (Array.isArray(v)) {
      const objs = v.filter((x) => x && typeof x === "object" && !Array.isArray(x));
      if (objs.length >= 5) groups.push({ kind: `json:${path}`, records: objs.map((o) => { const f = flatten(o); return { fields: f, html: Object.values(f).join(" ; ") }; }) });
      for (const x of v.slice(0, 3)) walk(x, `${path}[]`, depth + 1);
    } else for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`, depth + 1);
  };
  walk(data, "", 0);
  return groups;
}

/** Quoted or bare delimited text (CSV, tab-separated) with a header line. */
export function parseDelimited(text) {
  const head = String(text ?? "").split(/\r?\n/, 1)[0] ?? "";
  const sep = (head.match(/\t/g) ?? []).length >= 3 ? "\t" : (head.match(/,/g) ?? []).length >= 3 ? "," : null;
  if (!sep || /^\s*[<{[]/.test(text)) return null;
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
    else if (c === '"' && cell.trim() === "") { quoted = true; cell = ""; }
    else if (c === sep) { row.push(cell.trim()); cell = ""; }
    else if (c === "\n") { row.push(cell.trim()); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  const names = (rows.shift() ?? []).map((h) => squash(h));
  return rows.filter((r) => r.length >= names.length - 1 && r.some(Boolean)).map((r) => Object.fromEntries(names.map((h, i) => [h || `col${i}`, r[i] ?? ""])));
}

/** An XML file (Illinois): the element that repeats, its leaves as fields. */
function xmlGroups(xml) {
  const tags = new Map();
  for (const m of xml.matchAll(/<([A-Za-z]\w*)>\s*</g)) bump(tags, m[1]);
  return [...tags].filter(([, n]) => n >= 5).map(([tag]) => ({
    kind: `xml:${tag}`,
    records: [...xml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => {
      const fields = {};
      for (const [, k, v] of m[1].matchAll(/<([A-Za-z]\w*)>([^<]*)<\/\1>/g)) if (v.trim()) { let key = k, n = 1; while (key in fields) key = `${k}#${++n}`; fields[key] = decode(v.trim()); }
      return { fields, html: Object.values(fields).join(" ; ") };
    }),
  }));
}

function htmlGroups(html, expected) {
  const { parseHTML } = require("linkedom");
  const { document } = parseHTML(/<html/i.test(html) ? html : `<html><body>${html}</body></html>`);
  for (const el of document.querySelectorAll("script,style,noscript,svg")) el.remove();
  const by = new Map();
  for (const el of document.querySelectorAll("tr,li,article,option,div[class],section[class],a[class],p,td[class],dl")) {
    const sig = el.tagName === "TR" ? `tr/${el.children.length}` : `${el.tagName.toLowerCase()}.${[...(el.classList ?? [])].map((c) => c.replace(/(?:alt|odd|even)$/i, "")).filter((c) => c && !/\d|first|last|active|hidden/i.test(c)).slice(0, 4).join(".")}`;
    (by.get(sig) ?? by.set(sig, []).get(sig)).push(el);
  }
  const groups = [];
  for (const [sig, els] of by) {
    if (els.length < 5 || els.length > Math.max(60, expected * 6)) continue;
    groups.push({ kind: sig, records: els.map((el) => ({ el, html: null, fields: null })) });
  }
  return groups;
}

/** Text with a space between elements, so "<b>Ann</b><b>Lee</b>" never reads "AnnLee". */
function textOf(el) { return squash(decode(String(el.innerHTML ?? el.textContent ?? "").replace(/<[^>]+>/g, " "))); }

/** An element's own fields, keyed by where they sit in it. */
function elementFields(root) {
  const out = {};
  const put = (k, v) => { const t = squash(v); if (!t || t.length > 200) return; let key = k, n = 1; while (key in out) key = `${k}#${++n}`; if (Object.keys(out).length < MAX_FIELDS) out[key] = t; };
  const walk = (el, path, depth) => {
    if (depth > 9) return;
    const kids = [...(el.children ?? [])];
    const full = textOf(el);
    if (full && full.length <= 160) put(`${path}~`, full);
    const own = squash([...(el.childNodes ?? [])].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(" "));
    if (kids.length && own) put(`${path}=`, own);
    for (const { name, value } of [...(el.attributes ?? [])]) if (/^(href|alt|aria-label|title|data-[a-z-]+)$/i.test(name) && value && value.length <= 160 && !/^(javascript|tel):/i.test(value)) put(`${path}@${name}`, value);
    const seen = {};
    for (const k of kids) {
      const s = k.tagName === "TD" || k.tagName === "TH" ? `cell${kids.indexOf(k)}` : `${k.tagName.toLowerCase()}${k.classList?.length ? `.${[...k.classList].filter((c) => !/\d/.test(c)).slice(0, 2).join(".")}` : ""}`;
      seen[s] = (seen[s] ?? 0) + 1;
      walk(k, `${path}/${s}${seen[s] > 1 ? `:${seen[s]}` : ""}`, depth + 1);
    }
  };
  walk(root, "", 0);
  // The whole card, for a site whose cards are nested differently from one member to the next (Oregon).
  const all = textOf(root);
  if (all.length > 160 && all.length <= 1500) out["*"] = all;
  return out;
}
const fieldsOf = (rec) => rec.fields ?? (rec.fields = elementFields(rec.el));
const htmlOf = (rec) => rec.html ?? (rec.html = String(rec.el.outerHTML ?? ""));

// ── Learning the layout ────────────────────────────────────────────────────
const PARTY = [[/^r(ep(ublican)?)?\.?$|\brepublican\b|\(r\b/i, "Republican"], [/^d(em(ocrat(ic)?)?)?\.?$|\bdemocrat|\(d\b/i, "Democratic"], [/^i(nd(ependent)?)?\.?$|\bindependent\b|\(i\b/i, "Independent"]];
const partyOf = (v) => PARTY.find(([re]) => re.test(squash(v)))?.[1] ?? null;
export const partyLetter = (p) => (/^r/i.test(p ?? "") ? "R" : /^d/i.test(p ?? "") ? "D" : p ? "I" : null);
const best = (counts) => [...counts].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0];
/** The best-matching field, but one that prints only the name beats an attribute or a sentence that contains it. */
const bestName = (counts) => { const top = best(counts)?.[1] ?? 0; return [...counts].filter(([, n]) => n >= top * 0.95).sort((a, b) => (/@/.test(a[0]) ? 1 : 0) - (/@/.test(b[0]) ? 1 : 0) || b[1] - a[1] || a[0].length - b[0].length)[0]; };
const bump = (m, k) => m.set(k, (m.get(k) ?? 0) + 1);

/**
 * Learn one group's layout and read it.
 * @param {{records:any[], kind:string}} group
 * @param {{name:string, district:string, party?:string|null}[]} members  members we are sure of, in this chamber
 */
function learn(group, members) {
  // Which records name which member.
  const tokens = group.records.map((r) => pageTokens(`<li>${(r.el ? htmlOf(r) : Object.values(r.fields).map((v) => String(v).replace(/[<>]/g, " ")).join("</li><li>"))}</li>`));
  const at = new Map();
  tokens.forEach((ts, i) => { for (const t of new Set(ts)) for (const w of t.includes("-") ? [t, ...t.split("-")] : [t]) (at.get(w) ?? at.set(w, new Set()).get(w)).add(i); });
  const surOnly = (m, i) => { const p = nameParts(m.name); return p && p.surname.at(-1).split("-").every((w) => tokens[i].some((t) => t.split("-").includes(w))) && p.given.some((g) => tokens[i].some((t) => t.length > 1 && t[0] === g[0])); };
  const pairs = [];
  for (const m of members) {
    const last = nameParts(m.name)?.surname.at(-1);
    if (!last) continue;
    const cand = [...new Set([...(at.get(last) ?? []), ...last.split("-").flatMap((w) => [...(at.get(w) ?? [])])])].filter((i) => surOnly(m, i));
    if (cand.length && cand.length <= 6) for (const i of cand) pairs.push({ m, i });
  }
  const named = new Set(pairs.map((p) => p.m));
  if (named.size < 5) return null;

  // The field, and the way of reading it, that gives our members their own district.
  const dHits = new Map(), nHits = new Map(), sHits = new Map(), gHits = new Map();
  for (const { m, i } of pairs) {
    const f = fieldsOf(group.records[i]);
    const want = districtKey(m.district);
    const p = nameParts(m.name);
    for (const [k, v] of Object.entries(f)) {
      DISTRICT_READERS.forEach((read, r) => { if ((k !== "*" || r === WHOLE_CARD) && read(v) === want) bump(dHits, `${r}|${k}`); });
      if (k === "*") continue;
      if (/\.(jpe?g|png|gif|webp)\b|https?:|_/i.test(v)) continue; // a file name is not a name
      const words = plain(v).replace(/[^a-z'\- ]+/g, " ").split(/\s+/).filter(Boolean);
      if (v.length <= 80 && words.length >= 2 && cleanName(v) && nameOnPage(m.name, indexTokens(pageTokens(cleanName(v))), { loose: true })) bump(nHits, k);
      if (words.length <= 3 && words.length && p.surname.at(-1) === words.at(-1)) bump(sHits, k);
      if (words.length <= 3 && words.length && p.given.some((g) => g[0] === words[0][0])) bump(gHits, k);
    }
  }
  let dKey = best(dHits), readDistrict = null;
  if (dKey && dKey[1] >= named.size * 0.5) {
    const r = Number(dKey[0].split("|", 1)[0]), k = dKey[0].slice(String(r).length + 1);
    readDistrict = (f) => (f[k] == null ? null : DISTRICT_READERS[r](f[k]));
  } else if (!group.records[0].el) {
    // A file with the county in one column and the number in another (New Hampshire).
    const pairHits = new Map();
    for (const { m, i } of pairs) {
      const f = fieldsOf(group.records[i]), want = districtKey(m.district);
      const short = Object.entries(f).filter(([, v]) => v && v.length <= 24);
      for (const [a, x] of short) for (const [b, y] of short) if (a !== b && /^\d{1,3}$/.test(y) && districtKey(`${x} ${y}`) === want) bump(pairHits, JSON.stringify([a, b]));
    }
    dKey = best(pairHits);
    if (dKey && dKey[1] >= named.size * 0.5) { const [a, b] = JSON.parse(dKey[0]); readDistrict = (f) => (f[a] && f[b] ? districtKey(`${f[a]} ${f[b]}`) : null); }
  }
  if (!readDistrict) return null;

  // The name: one field, or a surname field and a first-name field. A field
  // called lastName that prints "Smith" is worth more than a card's whole text.
  const nk = bestName(nHits), sk = best(sHits), gk = best(new Map([...gHits].filter(([k]) => k !== sk?.[0])));
  const preferred = [...gHits].filter(([k, n]) => /first|given|nick|prefer|common/i.test(k) && k !== sk?.[0] && n >= (gk?.[1] ?? 0) * 0.85).sort((a, b) => (/first/i.test(b[0]) ? 1 : 0) - (/first/i.test(a[0]) ? 1 : 0))[0];
  const given = preferred ?? gk;
  let readName;
  if (nk && nk[1] >= named.size * 0.6) readName = (f) => cleanName(f[nk[0]]);
  else if (sk && given && sk[1] >= named.size * 0.6) readName = (f) => cleanName(`${f[given[0]] ?? ""} ${f[sk[0]] ?? ""}`);
  else return null;
  const nameField = nk && nk[1] >= named.size * 0.6 ? nk[0] : sk[0];

  // Members this layout puts in the right district.
  const right = new Set(pairs.filter(({ m, i }) => readDistrict(fieldsOf(group.records[i])) === districtKey(m.district)).map((p) => p.m));
  const rightAt = new Set(pairs.filter(({ m, i }) => readDistrict(fieldsOf(group.records[i])) === districtKey(m.district)).map((p) => p.i));

  // A list that mixes both chambers: keep the records that carry what every
  // one of our members' records carries (Montana's "chamber": "HOUSE").
  let keep = group.records.map((_, i) => i);
  const CHAMBER = /^(h|s|house|senate|assembly|lower|upper|house of representatives|representatives?|senators?|rep\.?|sen\.?)$/;
  if (rightAt.size) {
    const vals = new Map(), all = new Map();
    keep.forEach((i) => { for (const [k, v] of Object.entries(fieldsOf(group.records[i]))) if (v.length <= 40 && CHAMBER.test(plain(v))) { const id = `${k}|${plain(v)}`; bump(all, id); if (rightAt.has(i)) bump(vals, id); } });
    const cutId = (id) => [id.slice(0, id.lastIndexOf("|")), id.slice(id.lastIndexOf("|") + 1)];
    // Only a list that mixes both chambers: another value in the same field on many records, never a record without the field (Oklahoma's newcomers).
    const others = (id) => [...all].filter(([x]) => x !== id && cutId(x)[0] === cutId(id)[0]).reduce((n, [, c]) => n + c, 0);
    const pick = [...vals].filter(([id, n]) => n >= rightAt.size * 0.97 && others(id) >= 5).sort((a, b) => others(b[0]) - others(a[0]))[0];
    if (pick) { const [k, v] = cutId(pick[0]); keep = keep.filter((i) => { const x = fieldsOf(group.records[i])[k]; return x == null || !CHAMBER.test(plain(x)) || plain(x) === v; }); }
  }

  const pHits = new Map();
  for (const { m, i } of pairs) if (m.party) for (const [k, v] of Object.entries(fieldsOf(group.records[i]))) if (v.length <= 80 && partyLetter(partyOf(v)) === partyLetter(m.party)) bump(pHits, k);
  const pk = best(pHits);
  const withParty = new Set(pairs.filter((p) => p.m.party).map((p) => p.m)).size;

  const rows = [], left = [];
  for (const i of keep) {
    const f = fieldsOf(group.records[i]);
    const district = readDistrict(f);
    if (!district) continue;
    const vacant = isVacant(f[nameField] ?? "");
    const name = vacant ? null : readName(f);
    if (!name && !vacant) continue;
    const elect = Boolean(name) && Object.values(f).some((v) => v.length <= 300 && ELECT.test(v));
    // "(Resigned 6/16/26)", "Deceased": still printed, no longer a member.
    const gone = name && LEFT.exec(Object.values(f).filter((v) => v.length <= 120).join(" | "));
    if (gone) { left.push({ district, name, why: gone[0].replace(/[()]/g, "").trim() }); continue; }
    rows.push({ district, name, vacant, elect, party: pk && pk[1] >= withParty * 0.85 ? partyOf(f[pk[0]] ?? "") : null, fields: f, html: htmlOf(group.records[i]) });
  }
  return { kind: group.kind, rows, left, named: named.size, right: right.size, coverage: right.size / named.size };
}

/** "Representative-Elect Brian D. Armas" beside "Representative Kara Armas": he won in November and sits in January. */
const ELECT_TITLE = "(?:Representative|Senator|Delegate|Assembly(?:man|woman|member)|Member|Rep\\.?|Sen\\.?|Del\\.?)";
const ELECT = new RegExp(`\\b${ELECT_TITLE}[-\\s]+Elect\\b`, "i");
const ELECT_NAME = new RegExp(`\\b${ELECT_TITLE}[-\\s]+Elect\\b[\\s:,]*(?:<[^>]*>\\s*)*[^<"{}]{0,80}`, "gi");
/** The page without the people it says are elected and not yet seated. */
export const dropElects = (html) => String(html ?? "").replace(ELECT_NAME, " ");
const LEFT = /\(?\b(?:resigned|deceased|died|vacated)\b[^|]{0,12}?\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?|\((?:resigned|deceased|retired|died|removed|expelled)\b|\bformer member\b/i;
const PHONE = /\(?\b(\d{3})\)?[\s.-]{0,2}(\d{3})[\s.-](\d{4})\b/;

/**
 * A page (HTML, JSON, CSV or tab-separated) as rows: who holds which district.
 * @param {string} body
 * @param {string} url
 * @param {{name:string, district:string, party?:string|null}[]} members  members we are sure of
 * @param {{seated?:boolean}} [opts]  seated: the term began in the last weeks, so a "Representative-Elect" (Oklahoma, five
 *   weeks after the oath) is the member. Otherwise they are not in office yet and are left out.
 * @returns {{rows:{district:string,name:string|null,vacant:boolean,party:string|null,email:string|null,phone:string|null}[],
 *   left:{district:string,name:string,why:string}[], named:number, coverage:number, kind:string}|null}  left = printed with "Resigned", "Deceased"
 */
export function readList(body, url, members, { seated = false } = {}) {
  const s = String(body ?? "");
  const head = s.trimStart();
  let groups = [];
  if (/^\uFEFF?<\?xml/.test(head)) groups = xmlGroups(head);
  else if (/^[[{]/.test(head)) { try { groups = jsonGroups(JSON.parse(head)); } catch { return null; } }
  else {
    const flat = parseDelimited(s);
    if (flat) groups = [{ kind: "file", records: flat.map((f) => ({ fields: f, html: Object.values(f).join(" ; ") })) }];
    else {
      groups = htmlGroups(s, members.length);
      // Broken markup above a table can hide it from the parser (Arizona): read the rows on their own.
      if (!groups.some((g) => g.kind.startsWith("tr/")) && /<tr[\s>]/i.test(s)) groups.push(...htmlGroups(`<table>${(s.match(/<tr[\s>][\s\S]*?<\/tr>/gi) ?? []).join("")}</table>`, members.length));
      // Oklahoma's House page carries its member data as JSON inside the page.
      const embedded = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(s)?.[1];
      for (const m of s.matchAll(/=(?:"(\[\{&quot;[^"]{500,})"|'(\[\{"[^']{500,})')/g)) try { groups.push(...jsonGroups(JSON.parse(m[1] ? decode(m[1]) : m[2]))); } catch { /* not data */ }
      if (embedded) try { groups.push(...jsonGroups(JSON.parse(embedded))); } catch { /* not data */ }
    }
  }
  let top = null;
  for (const g of groups) {
    const got = learn(g, members);
    if (!got || got.coverage < MIN_COVERAGE) continue;
    const districts = new Set(got.rows.map((r) => r.district)).size;
    const score = got.right * 1000 + districts * 10 - Math.max(0, got.rows.length - members.length);
    if (!top || score > top.score) top = { ...got, score };
  }
  if (!top) return null;
  // One line per person and district; a page often prints each member twice.
  const seen = new Map(), sitting = new Set(top.rows.filter((r) => !r.elect).map((r) => r.district));
  for (const r of top.rows) {
    if (r.elect && (!seated || sitting.has(r.district))) continue;
    const k = `${r.district}|${plain(r.name ?? "vacant")}`;
    const mails = r.name ? [...extractEmails(r.html).values()] : [];
    const email = r.name ? emailFor(r.name, r.html, url) ?? (mails.length === 1 && /\.(gov|us)$/i.test(mails[0]) && personal(mails[0]) ? mails[0] : null) : null;
    const tel = PHONE.exec(Object.entries(r.fields).filter(([f, v]) => !/home|fax/i.test(f) && v.length < 80).map(([, v]) => v).join(" | "));
    const row = { district: r.district, name: r.name, vacant: r.vacant, party: r.party, email, phone: tel ? `${tel[1]}-${tel[2]}-${tel[3]}` : null };
    const old = seen.get(k);
    if (!old) seen.set(k, row); else for (const f of ["party", "email", "phone"]) old[f] ??= row[f];
  }
  return { kind: top.kind, rows: [...seen.values()], left: top.left, named: top.named, coverage: top.coverage };
}
/** An address a chamber gives one member, not a shared mailbox. */
const personal = (e) => !/^(info|contact|webmaster|clerk|house|senate|help|press|media|office|support|sen\.?info|rep\.?info)@/i.test(e);

// ── Ours against theirs ────────────────────────────────────────────────────
/**
 * Compare our members of one chamber with the chamber's own rows, seat by seat.
 *   same      one person, both lists
 *   replaced  our member is not on the list and the list names someone else there
 *   missing   the list names someone and we have nobody for that seat
 *   gone      we list someone and the chamber has nobody there (vacant: it says so)
 *   unsure    one surname, two first names, or a crowded district: a person looks
 * @param {{id:string,name:string,district:string,email?:string|null}[]} ours
 * @param {ReturnType<typeof readList>["rows"]} rows
 * @param {(district:string)=>number} [seatsIn]  how many members the district elects. Several chambers
 *   (AK, NC, VT, WY) keep printing a member who left beside the one who came: when the list
 *   names more people than there are seats, nobody is taken for a newcomer. Leave it out for a list
 *   that is no longer than the chamber.
 */
export function compareSeats(ours, rows, seatsIn = null) {
  const out = { same: [], replaced: [], missing: [], gone: [], unsure: [] };
  const O = new Map(), T = new Map();
  for (const o of ours) { const k = districtKey(o.district) ?? "?"; (O.get(k) ?? O.set(k, []).get(k)).push(o); }
  for (const t of rows) (T.get(t.district) ?? T.set(t.district, []).get(t.district)).push(t);
  for (const k of new Set([...O.keys(), ...T.keys()])) {
    let left = [...(O.get(k) ?? [])], named = (T.get(k) ?? []).filter((t) => t.name);
    const vacant = (T.get(k) ?? []).some((t) => t.vacant);
    // Exact names first: Hillsborough 1 seated a Tim Mannion and a Tom Mannion.
    for (const want of ["exact", "yes", "unsure"]) {
      for (const o of [...left]) {
        const t = named.find((x) => sameHolder(o, x) === want);
        if (!t) continue;
        left = left.filter((x) => x !== o); named = named.filter((x) => x !== t);
        out[want === "unsure" ? "unsure" : "same"].push({ o, t, district: k });
      }
    }
    const size = Math.max(seatsIn?.(k) ?? 1, (O.get(k) ?? []).length);
    const open = seatsIn ? size - ((O.get(k) ?? []).length - left.length) : Infinity;
    if (named.length > open) { for (const t of open > 0 ? named : []) out.unsure.push({ o: left[0] ?? null, t, district: k, why: "the list names more people than the district elects" }); named = []; if (open > 0) left = []; }
    while (left.length && named.length) out.replaced.push({ o: left.shift(), t: named.shift(), district: k });
    for (const o of left) out.gone.push({ o, district: k, vacant });
    for (const t of named) out.missing.push({ t, district: k });
  }
  return out;
}

/** Seats on which our roster and the chamber's list disagree (a replacement is one seat). */
export const differences = (c) => c.replaced.length + c.missing.length + c.gone.length + c.unsure.length;
