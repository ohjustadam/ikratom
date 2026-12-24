import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { kratomItems } from "../scripts/lib/legistar-events.mjs";
import { decideHold, holdMeeting } from "../scripts/lib/meeting-file.mjs";
import { docketItems } from "../scripts/lib/open-agendas.mjs";
import { putOffNote, putOffWords } from "../scripts/lib/put-off.mjs";

/**
 * Items a town is putting off (2026-12-24). The layouts are cut from real
 * agendas; where the item was another subject, "kratom" stands in for it.
 */
const STODDARD = "SELECTMEN’S MEETING\nStoddard Town Hall\nDecember 28, 2026\n6PM\nTO BE SIGNED/APPROVED\n\uf0b7 Minutes\nNEW BUSINESS\n\uf0b7 Old Forest Road Issues – Table until next meeting\n\uf0b7 Cameras at Gould House\n\uf0b7 BTLA Update\n\uf0b7 Kratom ban request – Table until next meeting\n\uf0b7 Budget\no Highway\nMISC CORRESPONDENCE\nAdjournment";
const LIBERTY = (remark: string) => `VIII. Public Hearings \r\n     A.    Resolution approving a final development plan for an outdoor event space at \r\n           104 E. Franklin Street with associated variances in the City of Liberty, Clay \r\n           County, Missouri (P&Z Case 26-38FDP) \r\n     B.    Ordinance prohibiting the sale and the distribution of kratom in the Community \r\n           Improvement District ${remark} \r\n     C.    Ordinance terminating tax increment financing within Liberty Triangle Tax \r\n           Increment Financing Plan `;
const MARYSVILLE = "Approval Of Minutes \r\n\r\n    1.  Draft Minutes 11/10/2026 \r\n\r\nPublic Hearing \r\n\r\n        Amendments to MMC Ch. 22D.030 on kratom and the \r\n        Transportation Element \r\n        Recommended Motion: I move to continue the Public Hearing scheduled for \r\n        November 24th to the December 8th Planning Commission meeting. \r\n\r\nNew Business \r\n\r\nAdjournment \r\n";

describe("an item the agenda puts off", () => {
  it("is caught in the layouts towns really use", () => {
    expect(docketItems(STODDARD, "2026-12-28")).toMatchObject({ putOff: "Table until next meeting", onDocket: [{}] });
    expect(docketItems(LIBERTY("(postpone to December 21, 2026)"), "2026-12-14").putOff).toBe("postpone to December 21, 2026");
    expect(docketItems(MARYSVILLE, "2026-11-24").putOff).toBe("continue the Public Hearing scheduled for November 24th to the December 8th");
  });
  it.each([
    "Kratom ordinance. DEFERRED AT THE REQUEST OF THE APPLICANT", "Kratom shop permit. Application withdrawn by the applicant.",
    "Ordinance 12 banning kratom (WITHDRAWN)", "Kratom ban - staff requests to table", "Kratom ordinance, continued to a date uncertain",
    "Tabled to January 11: kratom ordinance", "Kratom ordinance: carry over to the next regularly scheduled meeting", "Kratom item removed from the agenda",
    "Continue kratom ordinance to the regular City Council meeting of Monday, January 11, 2027", "Kratom ban, postponed indefinitely",
  ])("reads: %s", (s) => expect(putOffWords(s, "2026-12-28")).toBeTruthy());
});

describe("an item that will be heard", () => {
  it("was put off TO this meeting, or from an earlier one", () => {
    expect(docketItems(LIBERTY("(postponed from December 14, 2026)"), "2026-12-21").putOff).toBeNull();
    for (const s of ["Kratom ordinance, continued to December 28, 2026", "Deferred from October 13, 2026 Town Council Meeting: kratom ordinance", "Kratom ban (postponed from 11/16 Item 5b)",
      "Kratom ban, which was tabled until the next meeting", "Kratom ban, tabled at the request of the sponsor on December 14", "Tabled items: kratom ordinance", "Continued discussion of the kratom ordinance"]) expect(putOffWords(s, "2026-12-28")).toBeNull();
  });
  it("stands next to an item that is put off", () => {
    const swap = STODDARD.replace("BTLA Update", "KEEP").replace("Kratom ban request – Table until next meeting", "BTLA Update – Table until next meeting").replace("KEEP", "Kratom ban request");
    expect(docketItems(swap, "2026-12-28")).toMatchObject({ putOff: null, onDocket: [{}] });
    expect(docketItems(swap.replace(/\uf0b7 /g, ""), "2026-12-28").putOff).toBeNull(); // no bullets, only lines
  });
  it("delays the law, not the vote, or takes comments that day", () => {
    for (const s of ["Ordinance postponing the effective date of the kratom ban to March 1, 2027", "Ordinance continuing the moratorium on kratom sales until June 1, 2027", "Continue the kratom ban until June 1, 2027",
      "Kratom ordinance: open the public hearing, take testimony and continue to January 11, 2027", "I move to approve the first reading of the kratom ordinance and set a public hearing to January 11, 2027",
      "Kratom ordinance. Any outstanding business will be carried over to the next scheduled board meeting.", "Kratom ordinance. Any item may be removed from the consent agenda."]) expect(putOffWords(s, "2026-12-28")).toBeNull();
  });
  it("is on the same agenda as a kratom item that is put off", () => {
    expect(docketItems(`${STODDARD}\n\uf0b7 Second reading: ordinance on the sale of kratom to minors`, "2026-12-28").putOff).toBeNull();
  });
});

