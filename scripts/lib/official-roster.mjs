/**
 * official-roster.mjs: is a person on a chamber's own member list?
 *
 * The officials-turnover engine needs a second source before anyone leaves
 * office. Until 2026-11 that was only openstates/people, and after the
 * 2026 general it lagged for weeks: Florida, Indiana, Tennessee, South
 * Carolina, Alabama, Delaware, Hawaii and Oklahoma were last updated in
 * October, so 167 seats whose new members had already been sworn in could
 * not change hands. The chamber's own website is the better second source:
 * flsenate.gov, scstatehouse.gov and capitol.tn.gov listed every one of the
 * newcomers within days.
 *
 * Pure functions, no I/O. A page must VOUCH for the chamber first: most of the
 * members we already know are staying have to be on it. That one rule keeps out
 * error pages, a caucus page that lists one party, a stale copy, and a page
 * for the other chamber.
 */
import { sameFullName } from "./term-calendar.mjs";
import { extractEmails, surnameKeys, givenNames, carriesSurname, nameFits, domainOf } from "./roster-emails.mjs";

export const MIN_COVERAGE = 0.85; // continuing members a page must list to vouch for the chamber
export const MIN_CONTINUING = 5;

const SUFFIX = /^(jr|sr|ii|iii|iv|v|phd|md|esq)$/;
const PARTICLES = new Set(["van", "von", "de", "del", "della", "der", "den", "di", "da", "du", "la", "le", "st", "mc", "mac"]);
const plain = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Page text as tokens. Table cells, list items, line breaks and blocks become
 * a "|" token, so a name is never read across two entries; a comma stays a
 * token, so "Smith, John" can be read.
 */
