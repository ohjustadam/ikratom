/**
 * PJ round 5 (bugs 8/9, idea 8): pending local votes join /calendar, local
 * vote outcomes name the measure (passed = the measure passed, usually a ban),
 * and an ended meeting finds its recorded result.
 */
import { describe, expect, it } from "vitest";
import { localityKeys, matchMeetingOutcome, outcomeLabel, outcomeWindow, watchTitle } from "@/lib/local-votes";
import { coreKeys } from "../scripts/lib/vote-watch.mjs";
import { buildEvents } from "@/app/calendar/build-events";
import type { CalendarSnapshot, VoteWatchRow } from "@/app/calendar/types";

const empty: CalendarSnapshot = {
  meetings: [], alerts: [], billActions: [], sessions: [], elections: [], townhalls: [],
  billsEffective: [], billsSunset: [], localVotes: [], lives: [], voteWatches: [],
};

const watch = (over: Partial<VoteWatchRow> = {}): VoteWatchRow => ({
  id: "w1", state: "GA", place: "Hall County", body_name: "Hall County Board of Commissioners",
  stage: "hearing", next_vote_date: "2026-12-10", date_quote: null, meeting_id: null,
  first_alert_id: "a1", last_alert_id: "a2", source_url: "https://example.com/story", ...over,
});

describe("local vote wording", () => {
  it("names the measure, never a winner", () => {
    expect(outcomeLabel("passed")).toBe("measure passed");
    expect(outcomeLabel("failed")).toBe("measure failed");
    expect(outcomeLabel("tabled")).toBe("measure tabled");
    expect(outcomeLabel(null)).toBe("no result recorded yet");
  });
  it("titles a watch by place, state and stage", () => {
    expect(watchTitle({ place: "Hall County", state: "GA", stage: "hearing" })).toBe("Hall County, GA: kratom public hearing");
    expect(watchTitle({ place: "Keene", state: "NH", stage: "weird" })).toBe("Keene, NH: kratom item on the agenda");
  });
});

describe("localityKeys mirrors scripts/lib/vote-watch.mjs coreKeys", () => {
  for (const s of ["Whatcom County, WA", "City of Joplin", "Pocatello and Chubbuck, ID", "Saint Charles Parish", "Warren", "Philadelphia, MS"]) {
    it(s, () => expect(localityKeys(s)).toEqual(coreKeys(s)));
  }
});

describe("matchMeetingOutcome (bug 9)", () => {
  const meeting = { state: "WA", locality: "Whatcom County, WA", meeting_at: "2026-12-01T08:00:00+00:00" };
  const row = (over = {}) => ({ state: "WA", locality: "Whatcom", vote_date: "2026-12-01", outcome: "passed", measure: "m", source_url: null, ...over });

  it("finds the same place's vote on the meeting day", () => {
    expect(matchMeetingOutcome(meeting, [row()])?.outcome).toBe("passed");
  });
  it("accepts a vote a few days later and prefers the closest", () => {
    const later = row({ vote_date: "2026-12-04", outcome: "tabled" });
    const same = row({ vote_date: "2026-12-02", outcome: "failed" });
    expect(matchMeetingOutcome(meeting, [later, same])?.outcome).toBe("failed");
  });
  it("ignores another place, another state, or a vote weeks away", () => {
    expect(matchMeetingOutcome(meeting, [row({ locality: "Skagit" })])).toBeNull();
    expect(matchMeetingOutcome(meeting, [row({ state: "OR" })])).toBeNull();
    expect(matchMeetingOutcome(meeting, [row({ vote_date: "2026-12-15" })])).toBeNull();
    expect(matchMeetingOutcome(meeting, [row({ vote_date: "2026-11-28" })])).toBeNull();
  });
  it("accepts an outcome row with no state when the place matches", () => {
    expect(matchMeetingOutcome(meeting, [row({ state: null })])).not.toBeNull();
  });
  it("reads a window that covers the match range", () => {
    expect(outcomeWindow(meeting.meeting_at)).toEqual({ from: "2026-11-29", to: "2026-12-06" });
  });
});

describe("calendar vote watches (idea 8)", () => {
  const now = Date.parse("2026-12-08T15:00:00Z");
  it("puts a pending vote with a date on the calendar, linked to its news alert", () => {
    const [e] = buildEvents({ ...empty, voteWatches: [watch()] }, null, now);
    expect(e.kind).toBe("vote_watch");
    expect(e.title).toBe("Hall County, GA: kratom public hearing");
    expect(e.short).toBe("Hall County");
    expect(e.state).toBe("GA");
    expect(e.allDay).toBe(true);
    expect(e.detail_href).toBe("/alerts/a2");
  });
  it("skips a watch whose meeting is already on the calendar", () => {
    const meeting = {
      id: "m1", state: "GA", locality: "Hall County, GA", body_name: "Board", meeting_at: "2026-12-10T23:00:00Z",
      format: null, zoom_url: null, livestream_url: null, agenda_url: null, agenda_text: null,
      in_person_address: null, public_comment_signup_url: null, source_url: null,
    };
    const evs = buildEvents({ ...empty, meetings: [meeting], voteWatches: [watch({ meeting_id: "m1" })] }, null, now);
    expect(evs.map((e) => e.kind)).toEqual(["municipal"]);
    expect(evs[0].short).toBe("Hall County");
  });
  it("labels a recorded local vote by its measure", () => {
    const [e] = buildEvents({ ...empty, localVotes: [{ id: "o1", state: "MS", locality: "Philadelphia", vote_date: "2026-11-30", outcome: "passed", measure: "Ban", source_url: null, policy_alert_id: null }] }, null, now);
    expect(e.title).toBe("Philadelphia, MS: kratom measure passed");
  });
});
