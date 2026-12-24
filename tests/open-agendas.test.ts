import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  clientFits, docketItems, docText, govHosts, parseAgendaCenter, parseCivicClerk, parsePrimeGov, placeKey, sameBody, oldRecordStarts, timeFromAgenda, titlePlace, vendorsOnPage, wallClock,
} from "../scripts/lib/open-agendas.mjs";
import { decideFiling } from "../scripts/lib/meeting-file.mjs";
import { buildMeetingRow } from "../scripts/lib/legistar-events.mjs";
import { VERIFIED_VIA } from "../scripts/lib/meeting-autoapprove.mjs";

/**
 * Open agenda systems (2026-12-21). Fixtures are cut from real answers:
 * amherstma.gov, Pekin IL (CivicClerk), Edmonds WA (PrimeGov), Everett WA.
 */
const ROW = `<tr id="row31312ac9629" class="catAgendaRow"> <td> <h3 class="noMargin" id="_12212026-313"> <strong aria-label="Agenda for December 21, 2026"><abbr title="December">Dec</abbr> 21, 2026</strong> &thinsp;&mdash;&thinsp;Posted <abbr title="December">Dec</abbr> 16, 2026 12:46 PM </h3> <p> <a id="12212026-313" href="/AgendaCenter/ViewFile/Agenda/_12212026-313" target="_blank"> Town Council </a></p> </td> </tr>`;

describe("CivicPlus Agenda Center", () => {
  it("reads the meeting day from the file name, never the posting day or hour", () => {
    const [e] = parseAgendaCenter(`<table>${ROW}</table>`, "www.amherstma.gov");
    expect(e).toMatchObject({ EventId: "313", EventBodyName: "Town Council", EventDate: "2026-12-21", EventTime: null, EventOff: false });
    expect(e.EventAgendaFile).toBe("https://www.amherstma.gov/AgendaCenter/ViewFile/Agenda/_12212026-313");
  });
  it("marks a cancelled meeting", () => {
    expect(parseAgendaCenter(ROW.replace("Town Council </a>", "Town Council - CANCELLED </a>"), "x")[0].EventOff).toBe(true);
  });
  it("knows whose site it is from the page title", () => {
    expect(titlePlace("<title>Agenda Center • Woodford County, IL • CivicEngage</title>")).toEqual({ name: "Woodford County", state: "IL" });
    expect(titlePlace("<title>Agenda Center &bull; Town of Amherst &bull; CivicEngage</title>")).toEqual({ name: "Town of Amherst", state: null });
    expect(titlePlace("<title>City of Somewhere</title>")).toBeNull();
  });
});

describe("vendor lists", () => {
  it("CivicClerk's hour is the local clock although it is printed with a Z", () => {
    expect(wallClock("2027-01-06T18:30:00Z")).toEqual({ date: "2027-01-06", time: "6:30 PM" });
    expect(wallClock("2027-01-06T00:00:00Z")).toEqual({ date: "2027-01-06", time: null }); // midnight = no hour entered
    const [off, on] = parseCivicClerk({ value: [
      { id: 2796, startDateTime: "2026-12-28T17:30:00Z", eventName: "City Council Meeting", publishedFiles: [{ fileId: 5087, type: "Notice", name: "Notice of Cancellation " }] },
      { id: 2800, startDateTime: "2027-01-11T17:30:00Z", eventName: "City Council Meeting", publishedFiles: [{ fileId: 9, type: "Agenda", name: "Agenda" }], eventLocation: { address1: "111 S Capitol St" } },
    ] }, "pekinil")!;
    expect(off.EventOff).toBe(true);
    expect(on).toMatchObject({ EventDate: "2027-01-11", EventTime: "5:30 PM", EventOff: false });
    expect(on.doc).toContain("GetMeetingFileStream(fileId=9,plainText=true)");
    expect(parseCivicClerk({ error: "x" }, "pekinil")).toBeNull();
  });
  it("PrimeGov picks the agenda, not the packet, and sees a cancellation", () => {
    const [a, b] = parsePrimeGov([
      { id: 1, title: "City Council", dateTime: "2027-01-05T19:00:00", documentList: [{ templateId: 7, templateName: "Agenda Packet" }, { templateId: 8, templateName: "Agenda" }] },
      { id: 319, title: "[CANCELLED] City Council - Regular Meeting", dateTime: "2026-12-22T18:00:00", documentList: [{ templateId: 1632, templateName: "Notice of Cancellation" }] },
    ], "edmondswa")!;
    expect(a.doc).toContain("meetingTemplateId=8&");
    expect(a.EventTime).toBe("7:00 PM");
    expect(b).toMatchObject({ EventOff: true, doc: null });
  });
});

