/**
 * Heads-up on state bill moves (PJ round 6, 2026-12-11).
 *
 * The case that started it: NJ S2271 ("CJ's Law") was reported from the
 * Senate Law and Public Safety Committee on 2026-12-10 and no alert went out,
 * because the trigger's keywords didn't know NJ's wording. The fixtures below
 * are the real answers NJ's API and LegiScan gave for it on 2026-12-11.
 */
import { describe, it, expect } from "vitest";
import {
  parseNjDate, parseNjHistory, njSessionYear, njMeetings, njAgendaPath, njAgendaBillKeys, njHearing,
  hearingsFromLegiscanCalendar, parseClock, hearingKey, statusFromHistory, latestAction,
  triggerVerdict, hearingAlertable, hearingAlertRow, easternToday, addDays, recordHearings,
} from "../scripts/lib/bill-hearings.mjs";

const S2271_HISTORY = [
  { ActionDate: "1/13/2026", HistoryAction: "Introduced in the Senate, Referred to Senate Judiciary Committee" },
  { ActionDate: "10/15/2026", HistoryAction: "Transferred to Senate Law and Public Safety Committee" },
  { ActionDate: "12/10/2026", HistoryAction: "Reported from Senate Committee as a Substitute, 2nd Reading" },
  { ActionDate: "12/10/2026", HistoryAction: "Referred to Senate Budget and Appropriations Committee" },
];

// The live keyword library plus the three 0351 adds.
const KEYWORDS = [
  { pattern: "passed by", severity: "critical" },
  { pattern: "substituted", severity: "alert" },
  { pattern: "referred to committee", severity: "watch" },
  { pattern: "reported from", severity: "alert" },
  { pattern: "reported out of", severity: "alert" },
  { pattern: "approved p.l.", severity: "critical" },
];

const S2271 = { id: "b6fab9a4-e456-4cb6-bafd-8d76439451a4", state: "NJ", bill_number: "S 2271", title: "\"CJ's Law\"; Criminalizes manufacture and distribution of kratom", active: true, kratom_relevance: "anti" };

describe("NJ bill history", () => {
  it("reads NJ's dates", () => {
    expect(parseNjDate("12/10/2026")).toBe("2026-12-10");
    expect(parseNjDate("1/3/2026")).toBe("2026-01-03");
    expect(parseNjDate("2026-12-10")).toBeNull();
    expect(parseNjDate("13/1/2026")).toBeNull();
    expect(parseNjDate(undefined)).toBeNull();
  });

  it("parses the history oldest first and keeps same-day order", () => {
    const h = parseNjHistory(S2271_HISTORY)!;
    expect(h).toHaveLength(4);
    expect(h[0].date).toBe("2026-01-13");
    expect(latestAction(h)).toEqual({ date: "2026-12-10", description: "Referred to Senate Budget and Appropriations Committee" });
  });

  it("drops junk entries and returns null when the API didn't answer with a list", () => {
    expect(parseNjHistory([{ ActionDate: "x", HistoryAction: "y" }, { ActionDate: "1/1/2026", HistoryAction: "  " }])).toEqual([]);
    expect(parseNjHistory({ message: "error" })).toBeNull();
    expect(parseNjHistory(null)).toBeNull();
  });

  it("names the session by its even start year", () => {
    expect(njSessionYear(new Date("2026-12-11T15:00:00Z"))).toBe(2026);
    expect(njSessionYear(new Date("2027-06-01T15:00:00Z"))).toBe(2026);
    expect(njSessionYear(new Date("2028-01-20T15:00:00Z"))).toBe(2028);
  });
});

