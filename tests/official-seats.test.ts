import { describe, expect, it } from "vitest";
import { readList, districtKey, cleanName, sameHolder } from "../scripts/lib/official-list.mjs";
import { listAge, seatDecisions, seatWrites, unsettledIncumbents, winnersOf } from "../scripts/lib/official-seats.mjs";
import { feedsFor, textOfBytes } from "../scripts/lib/official-feeds.mjs";
import { termEnd } from "../scripts/lib/seat-moves.mjs";

/**
 * Who sits where, read from a chamber's own list (check-official-rosters.mjs).
 * The two promises: nobody who left is still written to, and nobody is dropped
 * on a misread, an old list, or a list of next term's members.
 */
const today = "2026-12-22";
const people = ["Ann Abbott", "Bob Baker", "Carl Costa", "Dana Doyle", "Earl Evans", "Fay Foster", "Gus Grant", "Hope Hill", "Ivan Ives", "Jane Jones", "Kurt Kane", "Lena Long"];
const ours = (names = people) => names.map((name, i) => ({ id: `m${i + 1}`, name, district: String(i + 1), email: null as string | null, party: null, start: "2024-12-04" }));
const table = (rows: [string, string, string?][]) => `<table><tr><th>District</th><th>Name</th><th>Email</th></tr>${rows.map(([d, n, e]) => `<tr><td>${d}</td><td>${n}</td><td>${e ? `<a href="mailto:${e}">${e}</a>` : ""}</td></tr>`).join("")}</table>`;
const listed = (change: Record<number, string> = {}) => people.map((n, i) => [String(i + 1), change[i + 1] ?? n] as [string, string]);
const URL_ = "https://house.example.gov/members";
const seat = (d: number, over: Record<string, unknown> = {}) => ({ id: `s${d}`, district: String(d), kind: "regular", election_date: "2026-11-03", handover_date: "2026-12-02", status: "on_ballot", incumbent_id: `m${d}`, incumbent_name: people[d - 1], winner_name: null as string | null, winner_id: null, result_sources: [], sources_md: null, ...over });
const decide = (html: string, seats: ReturnType<typeof seat>[] = [], members = ours()) => {
  const list = readList(html, URL_, members)!;
  return seatDecisions({ members, seats, list, onPage: (n: string) => html.includes(n), today, totalSeats: 12 });
};

describe("reading a list", () => {
  it("learns which column is the district and which the name, and takes the printed address", () => {
    const got = readList(table(listed().map(([d, n]) => [d, `Rep. ${n}`, `${n.split(" ")[1].toLowerCase()}@house.example.gov`])), URL_, ours())!;
    expect(got.rows).toHaveLength(12);
    expect(got.rows[1]).toMatchObject({ district: "2", name: "Bob Baker", email: "baker@house.example.gov" });
  });
  it("reads New Hampshire's tab-separated file, floterial districts and all", () => {
    const members = ours().map((m, i) => ({ ...m, district: `Coos ${i + 1}` }));
    const file = ["LastName\tFirstName\tCounty\tDistrict\tWorkEmail", ...people.map((n, i) => `${n.split(" ")[1]}\t${n.split(" ")[0]}\tCoos\t${i + 1}\t${n.replace(" ", ".")}@gc.nh.gov`)].join("\n");
    const got = readList(file, "https://gc.nh.gov/downloads/Members.txt", members)!;
    expect(got.rows[0]).toMatchObject({ district: districtKey("Coos 1"), name: "Ann Abbott", email: "ann.abbott@gc.nh.gov" });
  });
  it("latin-1 bytes are not mangled", () => {
    expect(textOfBytes(Buffer.from("Ren\xe9e", "latin1"))).toBe("Renée");
    expect(textOfBytes(Buffer.from("Renée", "utf8"))).toBe("Renée");
  });
  it("a representative-elect is not in office, until the term has begun", () => {
    const html = table(listed().flatMap(([d, n]) => (d === "8" ? [[d, `Representative ${n}`], [d, "Representative-Elect Brian Armas"]] : d === "9" ? [[d, "Representative-Elect Zed Zane"]] : [[d, `Representative ${n}`]]) as [string, string][]));
    const names = (seated: boolean) => readList(html, URL_, ours(), { seated })!.rows.map((r) => r.name);
    expect(names(false)).not.toContain("Brian Armas");
    expect(names(false)).not.toContain("Zed Zane");
    expect(names(true)).toContain("Zed Zane");
    expect(names(true)).not.toContain("Brian Armas"); // Hope Hill still sits there
  });
  it("keeps the whole date of a death or resignation", () => {
    const got = readList(table(listed({ 3: "Carl Costa (Deceased 12/13/2026)" })), URL_, ours())!;
    expect(got.left).toEqual([expect.objectContaining({ district: "3", why: "Deceased 12/13/2026" })]);
  });
  it("Bill is a name; nicknames are one person; relatives are not", () => {
    expect(cleanName("Rep. Bill Smith (R)")).toBe("Bill Smith");
    expect(sameHolder({ name: "Jim Gruber" }, { name: "James Gruber" })).toBe("exact");
    expect(["exact", "yes"]).not.toContain(sameHolder({ name: "Brian Armas" }, { name: "Kara Armas" }));
  });
});

