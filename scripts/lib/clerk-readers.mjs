/**
 * clerk-readers.mjs — the cities we read from their own clerk system instead of
 * webapi.legistar.com, which has blocked every script since ~2026-10-24.
 *
 * Both accept our named client (checked 2026-12-19). The other tenants'
 * <city>.legistar.com sites refuse it, so they stay on the webapi path and are
 * reported as blocked. Do not add a city by sending a browser's user agent:
 * that is getting round bot detection on an official records site.
 *
 * A reader is { label, rosterUrl, meetings({from, until}), items(event),
 * roster({todayIso}) }. meetings/items return { data } or { fail }; items may
 * also return { pending: true } when no agenda has been published yet, and
 * { files } for agendas read as PDFs, whose text has no item rows to count.
 */
import { classifyFailure, kratomExcerpts } from "./legistar-events.mjs";
import { fetchPdfText } from "./page-text.mjs";
import { readingOrderName, nameParts } from "./official-names.mjs";
import { parseCalendar, parseMeetingItems, findDepartmentUrl, parseMembers, parsePersonEmail } from "./insite-pages.mjs";
import { CHICAGO_API, CHICAGO_SITE, chicagoEvent, chicagoItems, chicagoMembers } from "./chicago-clerk.mjs";

const UA = "iKratom Civic Data (contact@ikratom.org)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** GET text, one retry on a timeout or 5xx. → { text } | { fail } */
async function getText(url, { tries = 2, timeoutMs = 30_000 } = {}) {
  let fail = "error";
  for (let i = 0; i < tries; i++) {
    if (i) await sleep(1500);
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { "User-Agent": UA } });
      const text = await res.text();
      if (res.ok) return { text };
      fail = classifyFailure(res.status, text);
      if (res.status < 500) break;
    } catch (e) {
      fail = e?.name === "TimeoutError" ? "timeout" : "error";
    }
  }
  return { fail };
}

async function getJson(url) {
  const r = await getText(url);
  if (r.fail) return r;
  try { return { data: JSON.parse(r.text) }; } catch { return { fail: "bad-shape" }; }
}

/** Run `fn` over `list`, `width` at a time. */
async function pool(list, width, fn) {
  const queue = [...list.entries()];
  await Promise.all(Array.from({ length: width }, async () => {
    for (let n = queue.shift(); n; n = queue.shift()) await fn(n[1], n[0]);
  }));
}

/** Shared tail: clerk members → the officials shape fetchLegistarOfficials returns. */
function toOfficials(members, { body, system, rosterUrl, today }) {
  return members
    .filter((m) => nameParts(m.name) && !/\bvacan(t|cy)\b/i.test(m.name))
    .map((m) => ({
      full_name: readingOrderName(m.name),
      role: "city_council",
      title: m.title ?? "Council Member",
      district: m.district,
      email: m.email ?? null,
      phone: m.phone ?? null,
      website: m.website ?? null,
      party: m.party ?? null,
      term_end_date: m.end ?? null,
      source_url: rosterUrl,
      source_note: `${system} (official ${body} roster), retrieved ${today}`,
      clerk_system: system,
      // The address page failed to load: the caller must not read "no email" as "email removed".
      contact_unread: m.contactUnread === true,
    }));
}