describe("the Dec 10 committee vote raises an alert", () => {
  const h = parseNjHistory(S2271_HISTORY)!;
  const today = "2026-12-11";

  it("matches NJ's committee wording as an alert on an anti bill", () => {
    expect(triggerVerdict({ bill: S2271, action: h[2], keywords: KEYWORDS, today })).toEqual({ severity: "alert", pattern: "reported from" });
  });

  it("was silent with the keywords as they were before 0351", () => {
    const before = KEYWORDS.filter((k) => !["reported from", "reported out of", "approved p.l."].includes(k.pattern));
    expect(triggerVerdict({ bill: S2271, action: h[2], keywords: before, today })).toBeNull();
  });

  it("mirrors the trigger: pro bills drop a step, neutral and old actions stay quiet", () => {
    expect(triggerVerdict({ bill: { ...S2271, kratom_relevance: "pro" }, action: h[2], keywords: KEYWORDS, today })?.severity).toBe("watch");
    expect(triggerVerdict({ bill: { ...S2271, kratom_relevance: "pro" }, action: { date: today, description: "Approved P.L.2026, c.12" }, keywords: KEYWORDS, today })?.severity).toBe("alert");
    expect(triggerVerdict({ bill: { ...S2271, kratom_relevance: "neutral" }, action: h[2], keywords: KEYWORDS, today })?.severity).toBe("watch");
    expect(triggerVerdict({ bill: S2271, action: h[0], keywords: KEYWORDS, today })).toBeNull(); // January: history
    expect(triggerVerdict({ bill: { ...S2271, active: false }, action: h[2], keywords: KEYWORDS, today })).toBeNull();
  });
});

describe("status from history", () => {
  const h = parseNjHistory(S2271_HISTORY)!;

  it("moves an 'introduced' bill to committee, never backward", () => {
    expect(statusFromHistory(h, "introduced")).toBe("committee");
    expect(statusFromHistory(h, "passed_chamber")).toBe("passed_chamber");
    expect(statusFromHistory(h, "in_committee")).toBe("in_committee"); // same stage, no flip
  });

  it("reads NJ's enactment and floor passage", () => {
    const enacted = [...h, { date: "2027-01-08", description: "Approved P.L.2027, c.4" }, { date: "2027-01-09", description: "Filed with Secretary of State" }];
    expect(statusFromHistory(enacted, "passed_chamber")).toBe("enacted");
    expect(statusFromHistory([...h, { date: "2026-12-14", description: "Passed by the Senate (30-5)" }], "committee")).toBe("passed_chamber");
  });
});