describe("what the list decides", () => {
  it("a seat past its day with no stored result: the member still listed was re-elected, the one replaced was not", () => {
    const d = decide(table(listed({ 5: "Nora New" })), [seat(4), seat(5)]);
    expect(d.reelected.map((x: { o: { name: string } }) => x.o.name)).toEqual(["Dana Doyle"]);
    expect(d.successor).toEqual([expect.objectContaining({ s: expect.objectContaining({ id: "s5" }), t: expect.objectContaining({ name: "Nora New" }) })]);
  });
  it("nobody leaves on an absence", () => {
    const d = decide(table(listed().filter(([x]) => x !== "6")));
    expect(d.left).toEqual([]);
    expect(d.successor).toEqual([]);
    expect(d.absent.map((x: { o: { name: string } }) => x.o.name)).toEqual(["Fay Foster"]);
  });
  it("a seat printed as vacant empties it; one won last month is held", () => {
    const html = table(listed({ 7: "Vacant" }));
    expect(decide(html).left).toHaveLength(1);
    const fresh = ours(); fresh[6].start = "2026-12-07";
    const d = decide(html, [], fresh);
    expect(d.left).toEqual([]);
    expect((d.hold[0] as { why: string }).why).toMatch(/still prints it as vacant/);
  });
  it("one person under two records is folded, not retired as a stranger", () => {
    const members = [...ours(), { id: "m13", name: "Robert Baker", district: "12", email: null, party: null, start: "2024-12-04" }];
    const html = table(listed());
    const d = seatDecisions({ members, seats: [], list: readList(html, URL_, ours())!, onPage: () => true, today, totalSeats: 12 });
    expect(d.double).toEqual([expect.objectContaining({ o: expect.objectContaining({ id: "m13" }), keep: expect.objectContaining({ id: "m2" }) })]);
  });
  it("a winner whose term has not begun changes nothing", () => {
    const d = decide(table(listed({ 2: "Nora New" })), [seat(2, { handover_date: "2027-01-06", winner_name: "Nora New", status: "successor_elected" })]);
    expect(d.successor).toEqual([]);
    expect((d.hold[0] as { why: string }).why).toMatch(/before 2027-01-06/);
  });
});

describe("is the list today's", () => {
  const rows = (change: Record<number, string>) => listed(change).map(([d, name]) => ({ district: d, name }));
  const won = (over = {}) => [2, 3, 4].map((d) => seat(d, { status: "swapped", winner_name: `New ${people[d - 1]}er`, ...over }));
  it("one that still shows the people who left is last term's, and is not acted on", () => {
    expect(listAge({ rows: rows({}), seats: won(), today, size: 12 }).state).toBe("old");
    expect(decide(table(listed()), won() as ReturnType<typeof seat>[]).reelected).toEqual([]);
  });
  it("one that already shows next term's winners is early", () => {
    const next = { 2: "Newt Bakerer", 3: "Newt Costaer", 4: "Newt Doyleer" };
    const seats = [2, 3, 4].map((d) => seat(d, { handover_date: "2027-01-06", status: "successor_elected", winner_name: next[d as 2] }));
    expect(listAge({ rows: rows(next), seats, today, size: 12 }).state).toBe("early");
  });
  it("one that is missing a tenth of the seats is short", () => {
    expect(listAge({ rows: rows({}).slice(0, 10), seats: [], today, size: 12 }).state).toBe("short");
  });
});

