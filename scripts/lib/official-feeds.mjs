/**
 * official-feeds.mjs: where each chamber publishes its own member list, and how
 * to turn the few that come as a zip, a spreadsheet or a history file into
 * something official-list.mjs can read. Found 2026-12-22 by reading each
 * legislature's site; all of them answer a plain, honest request.
 *
 * NEW TERMS MOVE THE ADDRESS. Several states file each legislature under its
 * own number (Alaska's 34th, Illinois' 104th). A feed names the first odd year
 * of the current legislature as {odd}, its second year as {even}, and a
 * running number as {n:34@2025}; expand() fills them in for the day, so the
 * address turns over on the chamber's own handover day without anyone editing
 * it.
 *
 * Refuse automated readers, so never read here: Georgia, Oklahoma's Senate,
 * New York's Senate. Never read at all: Nevada's legislature site (owner rule).
 */
import { zipEntries } from "./zip-entries.mjs";

/** The first (odd) year of the legislature sitting on `day`, given the day the newest one takes over. */
export function legislatureYear(day, handover = null) {
  const y = Number(day.slice(0, 4));
  if (y % 2 === 0) return handover && handover.startsWith(`${y}-`) && day >= handover ? y + 1 : y - 1;
  const starts = handover && handover.startsWith(`${y}-`) ? handover : `${y}-01-01`;
  return handover && handover.startsWith(`${y - 1}-`) ? y : day >= starts ? y : y - 2;
}

/** Fill {odd}, {even} and {n:N@Y} for the legislature whose first year is `odd`. */
export const expand = (url, odd) => url
  .replaceAll("{odd}", String(odd)).replaceAll("{even}", String(odd + 1))
  .replace(/\{n:(\d+)@(\d+)\}/g, (_, n, y) => String(Number(n) + (odd - Number(y)) / 2));

const NH = "https://gc.nh.gov/downloads/Members.txt";
const AK = "https://www.akleg.gov/publicservice/basis/members?minifyresult=false&session={n:34@2025}&json=true";
const CT = "https://www.cga.ct.gov/ftp/pub/data/LegislatorDatabase.csv";
const MT = { url: "https://api.legmt.gov/legislators/v1/legislators", as: "mt-terms" };
const NJ = { url: "https://pub.njleg.state.nj.us/leg-databases/{njyear}data/DB{njyear}_TEXT.zip", as: "nj-roster" };
const VT = "https://legislature.vermont.gov/people/loadAll/{even}";
const DC = "https://dccouncil.gov/councilmembers/";

/** state-office → the chamber's own list(s). Read before any page openstates/people cites. */
export const FEEDS = {
  "AK-state_house": [AK], "AK-state_senate": [AK],
  "CT-state_house": [CT], "CT-state_senate": [CT],
  "DC-state_senate": [DC],
  "HI-state_house": ["https://data.capitol.hawaii.gov/legislature/legislators.aspx?chamber=H"],
  "HI-state_senate": ["https://data.capitol.hawaii.gov/legislature/legislators.aspx?chamber=S"],
  "IL-state_house": ["https://ftp.ilga.gov/Members/{n:104@2025}HouseMembers.xml"],
  "IL-state_senate": ["https://ftp.ilga.gov/Members/{n:104@2025}SenateMembers.xml"],
  "MD-state_house": ["https://mgaleg.maryland.gov/mgawebsite/Members/Index/house"],
  "MD-state_senate": ["https://mgaleg.maryland.gov/mgawebsite/Members/Index/senate"],
  "ME-state_house": ["https://legislature.maine.gov/house/house/MemberProfiles"],
  "ME-state_senate": ["https://legislature.maine.gov/senate/senators"],
  "MI-state_house": ["https://www.house.mi.gov/AllRepresentatives"],
  "MI-state_senate": ["https://senate.michigan.gov/senators/all-senators/"],
  "MO-state_house": ["https://house.mo.gov/MemberGridCluster.aspx"],
  "MT-state_house": [MT], "MT-state_senate": [MT],
  "NH-state_house": [NH], "NH-state_senate": [NH],
  "NJ-state_house": [NJ], "NJ-state_senate": [NJ],
  "NY-state_house": ["https://nyassembly.gov/mem/"],
  "PA-state_house": ["https://www.palegis.us/house/members"],
  "PA-state_senate": ["https://www.palegis.us/senate/members"],
  "RI-state_house": [{ url: "https://webserver.rilegislature.gov/HVotes/representatives.xlsx", as: "xlsx" }],
  "RI-state_senate": [{ url: "https://webserver.rilegislature.gov/SVotes/senators.xls", as: "xls" }],
  "SD-state_house": [{ url: "https://sdlegislature.gov/api/Sessions", as: "sd-session" }],
  "SD-state_senate": [{ url: "https://sdlegislature.gov/api/Sessions", as: "sd-session" }],
  "TX-state_house": ["https://house.texas.gov/members"],
  "VA-state_house": ["https://house.vga.virginia.gov/members"],
  "VA-state_senate": ["https://apps.senate.virginia.gov/Senator/index.php"],
  "VT-state_house": [VT], "VT-state_senate": [VT],
  "WY-state_house": ["https://lsoservice.wyoleg.gov/api/legislator/{odd}/H"],
  "WY-state_senate": ["https://lsoservice.wyoleg.gov/api/legislator/{odd}/S"],
};