describe("a long packet", () => {
  it("is judged by the agenda at its front, not by the draft ordinance behind it", () => {
    const packet = `${LIBERTY("(postpone to December 21, 2026)")}\n${"Payroll report and other attachments of the city.\n".repeat(600)}\nORDINANCE. Section 1. The sale of kratom is prohibited. Public hearing held.`;
    const d = docketItems(packet, "2026-12-14");
    expect(d.onDocket.length + d.mentions.length).toBeGreaterThan(1);
    expect(d.putOff).toBe("postpone to December 21, 2026");
  });
});

describe("a clerk's own item rows", () => {
  it("carry the verdict, notes included", () => {
    const rows = [{ EventItemTitle: "Kratom ban", EventItemAgendaNote: "<p>Continued to January 11, 2027</p>" }, { EventItemTitle: "Kratom age limit" }];
    expect(kratomItems(rows, "2026-12-28").map((h) => h.putOff)).toEqual(["Continued to January 11, 2027", null]);
    expect(kratomItems(rows).every((h) => h.putOff === null)).toBe(true); // no day, no verdict
  });
});

describe("what happens to it", () => {
  const row = { state: "NH", locality: "Stoddard, NH", body_name: "Select Board", meeting_at: "2026-12-28T23:00:00Z", agenda_url: "https://s/389", discovered_via: "open_agenda_scan" };
  const on = (o: object) => ({ ...row, id: "m1", moderation_status: "approved", ai_notes: null, ...o });
  it("is not filed, and a rejected copy does not count as one", () => {
    expect(decideHold([], row).action).toBe("held");
    expect(decideHold([on({ moderation_status: "rejected" })], row).action).toBe("held");
    expect(decideHold([on({ body_name: "Planning Commission", agenda_url: "https://s/2" })], row).action).toBe("held");
  });
  it("leaves a meeting that is already on the calendar to a person, and says so once", () => {
    expect(decideHold([on({ agenda_url: null })], row)).toMatchObject({ action: "flag", id: "m1", live: true });
    expect(decideHold([on({ ai_notes: 'x · [put off] The agenda says: "y".' })], row).action).toBe("known");
    expect(decideHold([on({ moderation_status: "pending_review" })], row)).toMatchObject({ action: "flag", live: false });
  });
  it("marks it once in the database, and changes nothing else", async () => {
    const saved = on({ ai_notes: "from a news story" }), writes: { table: string; what: Record<string, unknown> }[] = [];
    const db = { from: (table: string) => {
      const answer = (data: unknown) => { const q: Record<string, unknown> = { then: (ok: (v: unknown) => void) => ok({ data, error: null }) }; for (const k of ["select", "eq", "gte", "lte", "limit"]) q[k] = () => q; return q; };
      return { ...answer([saved]), update: (what: Record<string, unknown>) => { writes.push({ table, what }); Object.assign(saved, what); return answer([{ id: saved.id }]); }, insert: (what: Record<string, unknown>) => { writes.push({ table, what }); return answer(null); } };
    } };
    expect(await holdMeeting(db, row, "Table until next meeting", { dry: true })).toMatchObject({ action: "flag", live: true });
    expect(writes).toHaveLength(0);
    expect(await holdMeeting(db, row, "Table until next meeting")).toMatchObject({ action: "flag", live: true });
    expect(writes.map((w) => w.table)).toEqual(["municipal_meetings", "admin_audit_log"]);
    expect(writes[0].what).toEqual({ ai_notes: '[put off] The agenda says: "Table until next meeting" (https://s/389). · from a news story' });
    expect(await holdMeeting(db, row, "Table until next meeting")).toMatchObject({ action: "known" });
    expect(writes).toHaveLength(2);
  });
  it("the owner's note quotes the agenda", () => {
    const h = { place: "Stoddard, NH", on: "2026-12-28", url: "https://s/389", words: "Table until next meeting" };
    expect(putOffNote([])).toBeNull();
    expect(putOffNote([h])).toMatchObject({ title: "Kratom put off: Stoddard, NH", body: expect.stringContaining('"Table until next meeting"') });
    expect(putOffNote([h])!.body).toContain("no member was told");
    expect(putOffNote([{ ...h, live: true }])).toMatchObject({ title: expect.stringContaining("On our calendar"), body: expect.stringContaining("/admin/meetings") });
  });
  it("both daily scans ask before they file", () => {
    const small = readFileSync("scripts/scan-open-agendas.mjs", "utf8"), big = readFileSync("scripts/scan-legistar-tenants.mjs", "utf8");
    expect(small.indexOf("it.putOff")).toBeGreaterThan(0);
    expect(small.indexOf("it.putOff")).toBeLessThan(small.indexOf("await fileMeeting("));
    expect(big.indexOf("!h.putOff")).toBeGreaterThan(0);
    expect(big.indexOf("!h.putOff")).toBeLessThan(big.indexOf('from("municipal_meetings").insert'));
  });
});
