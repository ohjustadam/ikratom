import { describe, it, expect } from "vitest";
import {
  isKratomTitle,
  parseSenateMeetings,
  isvpFilename,
  easternToUtcIso,
  senateTitle,
  parseHouseDay,
  parseHouseEvent,
  houseDayId,
  parseSenateRoster,
  slugify,
  autoBody,
} from "../scripts/lib/live-hearing-sources.mjs";

// Trimmed copies of the real formats, as served 2026-12-15.
const SENATE_XML = `<?xml version="1.0" encoding="UTF-8"?><css_meetings_scheduled>
  <meeting>
    <identifier>338963</identifier>
    <cmte_code>SSBK00</cmte_code>
    <committee>Banking, Housing, and Urban Affairs</committee>
    <type>Open Hearing</type>
    <date_iso_8601>2026-12-15</date_iso_8601>
    <time_iso_8601>10:00:00</time_iso_8601>
    <room>SD-538</room>
    <video_url>https://www.senate.gov/isvp/?comm=banking&amp;filename=banking121526</video_url>
    <Documents/>
    <matter>An oversight hearing to examine the Prudential regulators.</matter>
  </meeting>
  <meeting>
    <identifier>338965</identifier>
    <cmte_code>SSJU00</cmte_code>
    <committee>Judiciary</committee>
    <type>Open Hearing</type>
    <date_iso_8601>2026-12-15</date_iso_8601>
    <time_iso_8601>10:30:00</time_iso_8601>
    <room>SH-216</room>
    <video_url>https://www.senate.gov/isvp/?comm=judiciary&amp;filename=judiciary121526</video_url>
    <Documents/>
    <matter>Hearings to examine hiding in plain sight, focusing on the deadly rise of kratom and its spin-offs.</matter>
  </meeting>
</css_meetings_scheduled>`;

const HOUSE_DAY = `<li><a href="ByEvent.aspx?EventID=119643"
    title="&quot;For the Purpose of Receiving Testimony&quot;">x</a></li>
  <li><a href="ByEvent.aspx?EventID=119644"
    title="The Next Generation of Weather Satellites">x</a></li>
  <li><a href="ByEvent.aspx?EventID=119644" title="The Next Generation of Weather Satellites">dup</a></li>`;

const HOUSE_EVENT = `<html><head><style>div#previewPanel { margin: 10px; }</style>
<script>var x = "Hearing: not this";</script></head><body>
<div id="previewPanel"><h1>
    Hearing:
   "Industry Perspectives: Congress's Efforts to Improve Aviation"
</h1>
<h2>Committee on Transportation and Infrastructure</h2>
<p>Tuesday, December 15, 2026 (10:00 AM - 2:00 PM)</p>
<p>2167 RHOB</p>
<p>Washington, D.C.</p>
</div></body></html>`;

const ROSTER = `<table><tr><th>Majority Members (<majority>12</majority>)</th><th>Minority Members</th></tr>
<tr><td valign="top" nowrap>Grassley, Chuck (IA), <em>Chairman</em> <br>Cornyn, John (TX)<br>Britt, Katie Boyd (AL)<br>Graham, Darline (SC)<br> </td>
<td valign="top" nowrap>Durbin, Richard J. (IL), <em>Ranking Member</em> <br>Blumenthal, Richard (CT)<br></td></tr></table>
<p>Subcommittee on the Constitution</p><table><tr><th>Majority Members</th></tr><tr><td>Schmitt, Eric (MO), <em>Chairman</em><br></td></tr></table>`;

describe("kratom title filter", () => {
  it("catches the ways a hearing names kratom", () => {
    for (const t of [
      "the deadly rise of kratom and its spin-offs",
      "Regulating 7-OH products",
      "7-hydroxymitragynine scheduling",
      "Mitragynine and public health",
      "So-called gas station heroin",
    ])
      expect(isKratomTitle(t), t).toBe(true);
  });
  it("does not fire on unrelated hearings", () => {
    for (const t of ["Industry Perspectives: Aviation", "Prudential regulators", "Kraton polymers", "Workforce Pell", ""])
      expect(isKratomTitle(t), t).toBe(false);
  });
});

