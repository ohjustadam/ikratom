/**
 * Before the Vote (0341): the shared rules for pending local kratom votes.
 * See scripts/lib/vote-watch.mjs for why each one exists.
 */
import { describe, it, expect } from "vitest";
import {
  placeKey, coreKey, coreKeys, stateSuffix, cleanPlace, isLocalStory,
  readVerdict, pinState, corroboratingWatch, scoreWarnings, staleMeeting, nextMeetingFor, CORROBORATED_FLOOR,
} from "../scripts/lib/vote-watch.mjs";
import { isAutoApprovable } from "../scripts/lib/meeting-autoapprove.mjs";

describe("place keys", () => {
  it("strict key keeps county, so a city and its county never match", () => {
    expect(placeKey("Whatcom County, WA")).toBe("whatcom county");
    expect(placeKey("City of Hoschton")).toBe("hoschton");
    expect(placeKey("Jackson, MS")).not.toBe(placeKey("Jackson County"));
  });
  it("loose key matches local_vote_outcomes' bare names", () => {
    expect(coreKey("Warren County, NY")).toBe("warren");
    expect(coreKeys("Pocatello and Chubbuck, ID")).toEqual(["pocatello", "chubbuck"]);
  });
  it("reads a state suffix and rejects a whole state as a place", () => {
    expect(stateSuffix("Sequim, WA")).toBe("WA");
    expect(stateSuffix("Sequim")).toBeNull();
    expect(cleanPlace("Washington")).toBeNull();
    expect(cleanPlace(" Sequim, WA ")).toBe("Sequim");
  });
  it("treats a titled council story or a named locality as local", () => {
    expect(isLocalStory({ title: "Sequim Council mulls ban on sale of Kratom" })).toBe(true);
    expect(isLocalStory({ title: "Kratom bill clears Senate panel" })).toBe(false);
    expect(isLocalStory({ title: "Ban ahead", specificLocality: "Keene, NH" })).toBe(true);
  });
});

describe("readVerdict", () => {
  const ctx = { text: "The council will vote on Dec. 2 on the kratom ordinance.", published: "2026-11-20" };
  it("keeps a date only when its quote is in the text and it is soon after publication", () => {
    const v = readVerdict({ status: "pending", stage: "final_vote", place: "Sequim", next_date: "2026-12-02", date_quote: "vote on Dec. 2" }, ctx);
    expect(v).toMatchObject({ status: "pending", stage: "final_vote", nextDate: "2026-12-02" });
    expect(readVerdict({ status: "pending", place: "Sequim", next_date: "2026-12-02", date_quote: "on December 2nd" }, ctx)?.nextDate).toBeNull();
    expect(readVerdict({ status: "pending", place: "Sequim", next_date: "2027-07-01", date_quote: "vote on Dec. 2" }, ctx)?.nextDate).toBeNull();
    expect(readVerdict({ status: "pending", place: "Sequim", next_date: "2026-11-01", date_quote: "vote on Dec. 2" }, ctx)?.nextDate).toBeNull();
  });
  it("rejects malformed answers and normalizes the rest", () => {
    expect(readVerdict(null, ctx)).toBeNull();
    expect(readVerdict({ status: "maybe" }, ctx)).toBeNull();
    const v = readVerdict({ status: "decided", stage: "weird", place: "Sequim, WA", state: "wa" }, ctx);
    expect(v).toMatchObject({ stage: "other", place: "Sequim", aiState: "WA" });
  });
});

describe("pinState — tell members only when three signals agree", () => {
  it("pins a story whose text names the state and a real place in it", () => {
    const r = pinState({ title: "Whatcom County council hears kratom ban", text: "Bellingham, Washington — the Whatcom County Council", place: "Whatcom County" });
    expect(r.state).toBe("WA");
  });
  it("never PINS on the resolver's no-evidence fallback (wrong-state-roster-gate)", () => {
    const r = pinState({ title: "Council mulls kratom ban", text: "The council will discuss it.", place: "Springfield", alertState: "IL" });
    expect(r.pinned).toBe(false);
  });
  it("refuses when the model names a different state", () => {
    const r = pinState({ title: "Whatcom County council", text: "Whatcom County, Washington", place: "Whatcom County", aiState: "OR" });
    expect(r.state).toBeNull();
  });
  it("keeps a likely state, unpinned, when the text names none (Warren County NY, 11-19)", () => {
    const r = pinState({ title: "Warren County to hold public hearings on kratom ban", text: "Supervisors will hold public hearings.", place: "Warren County", specificLocality: "Warren County, NY", aiState: null });
    expect(r).toMatchObject({ state: "NY", pinned: false });
  });
  it("drops the likely state when the tag and the model disagree", () => {
    const r = pinState({ title: "Warren County hearing", text: "Supervisors will meet.", place: "Warren County", specificLocality: "Warren County, NY", aiState: "OH" });
    expect(r.state).toBeNull();
  });
});