describe("seats with no stored winner", () => {
  it("their members do not count for or against a page", () => {
    expect([...unsettledIncumbents([seat(1), seat(2, { winner_name: "Nora New" }), seat(3, { handover_date: "2027-01-06" }), seat(4, { status: "incumbent_reelected" })], today)]).toEqual(["m1"]);
  });
  it("two winners are two, a Jr. is one", () => {
    expect(winnersOf({ winner_name: "Greg Vetter, Steve Sauter" })).toEqual(["Greg Vetter", "Steve Sauter"]);
    expect(winnersOf({ winner_name: "John Smith, Jr." })).toEqual(["John Smith, Jr."]);
  });
});

describe("what gets written", () => {
  const x = { state: "NH", office: "state_house", url: URL_, today, termDay: "2026-12-02", seats: [], districtText: (k: string) => k, cap: 4 };
  const none = { reelected: [], successor: [], added: [], left: [], twice: [] };
  const o = { id: "m1", name: "Ann Abbott", district: "1" };
  const write = (d: Record<string, unknown[]>) => seatWrites({ ...none, ...d } as unknown as Parameters<typeof seatWrites>[0], x) as unknown as { inserts: { row: Record<string, unknown> }[]; held: string[] };
  it("a newcomer we had missed starts on the term's first day; a mid-term change starts today", () => {
    const w = write({ added: [{ s: null, t: { name: "Nora New", email: "n@gc.nh.gov" }, district: "4" }], successor: [{ s: null, o, t: { name: "Zed Zane" }, district: "1" }] });
    expect(w.inserts.map((i) => [i.row.winner_name, i.row.handover_date, i.row.kind, i.row.incumbent_id])).toEqual([["Zed Zane", today, "vacancy", "m1"], ["Nora New", "2026-12-02", "vacancy", null]]);
  });
  it("too many departures from one list in one day are held as a misread", () => {
    const w = write({ left: people.slice(0, 5).map((name, i) => ({ o: { ...o, id: `m${i}`, name }, district: String(i), why: "vacant" })) });
    expect(w.inserts).toEqual([]);
    expect(w.held[0]).toMatch(/5 members would leave/);
  });
});

describe("when a term ends", () => {
  const cal = (over: Record<string, unknown>) => ({ state: "ME", office: "state_house", cycle_year: 2026, term_years: 2, total_seats: 151, seats_up: 151, term_start_rule: "first_wednesday_december", new_term_starts: "2026-12-02", ...over });
  const at = (state: string, office: string, rows: object[], on = () => true) => termEnd({ state, office, district: "1" }, rows, on, today);
  it("is null when the state has no proven rule", () => {
    expect(at("CO", "state_house", [cal({ state: "CO", term_start_rule: null, new_term_starts: null })])).toBeNull();
    expect(at("IL", "state_senate", [cal({ state: "IL", office: "state_senate" })])).toBeNull();
  });
  it("is this winter's handover for a term that has not turned over yet", () => {
    expect(at("KS", "state_house", [cal({ state: "KS", new_term_starts: "2027-01-11" })])).toBe("2027-01-11");
  });
});

describe("the files chambers publish", () => {
  it("New Hampshire's member file serves both chambers; Nevada's site is never read", () => {
    expect(feedsFor("NH-state_house", today).map((f: { url: string }) => f.url)).toContain("https://gc.nh.gov/downloads/Members.txt");
    expect(feedsFor("NV-state_house", today)).toEqual([]);
  });
});
