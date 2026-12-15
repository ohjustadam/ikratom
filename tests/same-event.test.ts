/**
 * same-event — the helpers around the classifier's AI "same news event?" check.
 *
 * The AI call itself is live; these pin what it is shown and how its answer is
 * read, because a wrong read either hides a real story (a bad number taken as a
 * match) or lets repeats back in (a good answer thrown away).
 */
import { describe, it, expect } from "vitest";
import {
  SAME_EVENT_CANDIDATES,
  SAME_EVENT_SYSTEM,
  buildSameEventPrompt,
  isLaterStep,
  pickSameEvent,
  sameEventCandidates,
} from "../scripts/lib/same-event.mjs";

const alerts = [
  { id: "a1", title: "DOJ, HHS Announce Temporary Schedule I Controls for Enhanced 7-OH", locality: "FED" },
  { id: "a2", title: "Everett, WA weighs ban on kratom products - FOX 13 Seattle", locality: "WA" },
  { id: "a3", title: "Leon County Commission votes for partial ban of kratom products", locality: "FL" },
];

describe("sameEventCandidates", () => {
  it("puts the items that share words with the article first, and keeps them in age order", () => {
    const picked = sameEventCandidates(alerts, "City of Everett considering ban on kratom products", 2);
    expect(picked.map((a) => a.id)).toContain("a2");
    expect(picked).toHaveLength(2);
    // Age order is preserved, so the numbers the AI sees read oldest to newest.
    expect(alerts.indexOf(picked[0])).toBeLessThan(alerts.indexOf(picked[1]));
  });

  it("keeps an old item a late rewrite repeats, ahead of newer unrelated ones", () => {
    const busy = [
      { id: "dea", title: "DEA temporarily schedules 7-OH under new thresholds", locality: "FED" },
      ...Array.from({ length: 80 }, (_, i) => ({ id: `n${i}`, title: `Town ${i} council discusses vape shop rules`, locality: "OH" })),
    ];
    const picked = sameEventCandidates(busy, "Feds tighten restrictions: DEA schedules 7-OH");
    expect(picked).toHaveLength(SAME_EVENT_CANDIDATES);
    expect(picked[0].id).toBe("dea");
  });

  it("skips rows without a title", () => {
    expect(sameEventCandidates([{ id: "x", title: "" }, ...alerts], "kratom")).not.toContainEqual({ id: "x", title: "" });
  });
});

describe("buildSameEventPrompt", () => {
  it("numbers the published items from 1 with their state, and describes the new article", () => {
    const p = buildSameEventPrompt(
      { title: "Everett considers ban on kratom sales", source_name: "KOMO" },
      { summary: "The Everett City Council will weigh a ban.", specific_locality: "Everett, WA" },
      alerts,
    );
    expect(p).toMatch(/^NEW ARTICLE\nHeadline: Everett considers ban on kratom sales\nOutlet: KOMO\nPlace: Everett, WA\nSummary: /);
    expect(p).toContain("1. [FED] DOJ, HHS Announce");
    expect(p).toContain("2. [WA] Everett, WA weighs ban");
    expect(p).toContain("3. [FL] Leon County Commission");
  });

  it("tells the AI that a later step, another place, or a new voice is a new event", () => {
    expect(SAME_EVENT_SYSTEM).toMatch(/taking effect/);
    expect(SAME_EVENT_SYSTEM).toMatch(/different city, county or\s+state/);
    expect(SAME_EVENT_SYSTEM).toMatch(/When unsure, answer null/);
  });
});

describe("pickSameEvent", () => {
  it("returns the numbered item", () => {
    expect(pickSameEvent({ same: 2, why: "same council proposal" }, alerts)?.id).toBe("a2");
    expect(pickSameEvent({ same: "3" }, alerts)?.id).toBe("a3");
  });

  it("treats null, out-of-range, fractional and garbage answers as a new event", () => {
    for (const same of [null, undefined, "", false, 0, 4, -1, 1.5, "2a", "null", "yes", true]) {
      expect(pickSameEvent({ same }, alerts)).toBeNull();
    }
    expect(pickSameEvent(null, alerts)).toBeNull();
    expect(pickSameEvent("2", alerts)).toBeNull();
  });
});

describe("isLaterStep", () => {
  it("keeps an outcome apart from the proposal before it (replay, 2026-12-15)", () => {
    expect(isLaterStep("Arnold, Missouri Bans Synthetic Kratom, Restricts Sales", "Arnold City Council to consider new restrictions on THC and kratom products")).toBe(true);
    expect(isLaterStep("Leon County Commission votes for partial ban of kratom products", "Leon County Weighs Kratom Sales Ban")).toBe(true);
    expect(isLaterStep("Federal ban on 7-OH takes effect nationwide", "DEA plans two-year ban on potent synthetic kratom derivatives")).toBe(true);
  });

  it("does not split two reports of the same step", () => {
    expect(isLaterStep("City of Everett considering ban on kratom products", "Everett, WA weighs ban on kratom products")).toBe(false);
    expect(isLaterStep("Joplin council votes to amends kratom ban", "Joplin council votes to amend kratom ban; allowing possession")).toBe(false);
    expect(isLaterStep("San Diego City Attorney sues pair of smoke shops", "San Diego Sues Smoke Shop Owner Over Kratom Sales")).toBe(false);
  });

  it("overrides the AI when it files an outcome under the proposal", () => {
    const list = [{ id: "p", title: "Arnold City Council to consider new restrictions on kratom" }];
    expect(pickSameEvent({ same: 1 }, list, "Arnold bans synthetic kratom")).toBeNull();
    expect(pickSameEvent({ same: 1 }, list, "Arnold council will consider kratom limits")?.id).toBe("p");
  });
});
