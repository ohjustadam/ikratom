/**
 * insite-pages.mjs — pure parsers for the pages of a Legistar city site
 * (Granicus calls the product "InSite"): Calendar.aspx, MeetingDetail.aspx,
 * Departments.aspx, DepartmentDetail.aspx and PersonDetail.aspx.
 *
 * WHY (2026-12-19): the central API (webapi.legistar.com) and every
 * <city>.legistar.com site answer our scripts with an Akamai "Access Denied".
 * New York City serves the same pages from its own domain and does not block us.
 * The rows are in the HTML as plain ASP.NET grids, so no browser is needed.
 *
 * Every parser returns null when the grid it needs is missing. That is a page
 * shape change (or an error page), and the caller must report it as a failure:
 * an empty list would look exactly like a quiet week.
 *
 * Meetings and agenda items come back with the webapi's own field names, so
 * kratomItems() and buildMeetingRow() read both sources the same way.
 */

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”" };

export function decodeEntities(s) {
  return String(s ?? "").replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, e) => {
    if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? all;
    const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
  });
}

/** Cell or label HTML → one line of text. */
export const textOf = (html) => decodeEntities(String(html ?? "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

/** "12/17/2026" → "2026-12-17"; anything else → null. */
export function usDate(s) {
  const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(String(s ?? ""));
  return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : null;
}

/** First link in a cell whose element id ends in `suffix`, made absolute. */
function linkIn(html, suffix, base) {
  for (const [tag] of String(html ?? "").matchAll(/<a\b[^>]*>/gi)) {
    if (!new RegExp(`\\bid="[^"]*_${suffix}"`).test(tag)) continue;
    const href = /\bhref="([^"]*)"/i.exec(tag)?.[1];
    if (!href || href === "#") return null;
    try { return new URL(decodeEntities(href), base).href; } catch { return null; }
  }
  return null;
}

/**
 * One RadGrid as { rows, counts }: rows are { [header]: cellHtml }, counts are
 * the "N records" totals printed on the page. Null when the grid isn't there.
 */
export function parseGrid(html, gridId) {
  const page = String(html ?? "");
  const start = page.search(new RegExp(`<table\\b[^>]*\\bid="[^"]*_${gridId}_ctl00"`));
  if (start < 0) return null;
  const rowRx = new RegExp(`<tr\\b[^>]*\\bid="[^"]*_${gridId}_ctl00__\\d+"[^>]*>([\\s\\S]*?)</tr>`, "gi");
  const bodies = [...page.matchAll(rowRx)].map((m) => m[1]);
  const headEnd = bodies.length ? page.search(new RegExp(`<tr\\b[^>]*\\bid="[^"]*_${gridId}_ctl00__0"`)) : page.length;
  const headers = [...page.slice(start, headEnd).matchAll(/<th\b[^>]*class="rgHeader[^"]*"[^>]*>([\s\S]*?)<\/th>/gi)].map((m) => textOf(m[1]));
  const rows = bodies.map((b) => {
    const row = {};
    [...b.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].forEach((c, i) => { if (headers[i]) row[headers[i]] = c[1]; });
    return row;
  });
  return { rows, counts: [...page.matchAll(/>\s*(\d+) records?\s*</gi)].map((m) => Number(m[1])) };
}

/**
 * Calendar.aspx → { events, complete(from) }.
 * The page holds at most 100 rows, newest first, so a window is only covered
 * when the oldest row on the page is on or before its first day.
 */
export function parseCalendar(html, base) {
  const grid = parseGrid(html, "gridCalendar");
  if (!grid) return null;
  const events = [];
  for (const r of grid.rows) {
    const date = usDate(textOf(r["Meeting Date"]));
    const detail = linkIn(r["Meeting Details"], "hypMeetingDetail", base);
    if (!date) continue;
    const time = textOf(r["Meeting Time"]);
    const [place, ...rest] = String(r["Meeting Location"] ?? "").split(/<br\s*\/?>/i);
    const note = textOf(rest.join(" "));
    const id = detail ? new URL(detail).searchParams.get("ID") : null;
    const guid = detail ? new URL(detail).searchParams.get("GUID") : null;
    events.push({
      EventId: id ? Number(id) : null,
      EventBodyName: textOf(r["Name"]) || null,
      EventDate: `${date}T00:00:00`,
      EventTime: /\d/.test(time) ? time : null,
      EventLocation: textOf(place) || null,
      EventTopic: textOf(r["Meeting Topic"]) || null,
      EventAgendaFile: linkIn(r["Agenda"], "hypAgenda", base),
      // The clerk's own link, without the empty Options/Search parameters.
      EventInSiteURL: id && guid ? new URL(`MeetingDetail.aspx?ID=${id}&GUID=${guid}`, base).href : detail,
      // "Deferred" is printed where the time goes; other notices sit under the place.
      EventOff: /\b(deferred|cancell?ed|postponed)\b/i.exec(`${time} ${note}`)?.[1].toLowerCase() ?? null,
    });
  }
  const dates = events.map((e) => e.EventDate);
  const total = Math.max(0, ...grid.counts);
  return {
    events,
    complete: (from) => total <= grid.rows.length
      || (dates.every((d, i) => i === 0 || d <= dates[i - 1]) && dates.at(-1).slice(0, 10) <= from),
  };
}

/** MeetingDetail.aspx → agenda items in the webapi's /eventitems shape. */
export function parseMeetingItems(html) {
  const grid = parseGrid(html, "gridMain");
  if (!grid) return null;
  return grid.rows
    .map((r) => {
      const name = textOf(r["Name"]);
      const note = textOf(r["Agenda Note"]);
      return {
        EventItemTitle: name || note,
        EventItemMatterFile: textOf(r["File #"]) || null,
        EventItemAgendaNote: [name ? note : "", textOf(r["Summary"])].filter(Boolean).join(" · ") || null,
      };
    })
    .filter((i) => i.EventItemTitle || i.EventItemAgendaNote);
}

/** Departments.aspx → link to the page of the body called `name`, or null. */
export function findDepartmentUrl(html, name, base) {
  const grid = parseGrid(html, "gridMain");
  const row = grid?.rows.find((r) => textOf(r["Department Name"]).toLowerCase() === name.toLowerCase());
  return row ? linkIn(row["Department Name"], "hypBody", base) : null;
}

/** DepartmentDetail.aspx → { members, complete }. */
export function parseMembers(html, base) {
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
  // A paged grid would read as "everyone else left office", so say when rows are missing.
  return { members, complete: grid.rows.length > 0 && grid.counts.includes(grid.rows.length) };
}

/** PersonDetail.aspx → the address the clerk prints, or null. */
export function parsePersonEmail(html) {
  const m = /<a\b[^>]*\bid="[^"]*_hypEmail"[^>]*\bhref="mailto:([^"?]+)/i.exec(String(html ?? ""));
  const email = m ? decodeEntities(m[1]).trim() : "";
  return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email) ? email : null;
}