describe("hearings", () => {
  const now = new Date("2026-12-11T15:00:00Z");

  it("keys one hearing once across sources, spellings and twin rows", () => {
    expect(hearingKey({ state: "nj", billNumber: "S 2271", date: "2026-12-14" })).toBe("NJ:S2271:2026-12-14");
    expect(hearingKey({ state: "NJ", billNumber: "S2271", date: "2026-12-14" })).toBe("NJ:S2271:2026-12-14");
  });

  it("reads LegiScan's calendar in the state's own clock", () => {
    const cal = [
      { type_id: 1, event_hash: "dffef382", type: "Hearing", date: "2026-12-10", time: "10:00", location: "Committee Room 10, 3rd Floor, State House Annex, Trenton, NJ", description: "Senate Law and Public Safety Hearing" },
      { type_id: 9, type: "Floor", date: "2026-12-15", time: "", description: "Floor" },
      { type_id: 2, type: "Executive Session", date: "2027-01-20", time: "1:30 PM", description: "House Judiciary Executive Session" },
      { type_id: 1, date: "TBD" },
    ];
    const h = hearingsFromLegiscanCalendar(cal, "NJ");
    expect(h).toHaveLength(2);
    expect(h[0]).toMatchObject({ date: "2026-12-10", committee: "Senate Law and Public Safety Committee", time_known: true, starts_at: "2026-12-10T15:00:00.000Z", source_ref: "dffef382" });
    expect(h[1]).toMatchObject({ committee: "House Judiciary Committee", starts_at: "2027-01-20T18:30:00.000Z" });
    expect(hearingsFromLegiscanCalendar(undefined, "NJ")).toEqual([]);
    expect(hearingsFromLegiscanCalendar(cal.slice(0, 1), "IL")[0].starts_at).toBe("2026-12-10T16:00:00.000Z");
  });

  it("parses both clock styles", () => {
    expect(parseClock("10:00")).toEqual({ hh: 10, mm: 0 });
    expect(parseClock("1:30 PM")).toEqual({ hh: 13, mm: 30 });
    expect(parseClock("12:15 AM")).toEqual({ hh: 0, mm: 15 });
    expect(parseClock("TBA")).toBeNull();
  });

  it("reads NJ's committee agendas", () => {
    const day = [
      { Agenda_Type: "Q", Agenda_Status: "S", Committee_House: "S", Agenda_Date_Parameter: "2026-12-14-12:00:00", AgendaTypeDescription: "Quorum" },
      { Agenda_Type: "M", Agenda_Status: "S", Committee_House: "SBA", Code_Description: "Senate Budget and Appropriations", Agenda_Date_Parameter: "2026-12-14-11:00:00", AgendaTypeDescription: "Meeting", Agenda_Time_Start: "2026-12-14T11:00:00-05:00", Agenda_Location: "Committee Room 4" },
      { Agenda_Type: "M", Agenda_Status: "C", Committee_House: "AAN", Agenda_Date_Parameter: "2026-12-10-10:00:00", AgendaTypeDescription: "Meeting" },
    ];
    const m = njMeetings(day);
    expect(m).toHaveLength(1);
    expect(njAgendaPath(m[0])).toBe("2026-12-14-11:00:00/SBA/Meeting");
    expect(njHearing(m[0])).toMatchObject({
      date: "2026-12-14", starts_at: "2026-12-14T16:00:00.000Z", time_known: true,
      committee: "Senate Budget and Appropriations Committee",
      source_url: "https://www.njleg.state.nj.us/live-proceedings/2026-12-14-11:00:00/SBA/Meeting",
    });
    expect(njMeetings({ error: 1 })).toEqual([]);
    expect(njAgendaBillKeys({ Bill: "S2271 (SCS)", IdenticalBillNumber: "A1203" })).toEqual(["S2271", "A1203"]);
    expect(njAgendaBillKeys({ Bill: "", IdenticalBillNumber: null })).toEqual([]);
  });

  it("announces only upcoming hearings on tracked, active bills inside the window", () => {
    const h = { date: "2026-12-14", starts_at: "2026-12-14T16:00:00.000Z", time_known: true };
    expect(hearingAlertable({ bill: S2271, hearing: h, now })).toBe(true);
    expect(hearingAlertable({ bill: { ...S2271, kratom_relevance: "pro" }, hearing: h, now })).toBe(true);
    expect(hearingAlertable({ bill: { ...S2271, kratom_relevance: "neutral" }, hearing: h, now })).toBe(false);
    expect(hearingAlertable({ bill: { ...S2271, active: false }, hearing: h, now })).toBe(false);
    expect(hearingAlertable({ bill: S2271, hearing: { ...h, date: "2026-12-10", starts_at: "2026-12-10T15:00:00.000Z" }, now })).toBe(false);
    expect(hearingAlertable({ bill: S2271, hearing: { date: addDays("2026-12-11", 30), time_known: false, starts_at: null }, now })).toBe(false);
    // Later today, time known and still ahead → yes; already started → no.
    expect(hearingAlertable({ bill: S2271, hearing: { date: "2026-12-11", starts_at: "2026-12-11T20:00:00.000Z", time_known: true }, now })).toBe(true);
    expect(hearingAlertable({ bill: S2271, hearing: { date: "2026-12-11", starts_at: "2026-12-11T14:00:00.000Z", time_known: true }, now })).toBe(false);
  });

  it("writes an approved, pushable alert that spawns no campaign", () => {
    const key = "NJ:S2271:2026-12-14";
    const row = hearingAlertRow({
      bill: S2271, key, source: "nj_leg",
      hearing: { date: "2026-12-14", starts_at: "2026-12-14T16:00:00.000Z", time_known: true, committee: "Senate Budget and Appropriations Committee", location: "Committee Room 4", source_url: "https://www.njleg.state.nj.us/x" },
    });
    expect(row).toMatchObject({ kind: "bill_event", severity: "alert", locality: "NJ", bill_id: S2271.id, action_required: false, moderation_status: "approved", dedupe_key: `hearing:${key}`, occurs_at: "2026-12-14T16:00:00.000Z" });
    expect(row.title).toBe("NJ S 2271 hearing set: Senate Budget and Appropriations Committee, Mon, Dec 14");
    expect(row.body.split("\n")[0]).toContain("Monday, December 14 at 11:00 AM EST");
    expect(row.body).toContain("New Jersey Legislature committee agenda");
  });

  it("gives the Eastern date", () => {
    expect(easternToday(new Date("2026-12-12T03:00:00Z"))).toBe("2026-12-11");
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
  });
});