describe("two sources publish a held meeting", () => {
  const NOW = new Date("2026-11-20T12:00:00Z");
  const POLICY = { minConf: 0.85, requireSource: true, now: NOW };
  const meeting = { discovered_via: "searxng_verified", ai_confidence: 0.75, source_url: "https://whatcomcounty.us/agenda", meeting_at: "2026-11-24T18:00:00Z", state: "WA", locality: "Whatcom County, WA" };
  const watch = { id: "w1", state: "WA", place_key: "whatcom county", status: "pending", first_seen_at: "2026-11-21T12:00:00Z", last_seen_at: "2026-11-21T12:00:00Z" };

  it("finds the watch for the same state and place", () => {
    expect(corroboratingWatch(meeting, [watch])?.id).toBe("w1");
    expect(corroboratingWatch({ ...meeting, state: "OR" }, [watch])).toBeNull();
    expect(corroboratingWatch({ ...meeting, locality: "Whatcom, WA" }, [watch])).toBeNull();
    expect(corroboratingWatch(meeting, [{ ...watch, status: "decided" }])).toBeNull();
    expect(corroboratingWatch(meeting, [{ ...watch, first_seen_at: "2026-11-25T00:00:00Z" }])).toBeNull();
  });

  it("publishes a 0.75 verified row only with a watch", () => {
    expect(isAutoApprovable(meeting, POLICY).ok).toBe(false);
    const r = isAutoApprovable(meeting, { ...POLICY, watch });
    expect(r).toMatchObject({ ok: true, corroboratedBy: "w1" });
  });

  it("never lets a watch lift a model-scored row, a weaker row or a wrong-state row", () => {
    expect(isAutoApprovable({ ...meeting, discovered_via: "news_article" }, { ...POLICY, watch }).ok).toBe(false);
    expect(isAutoApprovable({ ...meeting, ai_confidence: CORROBORATED_FLOOR - 0.15 }, { ...POLICY, watch }).ok).toBe(false);
    expect(isAutoApprovable({ ...meeting, body_name: "Oregon Board of Pharmacy" }, { ...POLICY, watch }).ok).toBe(false);
    expect(isAutoApprovable({ ...meeting, meeting_at: "2026-11-01T00:00:00Z" }, { ...POLICY, watch }).ok).toBe(false);
  });
});

describe("scoreWarnings", () => {
  it("separates hearing a vote was coming from having its date, 3+ days ahead", () => {
    const bans = [
      { state: "NY", locality: "Warren", vote_date: "2026-11-26" },
      { state: "WA", locality: "Bellingham", vote_date: "2026-10-27" },
      { state: "ID", locality: "Pocatello", vote_date: "2026-11-06" },
    ];
    const notices = [
      { state: "NY", keys: ["warren"], at: "2026-11-20T15:00:00Z", via: "heads-up", date: "2026-11-26" },
      { state: "WA", keys: ["bellingham"], at: "2026-10-26T15:00:00Z", via: "news push" },
      { state: "ID", keys: ["pocatello", "chubbuck"], at: "2026-11-08T00:00:00Z", via: "news push" },
    ];
    const s = scoreWarnings(bans, notices);
    expect(s.rows.map((r) => r.leadDays)).toEqual([6, 1, null]);
    expect(s.rows.map((r) => r.datedLeadDays)).toEqual([6, null, null]);
    expect(s).toMatchObject({ total: 3, heard: 1, dated: 1, heardPct: 33, datedPct: 33 });
  });
});

describe("staleMeeting and nextMeetingFor", () => {
  const now = new Date("2026-12-22T15:00:00Z");
  const at = (meeting_at: string, moderation_status = "approved") => ({ meeting_at, moderation_status });

  it("does not count a rejected, passed or deleted meeting", () => {
    expect(staleMeeting(at("2027-04-06T12:00:00Z", "rejected"), now)).toBe("rejected"); // Joplin's hotel tax question
    expect(staleMeeting(at("2026-12-01T08:00:00Z"), now)).toBe("past"); // Whatcom's December session
    expect(staleMeeting(undefined, now)).toBe("gone");
  });

  it("keeps an upcoming meeting, one waiting for review, and one held today", () => {
    expect(staleMeeting(at("2027-01-13T02:00:00Z"), now)).toBeNull();
    expect(staleMeeting(at("2027-01-25T18:00:00Z", "pending_review"), now)).toBeNull();
    expect(staleMeeting(at("2026-12-22T14:00:00Z"), now)).toBeNull();
  });

  it("picks the soonest meeting in the same state and strict place", () => {
    const watch = { state: "WA", place_key: placeKey("Whatcom County") };
    const meetings = [
      { id: "later", state: "WA", locality: "Whatcom County, WA", meeting_at: "2027-01-27T02:00:00Z" },
      { id: "next", state: "WA", locality: "Whatcom County, WA", meeting_at: "2027-01-13T02:00:00Z" },
      { id: "other-state", state: "OR", locality: "Whatcom County, OR", meeting_at: "2027-01-02T02:00:00Z" },
      { id: "other-place", state: "WA", locality: "Everett, WA", meeting_at: "2027-01-07T02:30:00Z" },
    ];
    expect(nextMeetingFor(watch, meetings)?.id).toBe("next");
    expect(nextMeetingFor({ state: "WA", place_key: placeKey("Sequim") }, meetings)).toBeNull();
  });
});