describe("the start time printed on an agenda", () => {
  it("reads the hour beside the meeting's own date", () => {
    expect(timeFromAgenda("Town Council Regular Meeting Monday, December 21, 2026, 6:30 p.m. Town Room, Town Hall", "2026-12-21")).toBe("6:30 PM");
    expect(timeFromAgenda("CITY COUNCIL 6:00 PM Monday, December 21, 2026 Council Chambers", "2026-12-21")).toBe("6:00 PM");
  });
  it("answers nothing rather than a posting time, a deadline, another day or two different hours", () => {
    expect(timeFromAgenda("Posted December 21, 2026 4:15 PM. Regular meeting.", "2026-12-21")).toBeNull();
    expect(timeFromAgenda("Written comments are due by December 21, 2026 at 2:00 PM.", "2026-12-21")).toBeNull();
    expect(timeFromAgenda("Next meeting: Monday, January 4, 2027, 6:30 PM", "2026-12-21")).toBeNull();
    expect(timeFromAgenda("December 21, 2026, 5:00 PM work session. December 21, 2026, 7:00 PM regular session.", "2026-12-21")).toBeNull();
    expect(timeFromAgenda("Regular meeting, December 21, 2026. Call to order.", "2026-12-21")).toBeNull();
  });
});

describe("on the docket, or only mentioned", () => {
  const item = "17. CB 2611-69 2nd Reading - Adopt An Ordinance Banning The Sale, Advertisement, Or Distribution Of Kratom, Adding A New Chapter To EMC 10.44.";
  it("an ordinance item counts", () => {
    const d = docketItems(`Everett City Council agenda. ${item}`);
    expect(d.onDocket).toHaveLength(1);
    expect(d.mentions).toHaveLength(0);
  });
  it("a letter or old minutes does not", () => {
    for (const s of ["Correspondence: letter from J. Smith asking the Council to ban kratom", "Approval of the minutes of November 16: the Board discussed kratom"]) {
      const d = docketItems(s);
      expect(d.onDocket).toHaveLength(0);
      expect(d.mentions).toHaveLength(1);
    }
  });
  it("an agenda with no kratom has neither", () => {
    expect(docketItems("1. Call to order 2. Library budget")).toEqual({ onDocket: [], mentions: [], past: [], putOff: null });
  });
});

describe("whose address is it", () => {
  it("a vendor address must name the same place", () => {
    expect(clientFits("pekinil", "Pekin, IL")).toBe(true);
    expect(clientFits("pickenscosc", "Pickens County, SC")).toBe(true);
    expect(clientFits("pickenssc", "Pickens County, SC")).toBe(false); // the city, not the county
    expect(clientFits("springfieldma", "Springfield, IL")).toBe(false);
    expect(clientFits("edmondswa", "Everett, WA")).toBe(false);
  });
  it("place names compare without their kind, except counties", () => {
    expect(placeKey("Town of Amherst")).toBe(placeKey("Amherst, MA"));
    expect(placeKey("Mahwah Township, NJ")).toBe("mahwah");
    expect(placeKey("Saratoga County, NY")).not.toBe(placeKey("Saratoga Springs, NY"));
  });
  it("finds vendor links and .gov addresses", () => {
    expect(vendorsOnPage('<a href="https://pekinil.portal.civicclerk.com/">x</a><a href="https://edmondswa.primegov.com/public/portal">y</a>'))
      .toEqual([{ vendor: "civicclerk", client: "pekinil" }, { vendor: "primegov", client: "edmondswa" }]);
    const g = govHosts("Domain name,Domain type,Organization name,Suborganization name,City,State,Security contact email\naberdeenmd.gov,City,City of Aberdeen,,Aberdeen,MD,(blank)\nabbevillelacitycourt.gov,City,Abbeville City Court,,Abbeville,LA,(blank)\n");
    expect(g.get("aberdeen|MD")).toBe("aberdeenmd.gov");
    expect(g.size).toBe(1); // a court is not the city
  });
  it("matches bodies loosely but not across bodies", () => {
    expect(sameBody("Everett City Council", "City Council Regular Meeting")).toBe(true);
    expect(sameBody("Planning Commission", "City Council")).toBe(false);
  });
});