const NYC = "https://legistar.council.nyc.gov/";
const nyc = {
  label: "NYC Council Legistar",
  rosterUrl: `${NYC}People.aspx`,
  async meetings({ from, until }) {
    const page = await getText(`${NYC}Calendar.aspx`);
    if (page.fail) return page;
    const cal = parseCalendar(page.text, NYC);
    if (!cal || cal.events.length === 0) return { fail: "bad-shape" };
    if (!cal.complete(from)) return { fail: "window-not-covered" };
    return { data: cal.events.filter((e) => e.EventDate.slice(0, 10) >= from && e.EventDate.slice(0, 10) <= until) };
  },
  async items(event) {
    if (!event.EventInSiteURL) return { pending: true };
    const page = await getText(event.EventInSiteURL);
    if (page.fail) return page;
    const items = parseMeetingItems(page.text);
    if (!items) return { fail: "bad-shape" };
    // The calendar's own topic line can name the subject before items are posted.
    if (event.EventTopic) items.push({ EventItemTitle: event.EventTopic });
    return { data: items };
  },
  async roster({ todayIso, width = 3 }) {
    const body = "City Council";
    const today = todayIso.slice(0, 10);
    const list = await getText(`${NYC}Departments.aspx`);
    if (list.fail) return { error: `legistar ${list.fail}` };
    const url = findDepartmentUrl(list.text, body, NYC);
    if (!url) return { error: `no "${body}" on Departments.aspx` };
    const page = await getText(url, { timeoutMs: 45_000 });
    if (page.fail) return { error: `members: ${page.fail}` };
    const parsed = parseMembers(page.text, NYC);
    if (!parsed) return { error: "members: bad-shape" };
    if (!parsed.complete) return { error: "members: the page does not show the whole roster" };
    const sitting = parsed.members.filter((m) => (!m.start || m.start <= today) && (!m.end || m.end >= today));
    await pool(sitting, width, async (m) => {
      const p = m.detailUrl ? await getText(m.detailUrl) : { fail: "no-link" };
      if (p.fail) m.contactUnread = true;
      else m.email = parsePersonEmail(p.text);
      // The rest of the database says "Democratic", not "Democrat".
      if (m.party === "Democrat") m.party = "Democratic";
    });
    const officials = toOfficials(sitting, { body, system: this.label, rosterUrl: this.rosterUrl, today });
    return officials.length ? { ok: true, officials, body, rosterUrl: this.rosterUrl } : { error: `no current members for body "${body}"` };
  },
};

const chicago = {
  label: "Chicago City Clerk eLMS",
  rosterUrl: `${CHICAGO_SITE}/Legislative-Members/`,
  async meetings({ from, until }) {
    // Meeting times are UTC; a day's padding each side keeps late-evening local
    // meetings, then the local date decides.
    const pad = (d, n) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);
    const filter = encodeURIComponent(`date ge ${from}T00:00:00Z and date le ${pad(until, 1)}T12:00:00Z`);
    const r = await getJson(`${CHICAGO_API}/meeting-agenda?filter=${filter}&sort=${encodeURIComponent("date asc")}&top=200`);
    if (r.fail) return r;
    if (!Array.isArray(r.data?.data)) return { fail: "bad-shape" };
    if ((r.data.meta?.count ?? 0) > r.data.data.length) return { fail: "window-not-covered" };
    const localDay = (iso) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date(iso));
    return { data: r.data.data.filter((m) => m.date && localDay(m.date) >= from && localDay(m.date) <= until).map(chicagoEvent) };
  },
  async items(event) {
    const r = await getJson(`${CHICAGO_API}/meeting-agenda/${event.EventId}`);
    if (r.fail) return r;
    if (!r.data?.meetingId) return { fail: "bad-shape" };
    const items = chicagoItems(r.data);
    let files = 0;
    for (const path of event.EventAgendaFiles.slice(0, 4)) {
      const text = await fetchPdfText(path, { maxChars: 400_000 });
      if (!text) continue; // scanned image, or the file didn't load
      files++;
      items.push(...kratomExcerpts(text));
    }
    if (files || items.length) return { data: items, files };
    return event.EventAgendaFiles.length ? { fail: "agenda-unreadable" } : { pending: true };
  },
  async roster({ todayIso }) {
    const body = "City Council";
    const today = todayIso.slice(0, 10);
    const r = await getJson(`${CHICAGO_API}/body?filter=${encodeURIComponent(`body eq '${body}'`)}`);
    if (r.fail) return { error: `clerk API: ${r.fail}` };
    const record = r.data?.data?.find?.((b) => b.body === body);
    if (!record) return { error: `clerk API: no "${body}" record` };
    const officials = toOfficials(chicagoMembers(record, today), { body, system: this.label, rosterUrl: this.rosterUrl, today });
    return officials.length ? { ok: true, officials, body, rosterUrl: this.rosterUrl } : { error: `no current members for body "${body}"` };
  },
};

const READERS = { nyc, chicago };

/** The clerk-site reader for a webapi client code, or null when that city is webapi-only. */
export const clerkReaderFor = (client) => (Object.hasOwn(READERS, client ?? "") ? READERS[client] : null);
