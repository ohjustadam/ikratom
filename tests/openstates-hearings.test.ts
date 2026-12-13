/**
 * "Hearing set" heads-ups from OpenStates' events API (2026-12-13).
 *
 * The NJ fixture is the meeting OpenStates returned on 2026-12-11 for the
 * Senate Law and Public Safety Committee (name, start_date and agenda bills as
 * it gave them; other fields follow v3.openstates.org/openapi.json): the
 * 12-10 hearing where S2271 ("CJ's Law") passed and nobody was warned.
 */
import { describe, it, expect } from "vitest";
import {
  openStatesEventsUrl, billMatchKeys, hearableBill, billSessionYears, hearingFitsSession,
  openStatesStart, openStatesCommittee, openStatesHearing, openStatesAgendaBills,
  hearingsFromOpenStatesEvents, hearingAlertable, hearingAlertRow, hearingKey,
} from "../scripts/lib/bill-hearings.mjs";

const billEntity = (identifier: string, session = "222") => ({
  note: "", name: identifier, entity_type: "bill", organization: null, person: null,
  bill: { id: `ocd-bill/${identifier}`, session, identifier, title: "", other_identifiers: [] }, vote: null,
});

const NJ_LPS = {
  id: "ocd-event/9c1f0a52-0000-4000-8000-000000001210",
  name: "Meeting of the Senate Law and Public Safety Committee",
  jurisdiction: { id: "ocd-jurisdiction/country:us/state:nj/government", name: "New Jersey", classification: "state" },
  description: "",
  classification: "committee-meeting",
  start_date: "2026-12-10T15:00:00+00:00",
  end_date: "",
  all_day: false,
  status: "tentative",
  upstream_id: "",
  deleted: false,
  location: { name: "Committee Room 4, 1st Floor, State House Annex, Trenton, NJ", url: "" },
  sources: [{ url: "https://www.njleg.state.nj.us/live-proceedings/2026-12-10-10:00:00/SLP/Meeting", note: "" }],
  participants: [{ note: "host", name: "Senate Law and Public Safety", entity_type: "organization", organization: null, person: null }],
  agenda: ["A 2163", "A 2240", "S 231", "S 829", "S 929", "S 2271"].map((b, i) => ({
    description: b, classification: [], order: i, subjects: [], notes: [], extras: {}, related_entities: [billEntity(b)], media: [],
  })),
};

const NJ_SESSIONS = [{ state: "NJ", legiscan_session_id: 2250, session_name: "2026-2027 Regular Session", year_start: 2026, year_end: 2027, sine_die: false, special: false }];
const nj = (over: Record<string, unknown>) => ({
  state: "NJ", active: true, kratom_relevance: "anti", status: "committee", session_id: "2250", session_sine_die: false, legiscan_bill_id: 1, ...over,
});
const NJ_BILLS = [
  nj({ id: "s2271-ls", bill_number: "S 2271", title: "\"CJ's Law\"; Criminalizes manufacture and distribution of kratom" }),
  nj({ id: "s2271-os", bill_number: "S2271", session_id: "222", legiscan_bill_id: null }),
  nj({ id: "s829", bill_number: "S 829" }),
  nj({ id: "a1203", bill_number: "A 1203" }),
];

describe("the events request", () => {
  it("asks for one state's agendas, sources and committees, bills only", () => {
    const u = new URL(openStatesEventsUrl({ state: "NJ", after: "2026-12-13", before: "2027-01-04", page: 2 }));
    expect(u.origin + u.pathname).toBe("https://v3.openstates.org/events");
    expect(u.searchParams.get("jurisdiction")).toBe("nj");
    expect(u.searchParams.get("after")).toBe("2026-12-13");
    expect(u.searchParams.get("before")).toBe("2027-01-04");
    expect(u.searchParams.get("require_bills")).toBe("true");
    expect(u.searchParams.getAll("include")).toEqual(["agenda", "sources", "participants"]);
    expect(u.searchParams.get("page")).toBe("2");
    expect(u.searchParams.get("per_page")).toBe("20");
  });
});

