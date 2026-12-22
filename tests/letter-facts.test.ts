import { afterEach, describe, expect, it, vi } from "vitest";
import { inventsInLetter, toldByMember } from "../src/modules/compose/letter-facts";
import { ownWords } from "../src/modules/compose/letter-repair";

/**
 * Personalize and the alert response letter can't make things up about the
 * member. Every line marked "real" is what the site's model wrote on
 * 2026-12-21, through the site's own code, for made-up members who said no such thing.
 */
const SHOP = "I run a small tea and herb shop on Main Street. A lot of my regulars buy kratom leaf from me, and they are polite, working people. I check ID for everyone at the counter. When the city talked about a ban, three of them asked me where they were supposed to go.";
const BROTHER = "My brother drinks kratom tea. He is easier to be around now and our family has dinner together again on Sundays. I don't want to see that taken away from him by people who have never met him.";
const USER = "I take plain leaf kratom in the mornings before work. I tried a lot of other things first and this is what I stuck with. I buy it from a shop that tests every batch and I want it kept that way.";
const THIN = "This matters to me because people I know would lose something they count on. Please listen to them before you vote on it.";
const CAMPAIGN = `Dear {{recipient_title}} {{recipient_last_name}},

I'm writing as a constituent regarding recent kratom-related policy activity in MA.

Kratom is the leaf of a tree. A law written for one can easily catch the other. The order runs until December 9, 2028.

Sincerely,
{{full_name}}
{{city}}, {{state}}`;
const ALERT = { title: "County considers restrictions on Kratom products", body: "Lake Okeechobee County officials are reviewing a proposal. The draft ordinance would require retailers to obtain a special permit." };
const VETERAN = toldByMember({ advocate_type: "veteran" });

describe("lines the model made up", () => {
  it.each([
    ["real: years for the brother", "My brother has been drinking kratom tea for years, and it has made him easier to be around; our family now gathers for dinner together again on Sundays.", [BROTHER]],
    ["real: a health reason", "The issue matters deeply to me because people I know rely on this natural leaf for relief and would lose a vital resource if it were restricted.", [THIN]],
    ["real: an army career and an illness", "I served in the U.S. Army for 12 years and, after returning home, discovered natural leaf kratom as a safe, affordable way to manage my chronic pain.", VETERAN],
    ["real: long use", "I am writing as a veteran and long\u2011time advocate for natural leaf kratom.", VETERAN],
    ["real: daily use", "It has become a vital part of my daily routine.", VETERAN],
    ["real: a statistic from memory", "The CDC reports that alcohol causes 88,000 deaths annually in the U.S.", VETERAN],
    ["the branch alone", "I am a veteran of the U.S. Army and I ask you to vote no.", VETERAN],
    ["the illness alone", "I live with anxiety and I ask you to vote no.", [USER]],
    ["use, for a shop owner whose regulars buy it", "I use kratom myself, and so do my regulars.", [SHOP]],
    ["a wrong number of years", "I have used kratom for twelve years.", ["6 years using kratom"]],
    ["a job", "As a nurse, I ask you to vote no.", [USER]],
    ["a workplace", "I work at the warehouse and I ask you to vote no.", [USER]],
    ["a shop", "I own a small business here in town.", [USER]],
    ["a family", "My wife and kids depend on me.", [USER]],
    ["a bill nobody mentioned", "Please vote no on the pending bill.", [USER]],
    ["our old example bill number", "Please do not advance HB 1649.", [USER]],
  ])("%s", (_name, line, told) => {
    expect(inventsInLetter(line, { told, own: CAMPAIGN, source: `${ALERT.title}\n${ALERT.body}` })).toBe(true);
  });
});

describe("letters that stick to the story get through", () => {
  it.each([
    ["shop owner (real)", "I run a small tea and herb shop on Main Street, and I see the impact of policy changes on my regulars every day. When the city talked about a ban, three of my polite, working\u2011people customers asked me where they were supposed to go. That conversation reminded me why I\u2019m writing.", [SHOP]],
    ["brother (real)", "My brother drinks kratom tea, and it\u2019s made him easier to be around. Thanks to it, our family has dinner together again on Sundays. I don\u2019t want that to be taken away from him by people who have never met him.", [BROTHER]],
    ["their own use (real)", "I write as a constituent who starts each day with plain leaf kratom before work. I\u2019ve tried many other options, but this is what I\u2019ve stuck with. I buy it from a shop that tests every batch, and I want that standard preserved.", [USER]],
    ["the years they gave", "I have used kratom for six years.", ["6 years using kratom"]],
    ["years counted from a date", "I have used kratom for seven years.", ["I have used kratom since 2019."]],
    ["what they picked on their profile", "I am a veteran and I ask the county to add a natural-leaf carve-out.", VETERAN],
    ["the illness they told us", "Kratom helps me with my back pain after my injuries.", ["Kratom helps me with back pain since I was injured at work."]],
  ])("%s", (_name, line, told) => {
    expect(inventsInLetter(`${CAMPAIGN}\n${line}`, { told, own: CAMPAIGN })).toBe(false);
  });

  it("never blames the AI for the campaign's own lines, even reworded", () => {
    const own = "As a kratom consumer for many years, I manage my pain with it. Please oppose HB 12. Alcohol kills 88,000 people a year.";
    expect(inventsInLetter(own, { told: [SHOP], own })).toBe(false);
    expect(inventsInLetter("As a kratom consumer for many years, I ask you to oppose HB 12.", { told: [SHOP], own })).toBe(false);
  });
  it("but a date in the campaign letter doesn't back a made-up length of use", () => {
    expect(inventsInLetter("I have used kratom for nine years.", { told: [USER], own: CAMPAIGN })).toBe(true);
  });
});

