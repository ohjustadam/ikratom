import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as site from "../scripts/lib/insite-pages.mjs";
import * as chi from "../scripts/lib/chicago-clerk.mjs";
import { clerkReaderFor, nycMayorName } from "../scripts/lib/clerk-readers.mjs";
import { kratomItems, kratomExcerpts, buildMeetingRow, classifyFailure, scanStatus, CONF_STRONG, CONF_WEAK } from "../scripts/lib/legistar-events.mjs";
import { discoverTenant, probedDuringBlock, LegistarBlockedError } from "../scripts/lib/legistar-resolver.mjs";
import { fetchLegistarOfficials, refreshFields, absenceMeansGone } from "../scripts/lib/legistar-officials.mjs";
import { readingOrderName } from "../scripts/lib/official-names.mjs";
import * as live from "../src/lib/city-clerk-rosters";

/**
 * webapi.legistar.com and every <city>.legistar.com site have refused our
 * scripts since ~2026-10-24. New York City and Chicago are read from the
 * clerk's own site instead. Fixtures are trimmed from the real pages.
 */
const fx = (f: string) => readFileSync(join(__dirname, "fixtures", "clerk-sites", f), "utf8");
const BASE = "https://legistar.council.nyc.gov/";
const chicago = JSON.parse(fx("chicago.json"));
const AKAMAI = '<HTML><HEAD>\n<TITLE>Access Denied</TITLE>\n</HEAD><BODY>\n<H1>Access Denied</H1>\nYou don\'t have permission to access "http&#58;&#47;&#47;webapi&#46;legistar&#46;com&#47;" on this server.</BODY></HTML>';

const answer = (routes: (url: string) => [number, string] | undefined) =>
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL) => {
    const [status, body] = routes(String(u)) ?? [404, ""];
    return new Response(body, { status });
  }));
afterEach(() => vi.unstubAllGlobals());

describe("New York's calendar page", () => {
  const cal = site.parseCalendar(fx("nyc-calendar.html"), BASE)!;

  it("reads name, date, time, place and links for each meeting", () => {
    const m = cal.events.find((e) => e.EventBodyName === "Committee on Immigration")!;
    expect(m.EventDate).toBe("2027-01-28T00:00:00");
    expect(m.EventTime).toBe("1:00 PM");
    expect(m.EventLocation).toBe("250 Broadway - 8th Floor - Hearing Room 1");
    expect(m.EventTopic).toMatch(/Project Open Arms/);
    expect(m.EventInSiteURL).toMatch(/^https:\/\/legistar\.council\.nyc\.gov\/MeetingDetail\.aspx\?ID=\d+&GUID=[0-9A-F-]+$/);
    expect(m.EventAgendaFile).toMatch(/View\.ashx\?M=A&ID=/);
    expect(m.EventOff).toBeNull();
  });

  it("marks a deferred meeting as off, with no time", () => {
    const m = cal.events.find((e) => e.EventBodyName === "Committee on Contracts")!;
    expect(m.EventOff).toBe("deferred");
    expect(m.EventTime).toBeNull();
  });

  it("only claims a window the page reaches back to (it shows 100 of 736 rows)", () => {
    expect(cal.complete("2026-12-19")).toBe(true);
    expect(cal.complete("2026-08-01")).toBe(false);
  });

  it("returns null, not an empty list, when the grid is missing", () => {
    expect(site.parseCalendar(AKAMAI, BASE)).toBeNull();
    expect(site.parseMeetingItems("<html></html>")).toBeNull();
    expect(site.parseMembers("", BASE)).toBeNull();
  });
});