/** The feeds of one chamber on `day`, addresses filled in. */
export function feedsFor(key, day, handover = null) {
  const odd = legislatureYear(day, handover), y = Number(day.slice(0, 4));
  // New Jersey elects in odd years: its legislature runs from January of an even year.
  const nj = y % 2 === 0 ? (day.slice(5) < "01-15" ? y - 2 : y) : y - 1;
  return (FEEDS[key] ?? []).map((f) => (typeof f === "string" ? { url: f } : f))
    .map((f) => ({ ...f, url: expand(f.url, odd).replaceAll("{njyear}", String(nj)) }));
}

const unxml = (s) => String(s ?? "").replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&").trim();

/** The first sheet of an .xlsx as tab-separated text, header line first. */
export function sheetText(buf) {
  const files = new Map(zipEntries(buf, (n) => n === "xl/sharedStrings.xml" || /^xl\/worksheets\/sheet1\.xml$/.test(n)).map((e) => [e.name, e.data.toString("utf8")]));
  const strings = [...(files.get("xl/sharedStrings.xml") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => unxml([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")));
  const rows = [];
  for (const r of (files.get("xl/worksheets/sheet1.xml") ?? "").matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const c of r[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const col = [...c[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      const raw = /<v>([\s\S]*?)<\/v>/.exec(c[3] ?? "")?.[1] ?? unxml(/<is>([\s\S]*?)<\/is>/.exec(c[3] ?? "")?.[1] ?? "");
      row[col] = (/t="s"/.test(c[2]) ? strings[Number(raw)] ?? "" : unxml(raw)).replace(/\s+/g, " ");
    }
    if (row.some(Boolean)) rows.push(Array.from(row, (x) => x ?? ""));
  }
  return tabbed(rows);
}

/** Rows as tab-separated text. The header is the first line that names a district; anything above it is a title. */
function tabbed(rows) {
  const start = Math.max(0, rows.findIndex((r) => r.some((x) => /district/i.test(x ?? ""))));
  const width = Math.max(...rows.map((r) => r.length), 0);
  return rows.slice(start).map((r) => Array.from({ length: Math.max(width, 4) }, (_, i) => r[i] ?? "").join("\t")).join("\n");
}

/**
 * The first sheet of an old binary .xls (Rhode Island's Senate still saves
 * one) as tab-separated text: the "Workbook" stream of the OLE container, its
 * shared strings, and the cells that point at them. Text and numbers only.
 */
export function oldSheetText(buf) {
  if (buf.readUInt32LE(0) !== 0xe011cfd0) throw new Error("not an .xls");
  const size = 1 << buf.readUInt16LE(30), at = (n) => (n + 1) * size, END = 0xfffffffa;
  const fat = [];
  for (let i = 0; i < Math.min(109, buf.readUInt32LE(44)); i++) { const p = at(buf.readUInt32LE(76 + i * 4)); for (let j = 0; j < size; j += 4) fat.push(buf.readUInt32LE(p + j)); }
  const chain = (n) => { const out = []; for (let k = 0; n < END && k < 100_000; k++, n = fat[n]) out.push(buf.subarray(at(n), at(n) + size)); return Buffer.concat(out); };
  const dir = chain(buf.readUInt32LE(48));
  let book = null;
  for (let p = 0; p + 128 <= dir.length; p += 128) if (/^(Workbook|Book)$/.test(dir.toString("utf16le", p, p + Math.max(0, dir.readUInt16LE(p + 64) - 2)))) book = chain(dir.readUInt32LE(p + 116)).subarray(0, dir.readUInt32LE(p + 120));
  if (!book) throw new Error("no workbook in the .xls");
  const strings = [], cells = new Map();
  let sheet = -1, sst = null;
  const put = (r, c, v) => (cells.get(r) ?? cells.set(r, []).get(r))[c] = String(v).replace(/\s+/g, " ").trim();
  const rk = (n) => { let v; if (n & 2) v = n >> 2; else { const b = Buffer.alloc(8); b.writeInt32LE(n & ~3, 4); v = b.readDoubleLE(0); } return n & 1 ? v / 100 : v; };
  const readStrings = (parts) => {
    // A string may run over into the next record, which then starts with its own one-byte width flag.
    let part = 0, p = 8;
    const more = () => { while (part < parts.length && p >= parts[part].length) { p -= parts[part].length; part++; } return part < parts.length; };
    const u8 = () => { more(); return parts[part][p++]; }, u16 = () => u8() | (u8() << 8), u32 = () => u16() + u16() * 65536;
    for (let n = parts[0].readUInt32LE(4); n > 0 && more(); n--) {
      const len = u16(); let flag = u8();
      const runs = flag & 8 ? u16() : 0, ext = flag & 4 ? u32() : 0;
      let text = "", wide = flag & 1;
      for (let i = 0; i < len; i++) {
        if (p >= parts[part].length) { part++; p = 0; flag = parts[part]?.[p++] ?? 0; wide = flag & 1; }
        text += String.fromCharCode(wide ? u16() : u8());
      }
      strings.push(text);
      p += runs * 4 + ext;
    }
  };
  for (let p = 0; p + 4 <= book.length;) {
    const type = book.readUInt16LE(p), len = book.readUInt16LE(p + 2), d = book.subarray(p + 4, p + 4 + len);
    p += 4 + len;
    if (sst && type !== 0x3c) { readStrings(sst); sst = null; }
    if (type === 0x809 && d.readUInt16LE(2) === 0x10) sheet++;
    else if (type === 0xfc) sst = [d];
    else if (type === 0x3c && sst) sst.push(d);
    else if (sheet !== 0) continue;
    else if (type === 0xfd) put(d.readUInt16LE(0), d.readUInt16LE(2), strings[d.readUInt32LE(6)] ?? "");
    else if (type === 0x203) put(d.readUInt16LE(0), d.readUInt16LE(2), d.readDoubleLE(6));
    else if (type === 0x27e) put(d.readUInt16LE(0), d.readUInt16LE(2), rk(d.readInt32LE(6)));
    else if (type === 0xbd) for (let i = 0, c = d.readUInt16LE(2); 4 + i * 6 + 6 <= d.length - 2; i++) put(d.readUInt16LE(0), c + i, rk(d.readInt32LE(6 + i * 6)));
  }
  return tabbed([...cells].sort((a, b) => a[0] - b[0]).map(([, r]) => Array.from(r, (x) => x ?? "")).filter((r) => r.some(Boolean)));
}

/**
 * Montana keeps each person's latest term only, so between an election and the
 * handover day the list is half old, half new, and too short to be believed.
 * From the handover day it is the whole chamber: the sitting legislature's
 * terms that have not ended (a departing senator's ends on the day itself).
 */
export function montanaNow(data, office, day) {
  const chamber = office === "state_house" ? "HOUSE" : "SENATE";
  const out = [];
  for (const p of data) {
    const sitting = (p.legislativeTerms ?? []).filter((x) => x.legislature?.startDate <= day && x.legislature?.endDate >= day && (!x.endDate || x.endDate > day));
    const t = sitting.find((x) => (x.chamber ?? x.district?.chamber) === chamber);
    if (t) out.push({ name: `${p.displayName || p.firstName} ${p.lastName}`, district: String(t.district?.number ?? ""), party: t.politicalParty?.name ?? "", email: p.emailAddress ?? "", phone: p.phoneNumber ?? "" });
  }
  return out;
}

/**
 * A fetched feed as text the list reader knows.
 * @param {{as?:string}} spec
 * @param {Buffer} buf
 * @param {{office:string, day:string, get:(url:string)=>Promise<Buffer>}} ctx
 */
export async function feedText(spec, buf, { office, day, get }) {
  if (spec.as === "xlsx") return sheetText(buf);
  if (spec.as === "xls") return oldSheetText(buf);
  if (spec.as === "nj-roster") {
    const file = zipEntries(buf, (n) => /roster\.txt$/i.test(n))[0];
    if (!file) throw new Error("no roster in the zip");
    const [head, ...lines] = file.data.toString("latin1").split(/\r?\n/);
    const house = office === "state_house" ? "A" : "S";
    return [head, ...lines.filter((l) => new RegExp(`^\\d+,"${house}"`).test(l) && /,"Active",/i.test(l))].join("\n");
  }
  if (spec.as === "mt-terms") { const d = JSON.parse(buf.toString("utf8")); return JSON.stringify(montanaNow(Array.isArray(d) ? d : d.content, office, day)); }
  if (spec.as === "sd-session") {
    const now = JSON.parse(buf.toString("utf8")).filter((s) => String(s.StartDate).slice(0, 10) <= day).sort((a, b) => (a.StartDate < b.StartDate ? 1 : -1))[0];
    const members = JSON.parse((await get(`https://sdlegislature.gov/api/SessionMembers/Session/${now.SessionId}`)).toString("utf8"));
    const type = office === "state_house" ? "H" : "S";
    return JSON.stringify(members.filter((m) => m.MemberType === type && !m.InactiveDate).map((m) => ({ name: `${m.FirstName} ${m.LastName}`, district: m.District, party: m.PartyName, email: m.EmailState ?? "", phone: m.CapitolPhone ?? "" })));
  }
  return textOfBytes(buf);
}

/** UTF-8, or Latin-1 when the bytes are not UTF-8 (New Hampshire's file). */
export function textOfBytes(buf) {
  const t = buf.toString("utf8");
  return t.includes("\uFFFD") && !buf.includes("\uFFFD") ? buf.toString("latin1") : t;
}