/** A tiny stand-in for the two tables recordHearings touches. */
function fakeDb() {
  const hearings: Record<string, unknown>[] = [];
  const alerts: Record<string, unknown>[] = [];
  const table = (name: string) => {
    const rows = name === "bill_hearings" ? hearings : alerts;
    let filters: [string, unknown][] = [];
    let pending: Record<string, unknown> | null = null;
    let patch: Record<string, unknown> | null = null;
    let err: { code: string; message: string } | null = null;
    const q = {
      select: () => q,
      eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
      upsert: (row: Record<string, unknown>) => {
        if (!rows.some((r) => r.dedupe_key === row.dedupe_key)) { pending = { id: `h${rows.length}`, ...row }; rows.push(pending); }
        return q;
      },
      insert: (row: Record<string, unknown>) => {
        if (rows.some((r) => r.dedupe_key === row.dedupe_key)) err = { code: "23505", message: "duplicate" };
        else { pending = { id: `a${rows.length}`, ...row }; rows.push(pending); }
        return q;
      },
      update: (p: Record<string, unknown>) => { patch = p; return q; },
      maybeSingle: async () => {
        if (err) return { data: null, error: err };
        if (pending) return { data: { id: pending.id }, error: null };
        const hit = rows.find((r) => filters.every(([k, v]) => r[k] === v));
        filters = [];
        return { data: hit ? { id: hit.id } : null, error: null };
      },
      then: (resolve: (v: unknown) => void) => {
        if (patch) rows.filter((r) => filters.every(([k, v]) => r[k] === v)).forEach((r) => Object.assign(r, patch));
        resolve({ error: null });
      },
    };
    return q;
  };
  return { db: { from: table }, hearings, alerts };
}

describe("recordHearings", () => {
  const now = new Date("2026-12-11T15:00:00Z");
  const upcoming = { date: "2026-12-14", starts_at: "2026-12-14T16:00:00.000Z", time_known: true, committee: "Senate Budget and Appropriations Committee", location: null, description: "Committee meeting", source_ref: "SBA", source_url: null };

  it("records and alerts once, even when both sources and both twin rows report it", async () => {
    const { db, hearings, alerts } = fakeDb();
    const first = await recordHearings(db, { bill: S2271, hearings: [upcoming], source: "nj_leg", now });
    expect(first).toMatchObject({ seen: 1, added: 1, alerted: 1 });
    expect(hearings[0]).toMatchObject({ dedupe_key: "NJ:S2271:2026-12-14", alert_id: "a0", source: "nj_leg" });
    expect(alerts).toHaveLength(1);

    const twin = { ...S2271, id: "19fcb156-c2f1-49c4-a074-71d9b17ed45d", bill_number: "S2271" };
    const again = await recordHearings(db, { bill: twin, hearings: [upcoming], source: "legiscan", now });
    expect(again).toMatchObject({ seen: 1, added: 0, alerted: 0 });
    expect(hearings).toHaveLength(1);
    expect(alerts).toHaveLength(1);
  });

  it("records a past hearing without alerting, and writes nothing on a dry run", async () => {
    const { db, hearings, alerts } = fakeDb();
    const past = { ...upcoming, date: "2026-12-10", starts_at: "2026-12-10T15:00:00.000Z" };
    expect(await recordHearings(db, { bill: S2271, hearings: [past], source: "legiscan", now })).toMatchObject({ added: 1, alerted: 0 });
    expect(alerts).toHaveLength(0);

    const dry = await recordHearings(db, { bill: S2271, hearings: [upcoming], source: "nj_leg", dry: true, now });
    expect(dry).toMatchObject({ added: 1, alerted: 1 });
    expect(hearings).toHaveLength(1);
    expect(alerts).toHaveLength(0);
  });
});