describe("a New York agenda reaches the detector", () => {
  const event = site.parseCalendar(fx("nyc-calendar.html"), BASE)!.events.find((e) => e.EventBodyName === "Committee on Health")!;
  const tenant = { client: "nyc", state: "NY", locality: "New York, NY", body: "City Council" };

  it("reads each item's name, file number and summary", () => {
    const items = site.parseMeetingItems(fx("nyc-meeting.html"))!;
    const bill = items.find((i) => i.EventItemMatterFile === "Int 1006-2026")!;
    expect(bill.EventItemTitle).toMatch(/cooling towers/i);
    expect(bill.EventItemAgendaNote).toMatch(/clean and disinfect/);
    expect(kratomItems(items)).toEqual([]);
  });

  it("files a publishable row when the item is about kratom, once per item", () => {
    // The real page, with the subject swapped: New York has no kratom agenda to replay.
    const page = fx("nyc-meeting.html").replaceAll("Cleaning and disinfection requirements for cooling towers", "Prohibiting the sale of kratom products");
    const hits = kratomItems(site.parseMeetingItems(page)!);
    expect(hits.filter((h) => h.title === "Prohibiting the sale of kratom products.")).toHaveLength(1);
    const row = buildMeetingRow(tenant, event, hits, "NYC Council Legistar")!;
    expect(row.ai_confidence).toBe(CONF_STRONG);
    expect(row.meeting_at).toBe("2026-12-17T15:00:00.000Z"); // 10:00 AM in New York
    expect(row.ai_notes).toMatch(/^NYC Council Legistar event \d+: /);
    expect(row.source_url).toMatch(/^https:\/\/legistar\.council\.nyc\.gov\//);
  });
});

describe("Chicago's clerk API", () => {
  it("maps meetings, keeping the published instant and only agenda files", () => {
    const [finance, noticeOnly, cancelled] = chicago.meetings.data.map(chi.chicagoEvent);
    expect(finance.EventBodyName).toBe("Committee on Finance");
    expect(finance.EventAgendaFiles).toHaveLength(1);
    expect(finance.EventInSiteURL).toMatch(/chicityclerkelms\.chicago\.gov\/Meeting\/\?meetingId=/);
    expect(noticeOnly.EventAgendaFiles).toEqual([]);
    expect(cancelled.EventOff).toBe("cancelled");
    const row = buildMeetingRow({ client: "chicago", state: "IL", locality: "Chicago, IL" }, finance, [{ title: "Kratom", strong: true }], "Chicago City Clerk eLMS")!;
    expect(row.meeting_at).toBe("2026-12-21T17:00:00.000Z"); // the PDF says 11:00 A.M.
  });

  it("reads agenda items once the clerk has entered them", () => {
    const items = chi.chicagoItems(chicago.detail);
    expect(items[0].EventItemMatterFile).toMatch(/^Or2026-/);
    expect(chi.chicagoItems({ agenda: { groups: [] } })).toEqual([]);
  });

  it("lists sitting alderpersons only: the former 27th ward member is not one", () => {
    const m = chi.chicagoMembers(chicago.body.data[0], "2026-12-19") as { name: string; district: string }[];
    expect(m.filter((x) => x.district === "27").map((x) => x.name)).toEqual(["Burnett, Walter R."]);
    expect(m.find((x) => x.district === "11")).toMatchObject({ title: "Alderperson", email: "Ward11@cityofchicago.org", end: "2027-05-16" });
  });
});

describe("kratom in a shop's name is not kratom policy", () => {
  it.each(["Awning(s) for CBD Kratom", "Grant(s) of privilege in public way for CBD Kratom - sign", "Issuance of permits for sign(s)/signboard(s) at 933 W Diversey Pkwy for CBD Kratom", "Sidewalk café for CBD Kratom"])("holds %s for a human", (title) => {
    const [h] = kratomItems([{ EventItemTitle: title }]);
    expect(h).toMatchObject({ strong: false, premises: true });
    const row = buildMeetingRow({ client: "chicago", state: "IL", locality: "Chicago, IL" }, { EventId: "x", EventUtc: "2026-12-21T17:00:00Z", EventInSiteURL: "https://x" }, [h])!;
    expect(row.ai_confidence).toBe(CONF_WEAK);
    expect(row.ai_notes).toMatch(/permit for a shop's premises, held for review/);
  });

  it.each(["Discussion regarding kratom", "Ordinance requiring a permit to sell kratom and warning signs in stores", "Amendment of Municipal Code to prohibit the sale of kratom"])("still passes %s", (title) => {
    expect(kratomItems([{ EventItemTitle: title }])[0].strong).toBe(true);
  });
});

describe("agenda PDFs", () => {
  it("quotes the text around a mention, and nothing when there is none", () => {
    const text = `${"Other business. ".repeat(60)}12. Ordinance to ban the sale of kratom products to minors. ${"More business. ".repeat(60)}`;
    const [q, ...rest] = kratomExcerpts(text);
    expect(rest).toEqual([]);
    expect(q.EventItemTitle).toMatch(/^….*Ordinance to ban the sale of kratom products to minors\..*…$/);
    expect(kratomItems([q])[0].strong).toBe(true);
    expect(kratomExcerpts("Nothing here.")).toEqual([]);
  });
});

describe("members: the script and the live site read the same page the same way", () => {
  const strip = (m: object[] | undefined) => JSON.parse(JSON.stringify(m));
  it("New York", () => {
    const a = site.parseMembers(fx("nyc-members.html"), BASE)!;
    const b = live.parseMembers(fx("nyc-members.html"), BASE)!;
    expect(strip(b.members)).toEqual(strip(a.members));
    expect(a.complete && b.complete).toBe(true);
    expect(a.members.find((m) => m.name === "Julie Menin")).toMatchObject({ district: "5", title: "Speaker", end: "2029-12-31", party: "Democrat" });
    expect(a.members.find((m) => m.name === "Carl Wilson")).toMatchObject({ district: "3", start: "2026-05-13" });
    expect(live.findDepartmentUrl(fx("nyc-departments.html"), "City Council", BASE)).toBe(site.findDepartmentUrl(fx("nyc-departments.html"), "City Council", BASE));
    expect(site.findDepartmentUrl(fx("nyc-departments.html"), "City Council", BASE)).toMatch(/DepartmentDetail\.aspx\?ID=\d+&GUID=/);
    expect(live.parsePersonEmail(fx("nyc-person.html"))).toBe("District38@council.nyc.gov");
    expect(site.parsePersonEmail(fx("nyc-person.html"))).toBe("District38@council.nyc.gov");
    expect(site.parsePersonEmail('<a id="x_hypEmail" href="mailto:"></a>')).toBeNull();
  });
  it("Chicago", () => {
    expect(strip(live.chicagoMembers(chicago.body.data[0], "2026-12-19"))).toEqual(strip(chi.chicagoMembers(chicago.body.data[0], "2026-12-19")));
    for (const n of ["Lee, Nicole T.", "Frank Scott, Jr.", "Cardona, Jr., Felix", "Vasquez, Andre, Jr.", "Alexa Avilés"]) expect(live.readingOrder(n)).toBe(readingOrderName(n));
  });
  it("a page missing rows is not a full roster", () => {
    const cut = fx("nyc-members.html").replace(/<span class="rmText">\d+ records<\/span>/g, '<span class="rmText">51 records</span>');
    expect(site.parseMembers(cut, BASE)!.complete).toBe(false);
    expect(live.parseMembers(cut, BASE)!.complete).toBe(false);
  });
  it("matches the two cities and nowhere else", () => {
    expect(live.clerkCityFor("NY", "New York, NY")).toBe("nyc");
    expect(live.clerkCityFor("IL", "Chicago, IL")).toBe("chicago");
    expect(live.clerkCityFor("IL", "Chicago Heights, IL")).toBeNull();
    expect(live.clerkCityFor("WA", "Seattle, WA")).toBeNull();
  });
});

describe("readers report failure instead of looking quiet", () => {
  it("New York: blocked, changed page, and window not covered are all failures", async () => {
    const nyc = clerkReaderFor("nyc")!;
    const win = { from: "2026-12-19", until: "2027-02-02" };
    answer(() => [403, AKAMAI]);
    expect(await nyc.meetings(win)).toEqual({ fail: "blocked" });
    answer(() => [200, "<html>new design</html>"]);
    expect(await nyc.meetings(win)).toEqual({ fail: "bad-shape" });
    answer(() => [200, fx("nyc-calendar.html")]);
    expect(await nyc.meetings({ ...win, from: "2026-08-01" })).toEqual({ fail: "window-not-covered" });
    const ok = await nyc.meetings(win) as { data: { EventBodyName: string }[] };
    expect(ok.data.map((e) => e.EventBodyName)).toEqual(["Committee on Immigration"]);
  });

  it("Chicago: no agenda file yet is pending, an unreadable one is a failure", async () => {
    const c = clerkReaderFor("chicago")!;
    const empty = JSON.stringify({ meetingId: "x", agenda: { groups: [] } });
    answer((u) => (u.includes("/meeting-agenda/") ? [200, empty] : [404, ""]));
    expect(await c.items({ EventId: "x", EventAgendaFiles: [] })).toEqual({ pending: true });
    expect(await c.items({ EventId: "x", EventAgendaFiles: ["https://files.example/scan.pdf"] })).toEqual({ fail: "agenda-unreadable" });
  });

  it("still lists the members when their address pages don't load", async () => {
    answer((u) => (u.includes("Departments.aspx") ? [200, fx("nyc-departments.html")] : u.includes("DepartmentDetail") ? [200, fx("nyc-members.html")] : [404, ""]));
    const r = await fetchLegistarOfficials({ client: "nyc", bodyHint: "City Council", subdomain: "council.nyc.gov", level: "municipal", todayIso: "2026-12-19T00:00:00Z" }) as { ok: true; officials: { email: string | null; party: string | null }[]; rosterUrl: string };
    expect(r.ok).toBe(true);
    expect(r.officials.every((o) => o.email === null)).toBe(true);
    expect(r.officials[0].party).toBe("Democratic");
    expect(r).toMatchObject({ missing: ["mayor"] }); // nyc.gov didn't answer: no mayor, and no guess
    expect(r.rosterUrl).toBe("https://legistar.council.nyc.gov/People.aspx");
  });

  it("every other tenant stays on the webapi path", () => {
    for (const c of ["seattle", "naperville", "toString", undefined]) expect(clerkReaderFor(c)).toBeNull();
  });
});

describe("the mayor comes with the council", () => {
  type Roster = { ok: true; missing?: string[]; officials: Record<string, string | null>[] };

  it("New York: named by the mayor's office page, with its contact page and no borrowed email", async () => {
    answer((u) => (u.includes("Departments.aspx") ? [200, fx("nyc-departments.html")] : u.includes("DepartmentDetail") ? [200, fx("nyc-members.html")] : u.includes("nyc.gov/mayors-office") ? [200, fx("nyc-mayor.html")] : [404, ""]));
    const r = await fetchLegistarOfficials({ client: "nyc", bodyHint: "City Council", subdomain: "council.nyc.gov", level: "municipal", todayIso: "2026-12-19T00:00:00Z" }) as unknown as Roster;
    expect(r.missing).toBeUndefined();
    expect(r.officials.filter((o) => o.role === "mayor")).toEqual([expect.objectContaining({
      full_name: "Zohran Mamdani", title: "Mayor", district: null, email: null, term_end_date: null,
      website: "https://www.nyc.gov/mayors-office/contact-the-mayor", source_url: "https://www.nyc.gov/mayors-office",
    })]);
  }, 15_000);

  it("New York: no name when the title and the headings disagree or the page changed", () => {
    expect(nycMayorName(fx("nyc-mayor.html"))).toBe("Zohran Mamdani");
    expect(nycMayorName("<title>Official Site of NYC Mayor Jane Roe - NYC</title><h2>Zohran Kwame Mamdani</h2>")).toBeNull();
    expect(nycMayorName("<title>Mayor's Office</title><h2>Latest News</h2>")).toBeNull();
    expect(nycMayorName(undefined)).toBeNull();
  });

  it("Chicago: the one active record the clerk files under Mayor, not a former one", async () => {
    expect(chicago.mayors.data.length).toBeGreaterThan(1); // the clerk keeps past mayors on file
    expect(chi.chicagoMayor(chicago.mayors.data)).toMatchObject({ name: "Johnson, Brandon", website: "https://www.chicago.gov/city/en/depts/mayor.html", email: null });
    expect(chi.chicagoMayor(chicago.mayors.data.map((p: object) => ({ ...p, isActive: true })))).toBeNull();
    expect(chi.chicagoMayor([])).toBeNull();
    answer((u) => (u.includes("/body") ? [200, JSON.stringify(chicago.body)] : u.includes("/person") ? [200, JSON.stringify(chicago.mayors)] : [404, ""]));
    const r = await fetchLegistarOfficials({ client: "chicago", bodyHint: "City Council", subdomain: "chicago", level: "municipal", todayIso: "2026-12-19T00:00:00Z" }) as unknown as Roster;
    expect(r.officials.filter((o) => o.role === "mayor").map((o) => o.full_name)).toEqual(["Brandon Johnson"]);
  });

  it("a council roster that lists no mayor never retires the mayor", () => {
    const council = [{ role: "city_council" }];
    expect(absenceMeansGone({ role: "mayor" }, council)).toBe(false);
    expect(absenceMeansGone({ role: "mayor" }, [...council, { role: "mayor" }])).toBe(true);
    expect(absenceMeansGone({ role: "city_council" }, council)).toBe(true);
  });
});

describe("refreshing an official already on file", () => {
  const onFile = { district: null, title: "President Pro Tempore" };
  const fresh = { email: "Ward39@cityofchicago.org", phone: null, website: null, district: "39", title: "Alderperson", title_listed: false, term_end_date: "2027-05-16" };

  it("a blank in the clerk's record never erases what we have", () => {
    expect(refreshFields(onFile, fresh)).toEqual({ email: "Ward39@cityofchicago.org", district: "39", term_end_date: "2027-05-16" });
    expect(refreshFields({ district: "5", title: null }, { ...fresh, email: null })).toEqual({ title: "Alderperson", term_end_date: "2027-05-16" });
  });

  it("keeps a term end we know when the source prints none, unless it has passed", () => {
    const blank = { ...fresh, term_end_date: null };
    expect(refreshFields({ ...onFile, term_end_date: "2099-05-17" }, blank)).not.toHaveProperty("term_end_date");
    expect(refreshFields({ ...onFile, term_end_date: "2020-05-17" }, blank).term_end_date).toBeNull();
  });

  it("takes a title from a clerk that lists them, so a former Speaker doesn't stay Speaker", () => {
    expect(refreshFields({ district: "5", title: "Speaker" }, { ...fresh, title: "Council Member", title_listed: true }).title).toBe("Council Member");
    expect(refreshFields({ district: "5", title: "Chair" }, { ...fresh, title: "Vice Chair", title_listed: undefined }).title).toBe("Vice Chair");
  });

  it("ignores an email address typed into the website field", () => {
    const body = { members: [{ displayName: "Moore, David H.", ward: "17", memberType: "Member", isActive: true, site: "http://www.David.Moore@cityofchicago.org" }] };
    expect(chi.chicagoMembers(body, "2026-12-19")[0].website).toBeNull();
    expect(live.chicagoMembers(body, "2026-12-19")[0].website).toBeNull();
  });
});

describe("a refusal is recorded as a refusal", () => {
  it("names Akamai's page 'blocked', not a missing token", () => {
    expect(classifyFailure(403, AKAMAI)).toBe("blocked");
    expect(classifyFailure(401, "Token required")).toBe("token");
    expect(classifyFailure(503, "")).toBe("http-503");
  });

  it("a run most cities refused is 'partial', never 'empty'", () => {
    expect(scanStatus({ broken: false, unread: 45, inserted: 0 })).toBe("partial");
    expect(scanStatus({ broken: false, unread: 45, inserted: 2 })).toBe("partial");
    expect(scanStatus({ broken: false, unread: 0, inserted: 0 })).toBe("empty");
    expect(scanStatus({ broken: false, unread: 0, inserted: 2 })).toBe("success");
    expect(scanStatus({ broken: true, unread: 47, inserted: 0 })).toBe("error");
  });

  it("the tenant probe stops instead of caching 'not on Legistar'", async () => {
    answer(() => [403, AKAMAI]);
    await expect(discoverTenant({ locality: "Madera, CA", state: "CA", throttleMs: 0 })).rejects.toBeInstanceOf(LegistarBlockedError);
  });

  it("re-probes places marked 'none' during the block, and only those", () => {
    expect(probedDuringBlock({ probe_status: "none", probed_at: "2026-11-04T10:00:00Z" })).toBe(true);
    expect(probedDuringBlock({ probe_status: "none", probed_at: "2026-09-04T10:00:00Z" })).toBe(false);
    expect(probedDuringBlock({ probe_status: "live", probed_at: "2026-11-04T10:00:00Z" })).toBe(false);
  });

  it("never disguises our client as a browser", () => {
    for (const f of ["scripts/lib/clerk-readers.mjs", "scripts/scan-legistar-tenants.mjs", "scripts/lib/legistar-officials.mjs", "scripts/lib/legistar-resolver.mjs", "src/lib/city-clerk-rosters.ts", "src/lib/legistar-roster.ts"]) {
      const src = readFileSync(join(__dirname, "..", f), "utf8");
      expect(src, f).toMatch(/iKratom Civic Data/);
      expect(src, f).not.toMatch(/Mozilla|AppleWebKit/);
    }
  });
});