describe("filing a clerk's record", () => {
  const event = { EventId: 9, EventBodyName: "City Council", EventDate: "2027-01-11", EventTime: "5:30 PM", EventAgendaFile: "https://a/9", EventInSiteURL: "https://a/9" };
  const src = { state: "IL", locality: "Pekin, IL", client: "pekinil" };
  const row = buildMeetingRow(src, event, [{ title: "Kratom ordinance", strong: true, premises: false }], "CivicClerk (pekinil)", "open_agenda_scan")!;
  const tba = buildMeetingRow(src, { ...event, EventTime: null }, [{ title: "Kratom ordinance", strong: true, premises: false }], "x", "open_agenda_scan")!;
  const on = (o: object) => ({ id: "m1", state: "IL", locality: "Pekin, IL", body_name: "City Council", meeting_at: "2027-01-11T18:00:00Z", time_tba: true, agenda_url: null, discovered_via: "news_article", moderation_status: "pending_review", ...o });

  it("says whether the hour is known", () => {
    expect(row).toMatchObject({ meeting_at: "2027-01-11T23:30:00.000Z", time_tba: false, discovered_via: "open_agenda_scan" });
    expect(tba).toMatchObject({ meeting_at: "2027-01-11T18:00:00.000Z", time_tba: true });
    expect(Object.keys(VERIFIED_VIA)).toContain("open_agenda_scan");
  });
  it("files a new one, once", () => {
    expect(decideFiling([], row).action).toBe("insert");
    expect(decideFiling([on({ ...row, id: "m1" })], row).action).toBe("dup");
  });
  it("fills in the hour of a meeting already on the calendar", () => {
    const d = decideFiling([on({ moderation_status: "approved" })], row);
    expect(d).toMatchObject({ action: "update", id: "m1", patch: { meeting_at: row.meeting_at, time_tba: false } });
    expect(d.patch).not.toHaveProperty("moderation_status"); // stays published
  });
  it("replaces a pending news guess for the same day and body", () => {
    expect(decideFiling([on({})], row)).toMatchObject({ action: "update", id: "m1", patch: { discovered_via: "open_agenda_scan" } });
    expect(decideFiling([on({ body_name: "Planning Commission" })], row).action).toBe("insert");
  });
  it("never swaps a known hour for an unknown one, or undoes a review", () => {
    expect(decideFiling([on({ ...row, id: "m1", moderation_status: "approved" })], tba).action).toBe("dup");
    expect(decideFiling([on({ ...row, id: "m1", moderation_status: "rejected" })], row).action).toBe("dup");
  });
});

/** Bannock County ID, 2026-12-22: the ordinance was adopted a week earlier; the packet carries the draft minutes. */
describe("the last meeting's record at the back of a packet", () => {
  const TODAY = "BANNOCK COUNTY COMMISSIONERS' BUSINESS MEETING Tuesday, December 22, 2026 9:00 AM Business Meeting (action items) Agenda: • Public Works, requesting approval to accept a used fogger (action item) • Minutes: Approval of and signature on certification of meeting minutes for December 15, 2026 CLAIMS AGENDA: • Payroll Report ";
  const OLD = "DRAFT December 15, 2026, BOCC Minutes Meeting Details Date of Meeting: Tuesday, December 15, 2026 Agenda: • Consideration of and potential signature on Ordinance 2026-06 Prohibiting the Sale or Distribution of Kratom (action item) Meeting Notes 10:00 AM Hough called the meeting to order. Moser moved to go forward with Ordinance 2026-06 banning kratom. The motion passed.";
  it("is neither an item nor something to review, in a short file or a long one", () => {
    for (const pad of ["", "• Alcohol Licenses and Catering Permits ".repeat(600)]) {
      const r = docketItems(TODAY + pad + OLD, "2026-12-22");
      expect([r.onDocket, r.mentions]).toEqual([[], []]);
      expect(r.past.length).toBeGreaterThan(0);
    }
  });
  it("does not take the line that approves old minutes, or a bill's history, for one", () => {
    const real = `${TODAY}• Second reading: Ordinance 2026-06, introduced December 15, 2026, prohibiting the sale of kratom (action item). Next meeting: Tuesday, December 29, 2026 9:00 AM`;
    expect(oldRecordStarts(real, "2026-12-22")).toBe(Infinity);
    expect(docketItems(real, "2026-12-22").onDocket).toHaveLength(1);
    expect(docketItems(real + OLD, "2026-12-22").onDocket).toHaveLength(1);
  });
});

/** Sullivan County NY, 2026-12-22: random bytes of an MP3 spelled "7OH". */
describe("a file that is not text", () => {
  const res = (type: string, body: Buffer) => ({ url: "https://x.gov/a", type, body });
  it("reads as nothing, whatever the server calls it", async () => {
    const noise = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00, 0x00]), Buffer.from(" agenda item 7OH kratom ")]);
    for (const type of ["audio/mpeg", "application/octet-stream", "text/plain", ""]) expect(await docText(res(type, noise))).toBe("");
    expect(await docText(res("audio/mpeg", Buffer.from("7OH")))).toBe("");
  });
  it("still reads plain text and web pages", async () => {
    expect(await docText(res("text/plain", Buffer.from("Ordinance on kratom")))).toContain("kratom");
    expect(await docText(res("text/html", Buffer.from("<p>Ordinance on kratom</p>")))).toContain("kratom");
    expect(await docText(res("text/html", Buffer.from("<style>p{}</style><ul><li>Kratom\n<b>ban</b></li><li>Budget &amp; audit</li></ul>1<br/>2")))).toBe("Kratom ban\nBudget & audit\n1\n2");
  });
});

describe("house rules", () => {
  it("sends our own name and never poses as a browser", () => {
    for (const f of ["scripts/lib/open-agendas.mjs", "scripts/scan-open-agendas.mjs", "scripts/check-meeting-times.mjs", "scripts/discover-agenda-sources.mjs"]) expect(readFileSync(f, "utf8")).not.toMatch(/Mozilla|Chrome\/|Safari\//);
    expect(readFileSync("scripts/lib/open-agendas.mjs", "utf8")).toContain("iKratom Civic Data (contact@ikratom.org)");
  });
});
