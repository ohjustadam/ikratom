/**
 * repeat-alerts — grouping published intel alerts that report one story, and
 * the copy each group keeps (scripts/collapse-repeat-alerts.mjs). Headlines and
 * states are real ones from the 2026 backlog.
 */
import { describe, it, expect } from "vitest";
import { groupRepeats, pickKeeper, planCollapse, statesNamed } from "../scripts/lib/repeat-alerts.mjs";

type A = { id: string; created_at: string; kind: string; title: string; locality: string; source_url?: string | null };
let n = 0;
const a = (title: string, locality: string, day: string, kind = "news_break", source_url: string | null = "https://x"): A =>
  ({ id: `a${++n}`, created_at: `2026-${day}T12:00:00Z`, kind, title, locality, source_url });

describe("statesNamed", () => {
  it("reads full names and unambiguous postal codes", () => {
    expect([...statesNamed("'Gas station heroin.' TN passes full kratom ban")]).toContain("TN");
    expect([...statesNamed("Kansas bill would label kratom a Schedule 1 drug")]).toContain("KS");
  });
  it("does not read Washington, LA, IN or OR as states", () => {
    expect(statesNamed("Washington discusses potential kratom ban - CIProud.com").has("WA")).toBe(false);
    expect(statesNamed("LA County issues warning after fatal overdoses").has("LA")).toBe(false);
    expect(statesNamed("Ban IN effect OR not").size).toBe(0);
    expect(statesNamed("Lawmakers in Washington state eye ban").has("WA")).toBe(true);
  });
  it("does not read the outlet's name", () => {
    expect(statesNamed("Why 2 more states will soon ban kratom, a potentially addictive herbal product - FOX21 News Colorado").size).toBe(0);
    expect([...statesNamed("Why 2 more states, including Tennessee, will soon ban kratom - Louisiana Illuminator")]).toEqual(["TN"]);
  });
});

describe("groupRepeats", () => {
  it("groups the wire copies and leaves a different story alone", () => {
    const groups = groupRepeats([
      a("Trump officials issue a ban on synthetic kratom but spare plant favored by supplement users", "FED", "12-07", "dea_action"),
      a("Trump officials issue a ban on synthetic kratom - WBTV", "NC", "12-08", "fda_action"),
      a("Trump officials issue a ban on synthetic kratom - WCJB", "FL", "12-08", "dea_action"),
      a("Jackson County leaders to discuss ban on kratom products", "MO", "12-08"),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toHaveLength(3);
  });

  it("does not join copies more than two weeks after the first", () => {
    const groups = groupRepeats([
      a("Hochul signs legislation banning synthetic kratom products", "NY", "06-01"),
      a("Hochul signs legislation banning synthetic kratom products", "ALL", "07-01"),
    ]);
    expect(groups).toHaveLength(0);
  });
});

describe("pickKeeper", () => {
  it("keeps the national copy of a federal story", () => {
    const g = [
      a("7-OH: FDA pushes to ban substance sold at gas stations - KOLO", "NV", "05-09", "fda_action"),
      a("7-OH: FDA pushes to ban substance sold at gas stations - KBTX", "FED", "05-10", "fda_action"),
    ];
    expect(pickKeeper(g).locality).toBe("FED");
  });

  it("keeps the copy tagged to the state the headline names", () => {
    const g = [
      a("'Gas station heroin.' TN passes full kratom ban - WGME", "NH", "05-08"),
      a("'Gas station heroin.' TN passes full kratom ban - MSN", "TN", "05-09"),
    ];
    expect(pickKeeper(g).locality).toBe("TN");
  });

  it("keeps the state most copies carry for a local story", () => {
    const g = [
      a("Normal Town Council prohibits kratom sales within city limits", "IA", "06-01"),
      a("Normal Town Council prohibits kratom sales within city limits", "IL", "06-02"),
      a("Normal Town Council prohibits kratom sales within city limits", "IL", "06-03"),
    ];
    expect(pickKeeper(g).locality).toBe("IL");
  });

  it("keeps a nationwide copy of a wire story carried in 3+ states", () => {
    const g = [
      a("Kratom faces increasing scrutiny from states and the feds", "FL", "06-06"),
      a("Kratom faces increasing scrutiny from states and the feds", "IN", "06-06"),
      a("Kratom faces increasing scrutiny from states and the feds", "NE", "06-06"),
      a("Kratom faces increasing scrutiny from states and the feds - Stateline", "ALL", "06-12"),
    ];
    expect(pickKeeper(g).locality).toBe("ALL");
  });

  it("otherwise keeps the earliest copy", () => {
    const g = [
      a("Everett considers ban on sale, distribution of kratom products", "WA", "06-01"),
      a("City of Everett considers ban on sale, distribution of kratom products", "WA", "06-02"),
    ];
    expect(pickKeeper(g).created_at.startsWith("2026-06-01")).toBe(true);
  });
});

describe("planCollapse", () => {
  it("hides every copy but the keeper and flags a state in doubt", () => {
    const plan = planCollapse([
      a("KC Council unanimously bans 7-OH, restricts kratom with new ordinance - FOX4KC", "KS", "05-09"),
      a("KC Council unanimously bans 7-OH, restricts kratom with new ordinance - Yahoo", "MO", "05-09"),
    ]);
    expect(plan).toHaveLength(1);
    expect(plan[0].hide).toHaveLength(1);
    expect(plan[0].stateInDoubt).toBe(true);
  });
});