describe("bill numbers", () => {
  it("treats S/SB, H/HB and A/AB as one number (NC is 'S 59' in OpenStates, 'SB 59' in LegiScan)", () => {
    expect(billMatchKeys("SB 59")).toEqual(["SB59", "S59"]);
    expect(billMatchKeys("S 59")).toEqual(["S59", "SB59"]);
    expect(billMatchKeys("H 4641")).toEqual(["H4641", "HB4641"]);
    expect(billMatchKeys("A 1203")).toEqual(["A1203", "AB1203"]);
  });
  it("keeps every other prefix exact", () => {
    expect(billMatchKeys("HJR 0147")).toEqual(["HJR147"]);
    expect(billMatchKeys("LD 1546")).toEqual(["LD1546"]);
    expect(billMatchKeys("S.B. 58")).toEqual(["SB58", "S58"]);
  });
});

describe("which bills can still be heard", () => {
  it("only active anti/pro bills that aren't finished, in an open session", () => {
    expect(hearableBill(NJ_BILLS[0])).toBe(true);
    expect(hearableBill({ ...NJ_BILLS[0], status: "enacted" })).toBe(false);
    expect(hearableBill({ ...NJ_BILLS[0], status: "dead" })).toBe(false);
    expect(hearableBill({ ...NJ_BILLS[0], session_sine_die: true })).toBe(false);
    expect(hearableBill({ ...NJ_BILLS[0], kratom_relevance: "neutral" })).toBe(false);
    expect(hearableBill({ ...NJ_BILLS[0], active: false })).toBe(false);
  });
  it("reads a row's session years from its LegiScan id or its label", () => {
    expect(billSessionYears(NJ_BILLS[0], NJ_SESSIONS)).toEqual({ year_start: 2026, year_end: 2027 });
    expect(billSessionYears({ state: "PA", session_id: "2025-2026" }, [])).toEqual({ year_start: 2025, year_end: 2026 });
    expect(billSessionYears({ state: "NJ", session_id: "222" }, NJ_SESSIONS)).toBeNull();
  });
  it("lets a session's own years (and pre-filing the year before) hold a hearing", () => {
    const y = { year_start: 2027, year_end: 2027 };
    expect(hearingFitsSession("2027-02-03", y)).toBe(true);
    expect(hearingFitsSession("2026-12-15", y)).toBe(true);
    expect(hearingFitsSession("2028-02-03", y)).toBe(false);
    expect(hearingFitsSession("2028-02-03", null)).toBe(true);
  });
});

describe("an event's start", () => {
  it("reads the UTC time OpenStates gives as the state's own day and hour", () => {
    expect(openStatesStart(NJ_LPS, "NJ")).toEqual({ date: "2026-12-10", starts_at: "2026-12-10T15:00:00.000Z", time_known: true });
  });
  it("keeps the state's date for an evening meeting that is already tomorrow in UTC", () => {
    expect(openStatesStart({ start_date: "2027-01-06T03:00:00+00:00" }, "CA")?.date).toBe("2027-01-05");
  });
  it("reads a time with no offset as the state's wall clock", () => {
    expect(openStatesStart({ start_date: "2027-01-12T09:00:00" }, "MT")).toEqual({ date: "2027-01-12", starts_at: "2027-01-12T16:00:00.000Z", time_known: true });
    expect(openStatesStart({ start_date: "2027-01-12 09:00:00-0700" }, "MT")?.starts_at).toBe("2027-01-12T16:00:00.000Z");
  });
  it("knows no time for a bare date, an all-day event or local midnight", () => {
    expect(openStatesStart({ start_date: "2027-01-12" }, "MT")).toEqual({ date: "2027-01-12", starts_at: null, time_known: false });
    expect(openStatesStart({ ...NJ_LPS, all_day: true }, "NJ")?.time_known).toBe(false);
    expect(openStatesStart({ start_date: "2026-12-15T05:00:00+00:00" }, "NJ")).toEqual({ date: "2026-12-15", starts_at: null, time_known: false });
  });
  it("gives up on what it can't read", () => {
    expect(openStatesStart({ start_date: "next Tuesday" }, "NJ")).toBeNull();
    expect(openStatesStart({}, "NJ")).toBeNull();
  });
});

