/**
 * Share it v2 (migration 0345): the link report, the member's note, the
 * self-check's problem finder, and the migration's own safety properties.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { assembleBreakdown, cleanNote } from "@/lib/link-breakdown";
import { outcomeWords, healthChecks } from "@/app/admin/link-box/words";
import { findProblems } from "../scripts/check-link-box.mjs";

const HEALTHY = {
  trigger_ok: true, insert_grant_ok: true, insert_policy_ok: true, pending_tips: 1, oldest_pending_hours: 5,
  campaign_requests_open: 0, missed_notices: 0, log_rows: 3, bytes: 64 * 1024,
};

describe("assembleBreakdown — the link report", () => {
  it("counts what we have and what the member can do, for a known local ban story", () => {
    const b = assembleBreakdown({
      mode: "existing",
      story: { id: "s1", title: "Sequim mulls kratom ban" },
      bill: { id: "b1", label: "WA Sequim ordinance", status: "Pending", local: true, officials: 7 },
      campaigns: [{ slug: "sequim", title: "Tell Sequim council: regulate, don't ban" }],
      meeting: { id: "m1", when: "Dec 2", body: "Sequim City Council" },
      state: "WA",
    });
    const by = Object.fromEntries(b.parts.map((p) => [p.key, p]));
    expect(by.story.state).toBe("have");
    expect(by.campaign).toMatchObject({ state: "have", href: "/campaigns/sequim", action: "Send your letter" });
    expect(by.officials).toMatchObject({ state: "have", href: "/bills/b1" });
    expect(by.meeting).toMatchObject({ state: "have", href: "/meetings/m1" });
    expect(by.share).toMatchObject({ href: "/news/s1" });
    expect(b.have).toBe(6); // story, bill, campaign, meeting, officials, state
    expect(b.actions).toBe(4); // letter, meeting, officials, share
  });

  it("marks a just-sent link as coming and a requested campaign as asked", () => {
    const b = assembleBreakdown({ mode: "added", alert: { id: "a1", approved: false }, campaigns: [], campaignAsked: true, state: "ALL" });
    const by = Object.fromEntries(b.parts.map((p) => [p.key, p]));
    expect(by.alert.state).toBe("new");
    expect(by.campaign.state).toBe("asked");
    expect(by.officials.state).toBe("none"); // "ALL" is not a state
    expect(by.share).toBeUndefined(); // nothing public to pass on yet
  });

  it("offers nothing to do when nothing is known", () => {
    const b = assembleBreakdown({ mode: "new", campaigns: [] });
    expect(b.have).toBe(0);
    expect(b.actions).toBe(0);
    expect(b.parts.find((p) => p.key === "alert")?.detail).toMatch(/Share it/);
  });

  it("shows a pending vote watch when no meeting date is known", () => {
    const b = assembleBreakdown({ mode: "existing", campaigns: [], watch: { place: "Whatcom County, WA" }, state: "WA" });
    expect(b.parts.find((p) => p.key === "meeting")).toMatchObject({ state: "have", detail: expect.stringMatching(/Whatcom County/) });
  });
});

describe("cleanNote", () => {
  it("keeps one clean line of at most 280 characters", () => {
    expect(cleanNote("  the vote is\nnext   Tuesday \u0007")).toBe("the vote is next Tuesday");
    expect(cleanNote("x".repeat(400))?.length).toBe(280);
    expect(cleanNote("   ")).toBeNull();
    expect(cleanNote(undefined)).toBeNull();
  });
});

describe("check-link-box findProblems", () => {
  it("is quiet when everything is wired", () => {
    expect(findProblems(HEALTHY, { share_added: 3, look_existing_story: 9 })).toEqual([]);
  });

  it("pages when members can no longer send links, or are not told the outcome", () => {
    expect(findProblems({ ...HEALTHY, insert_policy_ok: false }, {}).join()).toMatch(/can no longer send/);
    expect(findProblems({ ...HEALTHY, trigger_ok: false }, {}).join()).toMatch(/not told/);
    expect(findProblems(null, {})).toHaveLength(1);
  });

  it("pages when a quarter of answers are errors, but not on a handful", () => {
    expect(findProblems(HEALTHY, { share_error_save: 3, share_ai_fallback: 1, share_added: 4 }).join()).toMatch(/4 of 8/);
    expect(findProblems(HEALTHY, { share_error_save: 2, share_added: 1 })).toEqual([]);
  });

  it("pages on a link waiting more than three days", () => {
    expect(findProblems({ ...HEALTHY, oldest_pending_hours: 80 }, {}).join()).toMatch(/80 hours/);
  });
});

describe("Share it health words", () => {
  it("names each counter in plain words with where it came from", () => {
    expect(outcomeWords("share_existing_story")).toBe("We had the story (Share it button)");
    expect(outcomeWords("look_looked_new")).toBe("New link, looked at only (share sheet)");
    expect(outcomeWords("mystery")).toBe("mystery");
    expect(healthChecks(HEALTHY).every((c) => c.ok)).toBe(true);
    expect(healthChecks(null)[0].ok).toBe(false);
  });
});

describe("migration 0345 stays private and bounded", () => {
  const sql = readFileSync(new URL("../supabase/migrations/0345_share_it_v2.sql", import.meta.url), "utf8").toLowerCase();

  it("turns on RLS for every new table", () => {
    for (const t of ["link_box_daily", "link_box_log", "link_box_sharers"]) {
      expect(sql).toMatch(new RegExp(`alter table public\\.${t}\\s+enable row level security`));
    }
  });

  it("keeps every new function away from anon and members", () => {
    const fns = [...sql.matchAll(/create or replace function public\.([a-z_]+)\(/g)].map((m) => m[1]);
    expect(fns.length).toBeGreaterThanOrEqual(4);
    for (const f of fns) expect(sql).toMatch(new RegExp(`revoke all on function public\\.${f}\\([^)]*\\) from public, anon, authenticated`));
  });

  it("prunes the log and indexes the member link", () => {
    expect(sql).toContain("interval '14 days'");
    expect(sql).toContain("max(id) - 5000");
    expect(sql).toContain("on public.link_box_sharers (user_id)");
  });
});