export function pageTokens(html) {
  const json = jsonText(html);
  if (json != null) return pageTokens(json);
  const text = String(html ?? "")
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/gi, " ")
    .replace(/<\/(td|th|li|p|div|tr|h[1-6]|option|dd|dt|section|article)>|<br\s*\/?>/gi, " | ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;|&#xa0;/gi, " ").replace(/&amp;/gi, "&")
    .replace(/&#39;|&#x27;|&rsquo;|&lsquo;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&[a-z]+;/gi, " ");
  return plain(text).replace(/[|]/g, " | ").replace(/,/g, " , ")
    .replace(/[^a-z'\-|, ]+/g, " ").split(/\s+/)
    .map((w) => w.replace(/^[-']+|[-']+$/g, "")).filter(Boolean);
}

/**
 * A JSON roster (Delaware's member lists are JSON) as one entry per record:
 * each record's text fields, with "|" between records.
 */
function jsonText(body) {
  const s = String(body ?? "").trimStart();
  if (!s.startsWith("{") && !s.startsWith("[")) return null;
  let data; try { data = JSON.parse(s); } catch { return null; }
  const out = [];
  const walk = (v) => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (v && typeof v === "object") {
      const own = Object.values(v).filter((x) => typeof x === "string" && x.length < 120 && !/^https?:/.test(x));
      if (own.length) out.push(own.join(" ; "));
      return Object.values(v).filter((x) => x && typeof x === "object").forEach(walk);
    }
  };
  walk(data);
  return out.map((x) => `<li>${x.replace(/[<>]/g, " ")}</li>`).join("");
}

/** Positions of every token, built once per page. */
export function indexTokens(tokens) {
  const at = new Map();
  tokens.forEach((t, i) => (at.get(t) ?? at.set(t, []).get(t)).push(i));
  return { tokens, at };
}

/** A name's surname words (particles kept: "van schoiack") and its given names. */
export function nameParts(name) {
  const words = plain(name).replace(/\(.*?\)/g, " ").replace(/"[^"]*"/g, " ")
    .replace(/[^a-z'\- ]+/g, " ").split(/\s+/).map((w) => w.replace(/^[-']+|[-']+$/g, ""))
    .filter((w) => w && !SUFFIX.test(w));
  if (words.length < 2) return null;
  let s = words.length - 1;
  while (s > 1 && PARTICLES.has(words[s - 1])) s--;
  const front = words.slice(0, s);
  const given = front.filter((w) => w.length > 1);
  // "T.J. Roberts", "R.J. Hawk": the initials are the first name.
  const initials = front.filter((w) => w.length === 1).join("");
  if (initials.length > 1) given.unshift(initials);
  return { surname: words.slice(s), given };
}

/** Short forms a member list may spell out (Dave for David). More than term-calendar's, because here a miss is only a miss. */
const SHORT = [
  ["david", "dave"], ["thomas", "tom", "tommy"], ["edward", "ed", "eddie"], ["joseph", "joe", "joey"], ["andrew", "andy", "drew"],
  ["charles", "charlie", "chuck"], ["susan", "sue", "suzy"], ["angela", "angie"], ["patricia", "patty", "pat", "tricia"],
  ["james", "jim", "jimmy", "jimmie", "jamie"], ["michael", "mike", "mick"], ["william", "bill", "billy", "will", "willie"],
  ["robert", "bob", "bobby", "rob", "robbie"], ["richard", "rick", "ricky", "dick", "rich"], ["kenneth", "ken", "kenny"],
  ["daniel", "dan", "danny"], ["christopher", "chris"], ["matthew", "matt"], ["anthony", "tony"], ["timothy", "tim"],
  ["gregory", "greg"], ["jeffrey", "jeff"], ["stephen", "steven", "steve"], ["donald", "don", "donnie"], ["ronald", "ron", "ronnie"],
  ["samuel", "sam"], ["benjamin", "ben"], ["nicholas", "nick"], ["zachary", "zack", "zach"], ["katherine", "catherine", "kathy", "kate", "katie"],
  ["elizabeth", "liz", "beth", "betsy", "betty", "lisa"], ["margaret", "peggy", "maggie"], ["deborah", "debra", "debbie", "deb"],
  ["rebecca", "becky"], ["jennifer", "jenny", "jen"], ["frederick", "fred"], ["gerald", "jerry"], ["lawrence", "larry"],
  ["raymond", "ray"], ["douglas", "doug"], ["philip", "phillip", "phil"], ["alexander", "alex"], ["joshua", "josh"],
  ["peter", "pete"], ["leonard", "len", "lenny"], ["vincent", "vince", "vinney", "vinny"], ["woodrow", "woody"], ["harold", "hal"],
  ["henry", "hank"], ["john", "jack", "johnny"], ["jonathan", "jon"], ["randall", "randy"], ["terrence", "terry"], ["walter", "walt"],
];
const shortFor = (a, b) => SHORT.some((set) => set.includes(a) && set.includes(b));
const sameGiven = (a, b, sur) => shortFor(a, b) || sameFullName(`${a} ${sur}`, `${b} ${sur}`);

/**
 * Is this person on the page? The surname must be there, and next to it, in the
 * same entry, one of their given names (or a known short form: Bill for
 * William). "Rep. Marshall Rawson", "Rawson, Marshall" and "Marshall J. Rawson
 * (R)" all count; a Rawson with another first name does not.
 */
export function nameOnPage(name, page, { loose = false } = {}) {
  const p = nameParts(name);
  if (!p || !p.given.length) return false;
  const { tokens, at } = page;
  const last = p.surname.at(-1), joined = p.surname.join(""), sur = joined;
  const starts = [];
  for (const i of at.get(joined) ?? []) starts.push([i, i]);
  if (p.surname.length > 1) {
    for (const i of at.get(last) ?? []) {
      const s = i - (p.surname.length - 1);
      if (s >= 0 && p.surname.every((w, k) => tokens[s + k] === w)) starts.push([s, i]);
    }
  }
  if (last.includes("-")) for (const part of last.split("-").filter((x) => x.length > 2)) for (const i of at.get(part) ?? []) starts.push([i, i]);
  // Loose (the same first letter) is for proving someone is NOT there, and for
  // checking a page lists the chamber. Strict (the same name, or a short form
  // of it) is for proving a newcomer is.
  const isGiven = (t) => t && t.length > 1 && p.given.some((g) => (loose ? g[0] === t[0] : sameGiven(g, t, sur)));
  for (const [s, e] of starts) {
    // "Marshall J. Rawson": up to two words back, never across an entry.
    let run = "";
    for (let j = s - 1, n = 0; j >= 0 && n < 3; j--, n++) {
      if (tokens[j] === "|" || tokens[j] === ",") break;
      if (isGiven(tokens[j])) return true;
      run = tokens[j].length === 1 ? tokens[j] + run : ""; // "t j roberts"
      if (run.length > 1 && p.given.includes(run)) return true;
    }
    // "Rawson, Marshall J."
    if (tokens[e + 1] === ",") for (let k = e + 2; k <= e + 3 && k < tokens.length; k++) {
      if (tokens[k] === "|" || tokens[k] === ",") break;
      if (isGiven(tokens[k])) return true;
    }
  }
  return false;
}

/**
 * Does the page vouch for the chamber? Share of the members we expect to stay
 * (re-elected, or not up this cycle) that the page lists.
 * @param {string[]} continuing  their names
 */
export function vouch(continuing, page) {
  const missing = continuing.filter((n) => !nameOnPage(n, page, { loose: true }));
  const listed = continuing.length - missing.length;
  const coverage = continuing.length ? listed / continuing.length : 0;
  return { listed, coverage, missing, vouches: continuing.length >= MIN_CONTINUING && coverage >= MIN_COVERAGE };
}

/**
 * What the page says about one seat changing hands.
 *   "in"      every winner is listed and the outgoing member is not
 *   "both"    winner and outgoing member are both listed (page not updated yet,
 *             or a member who moved chambers): hold
 *   "absent"  a winner is not listed yet
 */
export function seatEvidence(seat, page) {
  const winners = String(seat.winner_name ?? "").split(/,\s*/).filter(Boolean);
  if (!winners.length || !winners.every((w) => nameOnPage(w, page))) return "absent";
  if (seat.incumbent_name && nameOnPage(seat.incumbent_name, page, { loose: true })) return "both";
  return "in";
}

/**
 * The one address on the page that is this person's: it carries their surname,
 * the rest of it is a title or their own first name, and nobody else we list
 * uses it. Printed on the chamber's page, never guessed.
 * @param {Set<string>} taken  lowercase addresses already on someone else's row
 */
export function emailFor(name, html, pageUrl, taken = new Set()) {
  const keys = surnameKeys(null, name);
  if (!keys.length) return null;
  // The member's own first name in any of its short forms: Tennessee prints
  // rep.andy.swafford@ for our Andrew Swafford.
  const given = [...new Set(givenNames(name, null, keys).flatMap((g) => [g, ...SHORT.filter((set) => set.includes(g)).flat()]))];
  let host = "";
  try { host = new URL(pageUrl).hostname.toLowerCase(); } catch { /* no host */ }
  const site = host.split(".").slice(-2).join(".");
  const fits = [...extractEmails(html).keys()].filter((e) => {
    const d = domainOf(e);
    const official = d.endsWith(".gov") || d.endsWith(".us") || (site && (d === site || d.endsWith(`.${site}`)));
    return official && carriesSurname(e, keys) && nameFits(e, keys, given) && !taken.has(e.toLowerCase());
  });
  return fits.length === 1 ? fits[0] : null;
}

/**
 * Links on a member list that lead to THIS member's own page: the link's text,
 * its aria-label or title, or an image's alt names them (strictly, the same
 * name or a short form of it). A JSON roster (Delaware) counts its record's
 * URL fields when the record names them. Most chambers print a member's
 * address only on that page, never on the list.
 * linkIndex() reads a page's links once; profileLinks() asks it about one member.
 * @returns {{href:string, page:ReturnType<typeof indexTokens>}[]}
 */
export function linkIndex(html, pageUrl) {
  const out = [];
  const abs = (href) => {
    try {
      const u = new URL(String(href).replace(/&amp;/g, "&").trim(), pageUrl);
      return /^https?:$/.test(u.protocol) && !/\.(pdf|jpe?g|png|gif|docx?)$/i.test(u.pathname) ? u.href : null;
    } catch { return null; }
  };
  const s = String(html ?? "").trimStart();
  if (s.startsWith("{") || s.startsWith("[")) {
    let data; try { data = JSON.parse(s); } catch { data = null; }
    const walk = (v) => {
      if (Array.isArray(v)) return v.forEach(walk);
      if (!v || typeof v !== "object") return;
      const text = Object.values(v).filter((x) => typeof x === "string" && !/^https?:/.test(x)).join(" ; ");
      const page = indexTokens(pageTokens(`<li>${text.replace(/[<>]/g, " ")}</li>`));
      for (const x of Object.values(v)) if (typeof x === "string" && /^https?:\/\//.test(x) && abs(x)) out.push({ href: abs(x), page });
      Object.values(v).filter((x) => x && typeof x === "object").forEach(walk);
    };
    walk(data);
    return out;
  }
  for (const m of s.matchAll(/<a\b([^>]*)>([\s\S]{0,2000}?)<\/a>/gi)) {
    const raw = /href\s*=\s*["']([^"']+)["']/i.exec(m[1])?.[1];
    if (!raw || /^(mailto|tel|javascript):|^#/i.test(raw.trim())) continue;
    const href = abs(raw);
    if (!href) continue;
    const labels = [...m[1].matchAll(/(?:aria-label|title)\s*=\s*["']([^"']+)["']/gi), ...m[2].matchAll(/alt\s*=\s*["']([^"']+)["']/gi)].map((x) => x[1]);
    out.push({ href, page: indexTokens(pageTokens(`<li>${m[2]}</li>${labels.map((l) => `<li>${l}</li>`).join("")}`)) });
  }
  return out;
}

/** @returns {string[]} the links in `index` that name this member, in page order */
export function profileLinks(index, name) {
  return [...new Set(index.filter((l) => nameOnPage(name, l.page)).map((l) => l.href))];
}

/**
 * Census → vacancy rows. A member missing from their chamber's own list on
 * MIN_VACANCY_MISSES daily reads in a row gets one row for review (kind
 * 'vacancy', status 'vacancy_review'); it never retires anyone. An open row
 * closes when the member is listed again or is no longer active.
 * @param {{legislator_id:string, misses:number, first_missed_on:string, url:string, cleared_on:string|null}[]} checks  after today's update
 * @param {Map<string, {id:string, state:string, role:string, district:string|null, full_name:string, active:boolean, multi?:boolean}>} members by id
 * @param {{id:string, incumbent_id:string}[]} openRows  open vacancy rows
 */
export const MIN_VACANCY_MISSES = 7;
export function vacancyPlan(checks, members, openRows) {
  const openBy = new Map(openRows.map((r) => [r.incumbent_id, r]));
  const open = [], close = [];
  for (const c of checks) {
    const m = members.get(c.legislator_id);
    const row = openBy.get(c.legislator_id);
    if (row && (c.cleared_on || !m?.active)) close.push({ id: row.id, why: c.cleared_on ? `listed again on ${c.cleared_on}` : "no longer active in our roster" });
    else if (!row && !c.cleared_on && m?.active && c.misses >= MIN_VACANCY_MISSES) {
      open.push({
        state: m.state, office: m.role, district: String(m.district ?? ""), seat: m.multi ? m.id : "",
        election_date: c.first_missed_on, kind: "vacancy", incumbent_id: m.id, incumbent_name: m.full_name, status: "vacancy_review",
        review_reason: `missing from the chamber's own member list on ${c.misses} daily reads in a row since ${c.first_missed_on}; check whether the seat is vacant. Nobody is retired on an absence.`,
        sources_md: `- Census: ${m.full_name} not listed on ${c.url} (first missed ${c.first_missed_on}, ${c.misses} reads in a row)`,
      });
    }
  }
  for (const r of openRows) if (!checks.some((c) => c.legislator_id === r.incumbent_id) && !members.get(r.incumbent_id)?.active) close.push({ id: r.id, why: "no longer active in our roster" });
  return { open, close };
}

/**
 * Alabama's member pages are built by JavaScript from the legislature's own
 * public GraphQL API, which also answers a plain GET (2026-11-28: 106 House,
 * 37 Senate, the November winners included).
 */
const alabama = (body) => `https://alison.legislature.state.al.us/graphql?query=${encodeURIComponent(
  `{legislativeMembers(where:{active:{eq:true},body:{eq:${body}}}){data{fullName district email}}}`)}`;

/**
 * North Dakota files each assembly under its own path ("70-2027"), and the new
 * one takes office on December 1 of the election year. Its chamber lists come
 * 16 to a page (2026-12-04: 94 House over 6 pages, 47 Senate over 3), and the
 * one page that lists everyone mixes both chambers, which reads a member who
 * moved from the House to the Senate as never having left.
 */
export function ndAssembly(day = new Date()) {
  const y = day.getUTCFullYear();
  const first = y % 2 ? y : day.getUTCMonth() === 11 ? y + 1 : y - 1;
  return `${(first - 1887) / 2}-${first}`;
}
const northDakota = (chamber, pages) => Array.from({ length: pages }, (_, i) =>
  `https://ndlegis.gov/assembly/${ndAssembly()}/regular/members/${chamber}${i ? `?page=${i}` : ""}`);

/** Official member lists to try when the pages openstates/people cites are gone or built by JavaScript. */
export const SEED_PAGES = {
  "AL-state_house": [alabama("House")],
  "AL-state_senate": [alabama("Senate")],
  "AR-state_house": ["https://www.arkleg.state.ar.us/Legislators/List"],
  "AR-state_senate": ["https://www.arkleg.state.ar.us/Legislators/List"],
  "DE-state_house": [{ url: "https://legis.delaware.gov/json/House/GetRepresentatives", method: "POST" }],
  "DE-state_senate": [{ url: "https://legis.delaware.gov/json/Senate/GetSenators", method: "POST" }],
  "FL-state_house": ["https://www.flhouse.gov/representatives"],
  // Indiana: the chamber site is built by JavaScript; each caucus lists its own members.
  "IN-state_house": ["https://www.indianahouserepublicans.com/index.php?src=directory&view=members&submenu=member_listing&srctype=members_lister&pos=0,100,100", "https://indianahousedemocrats.org/members"],
  "IN-state_senate": ["https://www.indianasenaterepublicans.com/senators", "https://www.indianasenatedemocrats.org/senators/"],
  "ND-state_house": northDakota("house", 6),
  "ND-state_senate": northDakota("senate", 3),
  "OK-state_house": ["https://www.okhouse.gov/representatives"],
};

/** Years named in a URL. A later "year" is an id: …/2021/legislators/senate/2096 is a 2021 page. */
export const yearsIn = (url, year) => [...String(url).matchAll(/(?<!\d)(20\d\d)(?!\d)/g)].map((m) => Number(m[1])).filter((y) => y <= year + 1);

/** A member list from openstates/people that names an old session ("2023/2023R") is a past roster, not today's. */
export function pastSession(url, year) {
  const years = yearsIn(url, year);
  return years.length > 0 && Math.max(...years) < year - 1;
}