describe("the committee", () => {
  it("takes it from the meeting's name", () => {
    expect(openStatesCommittee(NJ_LPS)).toBe("Senate Law and Public Safety Committee");
    expect(openStatesCommittee({ name: "House Committee on Health and Human Services" })).toBe("House Committee on Health and Human Services");
  });
  it("falls back to the host committee for a bare name", () => {
    expect(openStatesCommittee({ name: "Senate Judiciary", classification: "committee-meeting", participants: [{ entity_type: "organization", name: "Senate Judiciary" }] }))
      .toBe("Senate Judiciary Committee");
  });
  it("is null for a floor session: that vote is caught after the fact by the bill-action alerts", () => {
    expect(openStatesCommittee({ name: "Senate Session", classification: "floor", participants: [{ entity_type: "organization", name: "New Jersey Legislature" }] })).toBeNull();
  });
});

describe("one event as a hearing", () => {
  it("maps the NJ meeting to the fields every source shares", () => {
    expect(openStatesHearing(NJ_LPS, "NJ")).toEqual({
      date: "2026-12-10",
      starts_at: "2026-12-10T15:00:00.000Z",
      time_known: true,
      committee: "Senate Law and Public Safety Committee",
      location: "Committee Room 4, 1st Floor, State House Annex, Trenton, NJ",
      description: "Committee meeting",
      source_ref: NJ_LPS.id,
      source_url: NJ_LPS.sources[0].url,
    });
  });
  it("drops cancelled and deleted meetings", () => {
    expect(openStatesHearing({ ...NJ_LPS, status: "cancelled" }, "NJ")).toBeNull();
    expect(openStatesHearing({ ...NJ_LPS, name: `${NJ_LPS.name} - CANCELED` }, "NJ")).toBeNull();
    expect(openStatesHearing({ ...NJ_LPS, deleted: true }, "NJ")).toBeNull();
  });
  it("lists the agenda's bills with OpenStates' session label", () => {
    const bills = openStatesAgendaBills(NJ_LPS);
    expect(bills.map((b) => b.identifier)).toEqual(["A 2163", "A 2240", "S 231", "S 829", "S 929", "S 2271"]);
    expect(bills[0].session).toBe("222");
    const bare = { agenda: [{ related_entities: [{ entity_type: "bill", name: "SB 32", bill: null }, { entity_type: "organization", name: "Senate Judiciary" }] }] };
    expect(openStatesAgendaBills(bare)).toEqual([{ identifier: "SB 32", session: null, title: null }]);
  });
});