// The two buttons themselves, with a made-up member and a canned Groq reply.
const site = vi.hoisted(() => {
  process.env.GROQ_API_KEY = "test";
  return { profile: {} as Record<string, unknown>, alert: {} as Record<string, unknown> };
});
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => true }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "made-up" } } }) },
    from: (table: string) => {
      const row = { profiles: site.profile, policy_alerts: site.alert }[table] ?? null;
      const q = { select: () => q, eq: () => q, single: async () => ({ data: row, error: null }), maybeSingle: async () => ({ data: row, error: null }) };
      return q;
    },
  }),
}));
function groqSays(reply: unknown) {
  const fetched = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }), { headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetched);
  return fetched;
}
afterEach(() => vi.unstubAllGlobals());

describe("Personalize", () => {
  const press = async (story: string, line: string) => {
    site.profile = { full_name: "Jordan Sample", state: "MA", kratom_story: story };
    const fetched = groqSays({ personalized_body: CAMPAIGN.replace("Kratom is", `${line}\n\nKratom is`), what_changed: "x" });
    const { personalizeCampaignBody } = await import("../src/modules/campaigns/actions-personalize");
    const result = await personalizeCampaignBody({ campaignBody: CAMPAIGN, campaignTitle: "Kratom policy in MA" });
    return { result, prompt: String(fetched.mock.calls[0][1].body) };
  };
  it("swaps a line the AI made up for the member's own words", async () => {
    const { result, prompt } = await press(BROTHER, "My brother has been drinking kratom tea for years.");
    expect(result.personalized_body).not.toContain("for years");
    expect(result.personalized_body).toContain(`${ownWords({ kratom_story: BROTHER }, null)}\n\nKratom is`);
    expect(result.what_changed).toBe("Added a line or two in your own words.");
    expect(prompt).not.toContain("(consumer)");
  });
  it("keeps the member's own letter when nothing good is left", async () => {
    const { result } = await press(BROTHER, "x".repeat(70) + " and my brother has been drinking kratom tea for years while I served");
    expect(result).not.toHaveProperty("personalized_body");
    expect(result.error).toMatch(/Your letter is unchanged/);
  });
  it("hands over a letter that sticks to the story", async () => {
    const { result } = await press(BROTHER, "My brother drinks kratom tea.");
    expect(result.personalized_body).toContain("My brother drinks kratom tea.");
  });
});

describe("the alert response letter", () => {
  const press = async (profile: Record<string, unknown>, body: string, tone?: "formal" | "personal" | "urgent") => {
    site.profile = { full_name: "Jordan Sample", city: "Okeechobee", state: "FL", ...profile };
    site.alert = { kind: "bill_event", locality: "ALL", ...ALERT };
    const fetched = groqSays({ subject: "Please add a natural-leaf carve-out", body });
    const { draftAlertResponse } = await import("../src/modules/alerts/rebuttal-actions");
    return { result: await draftAlertResponse({ alertId: "x", tone }), fetched };
  };
  const honest = "I am a veteran living in Okeechobee. The draft ordinance would treat natural leaf kratom and concentrated extracts alike. Please add a natural-leaf carve-out.";
  it("takes out a made-up life story and keeps the rest", async () => {
    const { result } = await press({ advocate_type: "veteran" }, `${honest} I served in the U.S. Army for 12 years.`);
    expect(result).toMatchObject({ ok: true, provider: "groq", body: honest });
  });
  it("hands over a letter that sticks to the facts", async () => {
    const { result } = await press({ advocate_type: "veteran" }, honest);
    expect(result).toMatchObject({ ok: true, provider: "groq", body: honest });
  });
  it.each([{}, { advocate_type: "consumer" }, { kratom_story: "  " }])("doesn't ask the AI when there is nothing to go on: %j", async (profile) => {
    const { result, fetched } = await press(profile, honest);
    expect(result).toMatchObject({ ok: true, provider: "template" });
    expect(fetched).not.toHaveBeenCalled();
  });
  it.each(["formal", "personal", "urgent"] as const)("our own plain letter claims nothing about them either (%s)", async (tone) => {
    const { result } = await press({}, honest, tone);
    const letter = result.ok ? result.body : "";
    expect(letter).toContain("I live in Okeechobee, FL.");
    expect(letter).not.toMatch(/consumer in|constituent|who uses/);
    expect(inventsInLetter(letter, { told: [], source: ALERT.title })).toBe(false);
  });
});
