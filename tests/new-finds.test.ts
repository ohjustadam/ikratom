import { describe, expect, it } from "vitest";
import { alreadyFollowed, findsNote, isNewFind } from "../scripts/lib/new-finds.mjs";

type Answer = { data?: { id: string }[]; error?: { message: string } };
/** A stand-in for supabase-js: every filter returns itself, limit() answers. */
function db(answers: Record<string, Answer>) {
  const asked: string[] = [];
  return {
    asked,
    from(table: string) {
      const q: Record<string, unknown> = {};
      for (const f of ["select", "eq", "neq"]) q[f] = () => q;
      q.ilike = (_: string, v: string) => { asked.push(v); return q; };
      q.limit = async () => answers[table] ?? { data: [] };
      return q;
    },
  };
}
const find = (place: string, on: string, followed = false) => ({ place, on, url: `https://x.gov/${on}`, quote: "…an Ordinance Banning the Sale of Kratom…", followed });

describe("is it a new find", () => {
  it("counts a first or newer document, once", () => {
    expect(isNewFind({ before: null, on: "2026-12-21" })).toBe(true);
    expect(isNewFind({ before: "2026-12-07", on: "2026-12-21" })).toBe(true);
    expect(isNewFind({ before: "2026-12-21", on: "2026-12-21" })).toBe(false);
  });
  it("leaves out a meeting that was filed, and a town with nothing", () => {
    expect(isNewFind({ before: null, on: "2027-01-05", filed: true })).toBe(false);
    expect(isNewFind({ before: null, on: null })).toBe(false);
  });
});

describe("do we follow this town already", () => {
  it("yes when a watch, a meeting or a story names it", async () => {
    for (const t of ["local_vote_watches", "municipal_meetings", "policy_alerts"]) expect(await alreadyFollowed(db({ [t]: { data: [{ id: "1" }] } }) as never, "Joplin, MO")).toBe(true);
  });
  it("no when nothing does, or when the database did not answer", async () => {
    expect(await alreadyFollowed(db({}) as never, "North Chicago, IL")).toBe(false);
    expect(await alreadyFollowed(db({ policy_alerts: { error: { message: "timeout" } } }) as never, "North Chicago, IL")).toBe(false);
  });
  it("asks for the city, not the city and state", async () => {
    const d = db({}); await alreadyFollowed(d as never, "North Chicago, IL");
    expect(d.asked).toEqual(["North Chicago%", "North Chicago%", "%North Chicago%"]);
  });
});

describe("the note", () => {
  it("is not sent when we follow every town in it", () => {
    expect(findsNote([find("Joplin, MO", "2026-12-21", true)])).toBeNull();
    expect(findsNote([])).toBeNull();
  });
  it("quotes the document, links it, and names the known towns in one line", () => {
    const n = findsNote([find("Northlake, IL", "2026-12-07"), find("North Chicago, IL", "2026-12-21"), find("Joplin, MO", "2026-12-21", true)])!;
    expect(n.title).toBe("Kratom in the documents of 2 towns we don't follow yet");
    expect(n.body.indexOf("North Chicago")).toBeLessThan(n.body.indexOf("Northlake"));
    expect(n.body).toContain("https://x.gov/2026-12-21");
    expect(n.body).toContain("Banning the Sale of Kratom");
    expect(n.body).toContain("already followed: Joplin, MO");
  });
  it("stays short on a big day", () => {
    const n = findsNote(Array.from({ length: 14 }, (_, i) => find(`Town ${i}, IL`, "2026-12-21")))!;
    expect(n.body.match(/document dated/g)).toHaveLength(10);
    expect(n.body).toContain("And 4 more");
  });
});