describe("the 12-10 NJ hearing, matched to tracked bills", () => {
  const { matches, skipped } = hearingsFromOpenStatesEvents([NJ_LPS], { state: "NJ", bills: NJ_BILLS, sessions: NJ_SESSIONS });

  it("finds S 829 and S 2271, and nothing it doesn't track", () => {
    expect(matches.map((m) => m.bill.id).sort()).toEqual(["s2271-ls", "s829"]);
    expect(skipped).toEqual([]);
  });
  it("puts a twin's hearing on the LegiScan row, once", () => {
    expect(matches.filter((m) => m.bill.bill_number.replace(/\s/g, "") === "S2271")).toHaveLength(1);
    expect(matches.find((m) => m.identifier === "S 2271")?.bill.id).toBe("s2271-ls");
  });
  it("would have warned members the day before", () => {
    const m = matches.find((x) => x.bill.id === "s2271-ls")!;
    expect(hearingAlertable({ bill: m.bill, hearing: m.hearing, now: new Date("2026-12-09T15:00:00Z") })).toBe(true);
    expect(hearingAlertable({ bill: m.bill, hearing: m.hearing, now: new Date("2026-12-10T16:00:00Z") })).toBe(false);
  });
  it("shares NJ's and LegiScan's dedupe key, so a hearing they reported doesn't alert twice", () => {
    const m = matches.find((x) => x.bill.id === "s2271-ls")!;
    expect(hearingKey({ state: "NJ", billNumber: m.bill.bill_number, date: m.hearing.date })).toBe("NJ:S2271:2026-12-10");
  });
  it("names OpenStates in the alert", () => {
    const m = matches.find((x) => x.bill.id === "s2271-ls")!;
    const row = hearingAlertRow({ bill: m.bill, hearing: m.hearing, key: "NJ:S2271:2026-12-10", source: "openstates" });
    expect(row.title).toBe("NJ S 2271 hearing set: Senate Law and Public Safety Committee, Thu, Dec 10");
    expect(row.body).toContain("Source: Open States legislative events calendar (https://www.njleg.state.nj.us/live-proceedings/");
    expect(row).toMatchObject({ kind: "bill_event", severity: "alert", moderation_status: "approved", action_required: false, dedupe_key: "hearing:NJ:S2271:2026-12-10" });
  });
  it("hears the same bill once even when two events list it that day", () => {
    const again = { ...NJ_LPS, id: "ocd-event/dup", name: "Meeting of the Senate Budget and Appropriations Committee" };
    const r = hearingsFromOpenStatesEvents([NJ_LPS, again], { state: "NJ", bills: NJ_BILLS, sessions: NJ_SESSIONS });
    expect(r.matches.filter((m) => m.bill.id === "s2271-ls")).toHaveLength(1);
  });
});

describe("numbers reused in another session", () => {
  const PA_SESSIONS = [{ state: "PA", legiscan_session_id: 2192, session_name: "2025-2026 Regular Session", year_start: 2025, year_end: 2026, sine_die: false, special: false }];
  const pa = { id: "pa-hb2058", state: "PA", bill_number: "HB 2058", active: true, kratom_relevance: "anti", status: "introduced", session_id: "2192", session_sine_die: false, legiscan_bill_id: 9 };
  const event = (date: string, session: string) => ({
    id: `ocd-event/pa-${date}`, name: "House Health Committee", classification: "committee-meeting", start_date: `${date}T14:00:00+00:00`,
    agenda: [{ related_entities: [billEntity("HB 2058", session)] }],
  });

  it("matches this session's bill", () => {
    const r = hearingsFromOpenStatesEvents([event("2026-12-16", "2025-2026")], { state: "PA", bills: [pa], sessions: PA_SESSIONS });
    expect(r.matches).toHaveLength(1);
  });
  it("skips the next session's bill with the same number, by OpenStates' label or by the date", () => {
    const byLabel = hearingsFromOpenStatesEvents([event("2026-12-16", "2027-2028")], { state: "PA", bills: [pa], sessions: PA_SESSIONS });
    expect(byLabel.matches).toEqual([]);
    expect(byLabel.skipped).toHaveLength(1);
    const byDate = hearingsFromOpenStatesEvents([event("2027-03-02", "")], { state: "PA", bills: [pa], sessions: PA_SESSIONS });
    expect(byDate.matches).toEqual([]);
  });
  it("never matches a bill that is already law or dead", () => {
    const r = hearingsFromOpenStatesEvents([event("2026-12-16", "2025-2026")], { state: "PA", bills: [{ ...pa, status: "enacted" }], sessions: PA_SESSIONS });
    expect(r.matches).toEqual([]);
  });
  it("matches North Carolina's 'S 59' to our 'SB 59'", () => {
    const nc = { id: "nc-sb59", state: "NC", bill_number: "SB 59", active: true, kratom_relevance: "anti", status: "introduced", session_id: null, session_sine_die: false, legiscan_bill_id: null };
    const ev = { id: "ocd-event/nc", name: "Senate Judiciary Committee", start_date: "2026-12-16T15:00:00+00:00", agenda: [{ related_entities: [billEntity("S 59", "2025")] }] };
    expect(hearingsFromOpenStatesEvents([ev], { state: "NC", bills: [nc], sessions: [] }).matches).toHaveLength(1);
  });
});
