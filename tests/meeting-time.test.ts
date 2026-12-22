import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { inDays, meetingClock, meetingDate, meetingDay, meetingPhase, meetingWhen } from "@/lib/meeting-time";
import { fmtMeetingTime } from "../scripts/lib/email-render.mjs";

/** Pages printed the server's UTC clock: Pocatello's 6 PM showed as 1 AM the next day (2026-12-21). */
const pocatello = { meeting_at: "2026-11-06T01:00:00Z", state: "ID", time_tba: false };
const everett = { meeting_at: "2027-01-07T02:30:00Z", state: "WA", time_tba: false };
const tba = { meeting_at: "2027-01-25T18:00:00Z", state: "MN", time_tba: true };

describe("a meeting's date and hour", () => {
  it("are printed where the meeting is held", () => {
    expect(meetingWhen(pocatello)).toMatch(/^Thursday, November 5, 2026, 6:00\sPM MST$/);
    expect(meetingWhen(everett)).toMatch(/^Wednesday, January 6, 2027, 6:30\sPM PST$/);
    expect(meetingDay(everett)).toBe("2027-01-06");
    expect(meetingDate(everett, "tiny")).toBe("Jan 6");
  });
  it("say TBA when no hour is published, with the right day", () => {
    expect(meetingClock(tba)).toBe("time TBA");
    expect(meetingWhen(tba, "short")).toBe("Mon, Jan 25, time TBA");
    expect(fmtMeetingTime(tba.meeting_at, tba)).toBe("Monday, January 25 · time TBA");
    expect(fmtMeetingTime(everett.meeting_at, everett)).toMatch(/^Wednesday, January 6 · 6:30\sPM PST$/);
  });
  it("counts days on the local calendar", () => {
    expect(meetingPhase(everett, Date.parse("2027-01-06T17:00:00Z")).daysAway).toBe(0);
    expect(meetingPhase(everett, Date.parse("2027-01-05T17:00:00Z")).daysAway).toBe(1);
    expect([inDays(0), inDays(1), inDays(5)]).toEqual(["today", "tomorrow", "in 5d"]);
  });
  it("is live only once a known hour has come", () => {
    expect(meetingPhase(everett, Date.parse("2027-01-07T03:00:00Z"))).toMatchObject({ isLive: true, ended: false });
    expect(meetingPhase(everett, Date.parse("2027-01-07T09:00:00Z"))).toMatchObject({ isLive: false, ended: true });
    // TBA: noon is a placeholder, so 3 PM that day is neither live nor over
    expect(meetingPhase(tba, Date.parse("2027-01-25T21:00:00Z"))).toMatchObject({ isLive: false, ended: false, daysAway: 0 });
    expect(meetingPhase(tba, Date.parse("2027-01-26T15:00:00Z"))).toMatchObject({ isLive: false, ended: true });
  });
  it("no page formats meeting_at with the server's own clock again", () => {
    for (const f of ["src/app/meetings/[id]/page.tsx", "src/app/meetings/[id]/opengraph-image.tsx", "src/app/calls/page.tsx", "src/app/my-district/page.tsx", "src/app/admin/meetings/MeetingRow.tsx", "src/app/states/[code]/sections/MeetingsAndVotes.tsx"]) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(/when\.toLocale|meeting_at\)\.toLocale/);
    }
  });
});