describe("Senate schedule", () => {
  const ms = parseSenateMeetings(SENATE_XML);
  it("reads every meeting with its fields decoded", () => {
    expect(ms).toHaveLength(2);
    expect(ms[1]).toMatchObject({ cmteCode: "SSJU00", committee: "Judiciary", date: "2026-12-15", time: "10:30:00", room: "SH-216" });
    expect(ms[0].committee).toBe("Banking, Housing, and Urban Affairs");
    expect(ms[1].videoUrl).toBe("https://www.senate.gov/isvp/?comm=judiciary&filename=judiciary121526");
  });
  it("keeps only kratom meetings when filtered", () => {
    expect(ms.filter((m) => isKratomTitle(m.matter)).map((m) => m.cmteCode)).toEqual(["SSJU00"]);
  });
  it("takes the player file name only from the Senate's own player", () => {
    expect(isvpFilename(ms[1].videoUrl)).toBe("judiciary121526");
    expect(isvpFilename("https://evil.example/isvp/?filename=judiciary121526")).toBeNull();
    expect(isvpFilename("https://www.senate.gov/isvp/?filename=a b")).toBeNull();
    expect(isvpFilename("not a url")).toBeNull();
  });
  it("writes a readable title", () => {
    expect(senateTitle(ms[1].matter, "Judiciary")).toBe(
      "Senate Judiciary Committee: Hiding in plain sight, focusing on the deadly rise of kratom and its spin-offs",
    );
    expect(senateTitle("", "Judiciary")).toBe("Senate Judiciary Committee hearing");
  });
});

describe("Eastern time", () => {
  it("handles standard and daylight time", () => {
    expect(easternToUtcIso("2026-12-15", "10:30:00")).toBe("2026-12-15T15:30:00.000Z");
    expect(easternToUtcIso("2026-07-15", "10:00:00")).toBe("2026-07-15T14:00:00.000Z");
  });
  it("refuses a malformed date", () => {
    expect(easternToUtcIso("15-DEC-2026", "10:00")).toBeNull();
    expect(easternToUtcIso("2026-12-15", "")).toBeNull();
  });
});

describe("House calendar", () => {
  it("lists each meeting once, title decoded", () => {
    expect(parseHouseDay(HOUSE_DAY)).toEqual([
      { eventId: "119643", title: "For the Purpose of Receiving Testimony" },
      { eventId: "119644", title: "The Next Generation of Weather Satellites" },
    ]);
  });
  it("reads a meeting page, ignoring scripts and styles", () => {
    expect(parseHouseEvent(HOUSE_EVENT)).toEqual({
      kind: "hearing",
      title: "Industry Perspectives: Congress's Efforts to Improve Aviation",
      committee: "Committee on Transportation and Infrastructure",
      date: "2026-12-15",
      startTime: "10:00:00",
      endTime: "14:00:00",
      room: "2167 RHOB",
    });
    expect(parseHouseEvent("<p>nothing here</p>")).toBeNull();
  });
  it("builds the day id the calendar expects", () => {
    expect(houseDayId(new Date("2026-01-05T12:00:00Z"))).toBe("01052026");
  });
});

describe("Senate roster", () => {
  const r = parseSenateRoster(ROSTER);
  it("reads the full committee only, with chair and ranking member", () => {
    expect(r).toEqual([
      { last: "Grassley", state: "IA", role: "chair" },
      { last: "Cornyn", state: "TX", role: "member" },
      { last: "Britt", state: "AL", role: "member" },
      { last: "Graham", state: "SC", role: "member" },
      { last: "Durbin", state: "IL", role: "ranking_member" },
      { last: "Blumenthal", state: "CT", role: "member" },
    ]);
  });
  it("returns nothing for a page without a roster", () => {
    expect(parseSenateRoster("<p>Not found</p>")).toEqual([]);
  });
});

describe("page text", () => {
  it("slugs fit the live_events slug rule", () => {
    const s = `senate-${slugify("Banking, Housing, and Urban Affairs", 30)}-2026-12-15`;
    expect(s).toMatch(/^[a-z0-9][a-z0-9-]{2,80}$/);
    expect(slugify("  Ünïcode & Co.  ")).toBe("unicode-co");
  });
  it("says what a markup can do, and what a hearing cannot", () => {
    const base = { when: "Tuesday", where: null, agenda: null, noticeUrl: "https://x.gov/n", isFederal: true };
    expect(autoBody({ ...base, kind: "Markup" })).toContain("the committee can vote");
    expect(autoBody({ ...base, kind: "Open Hearing" })).toContain("A hearing is not a vote");
    expect(autoBody({ ...base, kind: "hearing" })).toContain("[The official notice](https://x.gov/n)");
  });
});
