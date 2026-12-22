/**
 * Banned-state safe mode (migration 0275) in the two letters the AI writes from
 * scratch: to a single official, and in response to an alert. Every member here
 * is made up, and Groq's reply is canned.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cutSentences, mendDraft, ownWords, tellable } from "../src/modules/compose/letter-repair";
import { admitsUse, letterSafety, namesHome, plainPast, safetyPrompt, unsafe } from "../src/modules/compose/letter-safety";
import { LETTER_TEMPLATES, placeholdersIn, withoutHome } from "../src/modules/compose/letter-templates";

const HOME = { city: "Lafayette", state: "LA" };
const ON = { stateName: "Louisiana", active: true, chosen: false };

describe("a line that says they use or sell kratom now", () => {
  it.each([
    "I use kratom every morning.",
    "I take plain leaf kratom in the mornings before work.",
    "I still buy it from a shop that tests every batch.",
    "I have used natural leaf kratom since 2019.",
    "I'm currently taking kratom tea.",
    "I am a responsible kratom consumer.",
    "As a long-time user, I ask you to vote no.",
    "I write as an advocate who relies on this leaf.",
    "It is a vital part of my daily routine.",
    "The leaf helps me get through a shift.",
    "I sell kratom leaf to adults only.",
    "My regulars buy kratom leaf from me.",
    "Our small shop sells it to adults.",
    "I used kratom for four years before Louisiana outlawed it last August.",
    "Since the ban took effect I have not used it, but I took kratom daily.",
  ])("is caught: %s", (line) => expect(admitsUse(line)).toBe(true));

  it.each([
    "I used kratom for four years.",
    "I took plain leaf kratom in the mornings before work.",
    "As a former kratom consumer, I ask you to vote no.",
    "I take no position on kratom extracts.",
    "Many adults use kratom responsibly, and a law written for one product can catch another.",
    "Please oppose a ban on the plain leaf.",
    "I'm writing as your constituent from Lafayette, LA about kratom policy.",
  ])("is left alone: %s", (line) => expect(admitsUse(line)).toBe(false));
});

describe("a line that says where they live", () => {
  it.each([
    "I live in Lafayette.", "Lafayette, LA", "Sincerely,\nJordan Sample\nLafayette", "I write from LA.",
    "Louisiana banned it.", "As a Louisianan, I ask you to vote no.",
  ])("is caught: %s", (line) => expect(namesHome(line, HOME)).toBe(true));
  it("finds a city typed in small letters", () => expect(namesHome("I live in Baton Rouge.", { city: "baton rouge", state: "LA" })).toBe(true));
  it.each([
    ["Many people rely on clear rules, and in many states they have them.", { city: "Many", state: "LA" }],
    ["KRATOM IN MISSISSIPPI: please say where you stand.", { city: "Gary", state: "IN" }],
    ["Arkansas is voting too.", { city: "Wichita", state: "KS" }],
    ["Please say where you stand.", { city: null, state: null }],
  ])("is not confused by: %s", (line, home) => expect(namesHome(line, home)).toBe(false));
});

describe("who gets it", () => {
  it("only a member in a banned state who hasn't turned it off", () => {
    expect(letterSafety(null, HOME, "MS")).toBeNull();
    expect(letterSafety({ ...ON, active: false }, HOME, "MS")).toBeNull();
    expect(safetyPrompt(null)).toBe("");
    // The model copies the example, so it can't hold a number of years.
    expect(safetyPrompt(letterSafety(ON, HOME, "MS"))).not.toMatch(/\byears?\b/);
  });
  it("hides the home from everyone but their own state's officials", () => {
    expect(letterSafety(ON, HOME, "LA")?.hideHome).toBe(false);
    for (const elsewhere of ["MS", "ALL", "FED", null, undefined]) expect(letterSafety(ON, HOME, elsewhere)?.hideHome).toBe(true);
  });
  it("changes nothing in a draft when safe mode is off", () => {
    const said = "I use kratom in Lafayette, LA.";
    expect(plainPast(said, null)).toBe(said);
    expect(unsafe(said, null)).toBe(false);
    expect(tellable(said, null)).toBe(said);
  });
});

const AWAY = { hideHome: true, ...HOME };
const LOCALLY = { hideHome: false, ...HOME };

describe("the member's own line, made safe", () => {
  it.each([
    ["I take plain leaf kratom in the mornings.", "I took plain leaf kratom in the mornings."],
    ["I still buy it from a shop I trust.", "I bought it from a shop I trust."],
    ["I've been drinking the tea since college.", "I drank the tea since college."],
    ["I use kratom every morning before work and have for four years.", "I used kratom every morning before work for four years."],
    ["I used kratom for four years in Lafayette.", "I used kratom for four years."],
    ["I'm writing from Lafayette, LA about kratom policy.", "I'm writing about kratom policy."],
    ["Jordan Sample, Lafayette, LA", "Jordan Sample"],
  ])("%s", (line, safe) => {
    expect(plainPast(line, AWAY)).toBe(safe);
    expect(unsafe(safe, AWAY)).toBe(false);
  });
  it.each([
    "I live in Lafayette.", "Kratom is banned in Louisiana.", "I write as a constituent.", "I sell kratom in Lafayette.",
  ])("can't be fixed, so it goes: %s", (line) => expect(unsafe(plainPast(line, AWAY), AWAY)).toBe(true));
  it("doesn't touch other people or other sentences", () => {
    for (const line of ["Many adults use kratom.", "I take issue with this leaf rule.", "I ask that you vote no."]) expect(plainPast(line, AWAY)).toBe(line);
  });
  it("the AI only reads the safe part of a story", () => {
    const story = "I use kratom before work. I live in Lafayette with my kids. I sell kratom on weekends. I want fair rules.";
    expect(tellable(story, AWAY)).toBe("I used kratom before work. I want fair rules.");
    expect(tellable(story, LOCALLY)).toContain("I live in Lafayette");
  });
});

describe("the words we borrow from a member's story", () => {
  const STORY = "My name is Jordan. I use kratom every morning before work. It cured my back pain. I was arrested once. My coworkers are good people. I want lawmakers to hear from people like me.";
  it("one line about them, one about why they care", () => {
    expect(ownWords({ kratom_story: STORY }, LOCALLY)).toBe("I used kratom every morning before work. I want lawmakers to hear from people like me.");
    expect(ownWords({ kratom_story: STORY }, null)).toBe("I use kratom every morning before work. I want lawmakers to hear from people like me.");
  });
  it.each([
    "It took away my pain.", "Kratom saved my life after pills.", "I was arrested over it last year.", "I have a doctor who knows about it.",
    "Call me at 555-123-4567 to talk about it.", "i dont really write much but its good", "I sell kratom to adults in my shop.",
  ])("never a health claim, a private trouble or half a sentence: %s", (story) => expect(ownWords({ kratom_story: story }, AWAY)).toBe(""));
  it("falls back to what they picked on their profile", () => {
    expect(ownWords({ advocate_type: "veteran", kratom_years: 4 }, null)).toBe("I am a veteran. I have used kratom for 4 years.");
    expect(ownWords({ advocate_type: "shop_owner", kratom_years: 1 }, AWAY)).toBe("I used kratom for 1 year.");
    expect(ownWords({ advocate_type: "consumer" }, null)).toBe("");
  });
});

describe("cutting a bad sentence", () => {
  const rest = "Kratom is the leaf of a tree. Please tell me where you stand on a clear, evidence-based law.";
  const bad = (s: string) => /BAD/.test(s);
  it("puts the member's words where the first one about them was", () => {
    expect(cutSentences(`Dear Rep. Example,\n\nI am BAD. It was hard. I was BAD too. ${rest}`, bad, "I want fair rules.")).toBe(`Dear Rep. Example,\n\nI want fair rules. ${rest}`);
  });
  it("doesn't say the same thing twice", () => {
    const own = "I drank kratom tea before every shift. I want lawmakers to hear from people like me.";
    expect(cutSentences(`I drank kratom tea before every night shift. I am BAD. ${rest}`, bad, own)).toBe(`I drank kratom tea before every night shift. I want lawmakers to hear from people like me. ${rest}`);
  });
  it("gives up when the request goes, or a line is broken in the middle", () => {
    expect(cutSentences(`${"Kratom is the leaf of a tree. ".repeat(4)}Please be BAD.`, bad)).toBeNull();
    expect(cutSentences(`I am a person who has been BAD for a very long time and would like\nto say so. ${rest}`, bad)).toBeNull();
  });
  it("uses the spare subject line when the AI's own is bad", () => {
    const o = { safety: null, invents: bad, words: "", spareSubject: "Kratom policy" };
    expect(mendDraft({ subject: "BAD", body: rest }, o)).toEqual({ subject: "Kratom policy", body: rest });
  });
});

describe("ready-made letters without the home", () => {
  it.each(LETTER_TEMPLATES.map((t) => [t.id, t] as const))("%s neither names nor asks for it", (_id, t) => {
    const body = withoutHome(t.body);
    expect(placeholdersIn(withoutHome(t.subject), body).filter((p) => /city|state/.test(p))).toEqual([]);
    expect(body).toContain("{{my_name}}");
    expect(body).not.toMatch(/ ,|,,|,\.|\b(?:from|of|in)[,.]|\n{3}|[ \t]$/m);
    expect(body.endsWith("{{my_name}}")).toBe(true);
  });
  it("handles a group's own wording", () => {
    expect(withoutHome("As a {{my_state}} resident, I ask you to vote no.")).toBe("As an advocate, I ask you to vote no.");
    expect(withoutHome("I live in {{my_city}}, {{my_state}} and I vote.")).toBe("I follow kratom policy and I vote.");
  });
});

it("the alert page names only the AIs a member's details go to", () => {
  const lane = /general: \[([^\]]*)\]/.exec(readFileSync("src/lib/ai/router.ts", "utf8"))![1];
  const line = /Drafting your letter[^\n]*/.exec(readFileSync("src/app/alerts/[id]/DraftResponsePanel.tsx", "utf8"))![0].toLowerCase();
  for (const ai of ["groq", "ollama", "gemini"]) expect(line.includes(ai), ai).toBe(lane.includes(ai));
});

// The buttons themselves.
const site = vi.hoisted(() => {
  process.env.GROQ_API_KEY = "test";
  return { profile: {} as Record<string, unknown>, alert: {} as Record<string, unknown>, banned: ["LA"] };
});
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => true }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "made-up" } } }) },
    from: (table: string) => {
      let state = "";
      let columns = "";
      const row = () => {
        // Only the columns that were asked for, so a forgotten one shows up here.
        if (table === "profiles") return Object.fromEntries(Object.entries(site.profile).filter(([k]) => columns.split(/,\s*/).includes(k)));
        if (table === "policy_alerts") return site.alert;
        return table === "state_status" ? { admin_leaf_status: site.banned.includes(state) ? "banned" : "legal" } : null;
      };
      const q = {
        select: (c: string) => { columns = c; return q; },
        eq: (column: string, value: string) => { if (column === "state") state = value; return q; },
        single: async () => ({ data: row(), error: null }),
        maybeSingle: async () => ({ data: row(), error: null }),
      };
      return q;
    },
  }),
}));
let sent: string[] = [];
function groqSays(body: string, subject = "Kratom policy") {
  sent = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    sent.push((JSON.parse(String(init.body)).messages as { role: string; content: string }[]).filter((m) => m.role === "user").map((m) => m.content).join("\n"));
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ subject, body }) } }] }), { headers: { "content-type": "application/json" } });
  }));
}
beforeEach(() => {
  site.profile = {
    full_name: "Jordan Sample", ...HOME, kratom_years: 4, banned_state_safe_mode: null,
    kratom_story: "I use kratom every morning before work and have for four years. I want it kept legal for people like me.",
  };
});
afterEach(() => vi.unstubAllGlobals());

const ASK = "Kratom is the leaf of a tree. Please tell me where you stand on a clear, evidence-based law.";
const USE_NOW = /\bI (?:still )?(?:use|take)\b|have used|before the ban/;
const PLACE = /Lafayette|Louisiana|\bLA\b/;

describe("the letter to a single official", () => {
  const official = (state: string | null) => ({ officialName: "Pat Example", role: "state_senate", state });
  const press = async (state: string | null, body: string) => {
    groqSays(body);
    const { draftOfficialEmail } = await import("../src/modules/compose/actions");
    const r = await draftOfficialEmail({ official: official(state) });
    if (!r.ok) throw new Error(r.error);
    return r;
  };
  const prefill = async (state: string | null) => (await import("../src/modules/compose/actions")).getComposePrefill({ official: official(state) });

  it("puts their use in the past and takes the ban off it", async () => {
    const r = await press("LA", `I have used kratom for four years before the ban. ${ASK}\n\nSincerely,\nJordan Sample\nLafayette, LA`);
    expect(r.provider).toBe("groq");
    expect(r.body).toContain("I used kratom for four years. Kratom is the leaf");
    expect(r.body).toContain("Lafayette, LA");
  });
  it("tells the AI the rules, and leaves out the home for another state", async () => {
    await press("LA", ASK);
    expect(sent[0]).toMatch(/SAFETY: kratom is banned where this advocate lives/);
    expect(sent[0]).toContain("Years they used kratom (in the past): 4");
    expect(sent[0]).toContain("CITY_STATE: Lafayette, LA");
    expect(sent[0]).not.toContain("Do NOT say where they live");
    await press("MS", ASK);
    expect(sent[0]).not.toMatch(PLACE);
    expect(sent[0]).toContain("CONSTITUENT=false");
    expect(sent[0]).toContain("Do NOT say where they live");
  });
  const WORDS = "I used kratom every morning before work for four years. I want it kept legal for people like me.";
  it.each([
    ["a use it can reword", "LA", "I take plain leaf kratom in the mornings before work.", "I took plain leaf kratom in the mornings before work."],
    ["a home it can take out", "MS", "I used kratom for four years in Lafayette.", "I used kratom for four years."],
    ["their home, to another state", "MS", "I live in Lafayette with my family.", WORDS],
    ["their home, to an official we can't place", null, "As a Louisianan, I care about this.", WORDS],
    ["that they sell it", "LA", "I sell kratom to adults only.", WORDS],
  ])("keeps the AI's letter, still personal, when it writes %s", async (_why, state, line, instead) => {
    const r = await press(state, `Dear Senator Example,\n\n${line} ${ASK}\n\nSincerely,\nJordan Sample`);
    expect(r).toMatchObject({ provider: "groq", body: `Dear Senator Example,\n\n${instead} ${ASK}\n\nSincerely,\nJordan Sample` });
  });
  it.each(["I have used kratom for four years.", "I was a kratom consumer."])("swaps what they never told us for what they did: %s", async (line) => {
    site.profile = { full_name: "Jordan Sample", ...HOME, advocate_type: "veteran" };
    expect(await press("LA", `${line} ${ASK}`)).toMatchObject({ provider: "groq", body: `I am a veteran. ${ASK}` });
  });
  it("the plain letter carries their own words when the AI's can't be saved", async () => {
    const r = await press("MS", "I sell kratom.");
    expect(r.provider).toBe("own_words");
    expect(r.body).toContain(`about kratom policy.\n\n${WORDS}\n\n`);
    expect(r.body).not.toMatch(PLACE);
    expect(admitsUse(r.body)).toBe(false);
  });
  it("the plain letter names their home only to their own officials", async () => {
    const own = await prefill("LA");
    expect(own.body).toContain("your constituent from Lafayette, LA");
    expect(own.sender).toMatchObject({ ...HOME, hideHome: false });
    for (const state of ["MS", null]) {
      const away = await prefill(state);
      expect(`${away.subject}\n${away.body}`).not.toMatch(PLACE);
      expect(away.body).toContain("I'm writing as a kratom advocate about kratom policy.");
      expect(away.body.endsWith("Sincerely,\nJordan Sample")).toBe(true);
      expect(away.sender).toEqual({ name: "Jordan Sample", city: null, state: null, hideHome: true, position: null });
    }
  });
  it.each([
    ["turned safe mode off", { banned_state_safe_mode: false }],
    ["lives where kratom is legal", { city: "Tulsa", state: "OK" }],
  ])("changes nothing for a member who %s", async (_name, profile) => {
    Object.assign(site.profile, profile);
    const written = `I use kratom every morning before work. ${ASK}\n\nSincerely,\nJordan Sample\n${site.profile.city}, ${site.profile.state}`;
    const r = await press("MS", written);
    expect(r).toMatchObject({ provider: "groq", body: written });
    expect(sent[0]).not.toContain("SAFETY");
    expect(sent[0]).toContain("Years using kratom: 4");
    expect((await prefill("MS")).body).toContain(`from ${site.profile.city}, ${site.profile.state}`);
  });
});

describe("the alert response letter", () => {
  const press = async (locality: string, body: string, subject?: string) => {
    site.alert = { id: "x", kind: "bill_event", locality, title: "A committee takes up kratom rules", body: "A committee is reviewing a proposal." };
    groqSays(body, subject);
    const { draftAlertResponse } = await import("../src/modules/alerts/rebuttal-actions");
    const r = await draftAlertResponse({ alertId: "x" });
    if (!r.ok) throw new Error(r.error);
    return r;
  };

  it("puts their use in the past and takes the ban off it", async () => {
    const r = await press("LA", `I have used kratom for four years before the ban. ${ASK}\n\nSincerely,\nJordan\nLafayette, LA`);
    expect(r.provider).toBe("groq");
    expect(r.body).toContain("I used kratom for four years. Kratom is the leaf");
    expect(r.body).toContain("Lafayette, LA");
  });
  it("tells the AI the rules, and names the home only for an alert about their own state", async () => {
    await press("LA", ASK);
    expect(sent[0]).toMatch(/SAFETY: kratom is banned where this advocate lives/);
    expect(sent[0]).toContain("Used kratom, in the past, for: 4 years");
    expect(sent[0]).toContain("City/State: Lafayette, LA");
    for (const locality of ["MS", "ALL", "FED"]) {
      await press(locality, ASK);
      expect(sent[0], locality).not.toMatch(PLACE);
      expect(sent[0], locality).toContain("Do NOT say where they live");
    }
  });
  it.each([
    ["a use it can reword", "LA", "I take plain leaf kratom in the mornings before work."],
    ["the home, for another state", "MS", "I live in Lafayette with my family."],
    ["the home, for a national alert", "FED", "I used kratom for four years in Louisiana."],
    ["something they never told us", "LA", "I served in the Army for four years."],
  ])("keeps the AI's letter, still personal, when it writes %s", async (_why, locality, line) => {
    const r = await press(locality, `${line} ${ASK}`);
    expect(r.provider).toBe("groq");
    expect(r.body).toMatch(/^I (?:used|took) .*work|^I used kratom for four years\. /);
    expect(r.body).toContain(ASK);
    expect(r.body).not.toMatch(USE_NOW);
    expect(`${r.subject}\n${r.body}`).not.toMatch(/Lafayette|Louisiana|Army/);
  });
  it("the plain letter carries their own words when the AI's can't be saved", async () => {
    const r = await press("MS", "I sell kratom.");
    expect(r.provider).toBe("own_words");
    expect(r.body).toContain('kratom rules".\n\nI used kratom every morning before work for four years. I want it kept legal');
  });
  it("checks the subject line too", async () => {
    expect((await press("MS", ASK, "A Louisiana advocate on kratom")).subject).toBe("Comment on: A committee takes up kratom rules");
    expect((await press("LA", ASK, "I use kratom: please listen")).subject).toBe("I used kratom: please listen");
  });
  it.each(["LA", "MS", "ALL"])("the plain letter with nothing on the profile, alert for %s", async (locality) => {
    site.profile = { full_name: "Jordan Sample", ...HOME };
    const r = await press(locality, ASK);
    expect(r.provider).toBe("template");
    expect(sent).toEqual([]);
    expect(PLACE.test(r.body)).toBe(locality === "LA");
    expect(r.body.endsWith(locality === "LA" ? "Jordan Sample\nLafayette, LA" : "Jordan Sample")).toBe(true);
  });
  it.each([
    ["turned safe mode off", { banned_state_safe_mode: false }],
    ["lives where kratom is legal", { city: "Tulsa", state: "OK" }],
  ])("changes nothing for a member who %s", async (_name, profile) => {
    Object.assign(site.profile, profile);
    const written = `I use kratom every morning before work. ${ASK}\n\nSincerely,\nJordan\n${site.profile.city}, ${site.profile.state}`;
    expect(await press("MS", written)).toMatchObject({ provider: "groq", body: written });
    expect(sent[0]).not.toContain("SAFETY");
    expect(sent[0]).toContain("Has used kratom for: 4 years");
  });
});

// What the site's model really wrote on 2026-12-22 for made-up Louisiana
// members, told not to. Each of these used to be thrown away whole.
describe("the three real drafts we threw away", () => {
  const USER = "I take plain leaf kratom in the mornings before work. I tried a lot of other things first and this is what I stuck with. I buy it from a shop that tests every batch and I want it kept that way.";
  const SHOP = "I run a small tea and herb shop on Main Street. A lot of my regulars buy kratom leaf from me, and they are polite, working people. I check ID for everyone at the counter. When the city talked about a ban, three of them asked me where they were supposed to go.";
  const mend = (story: string, body: string) => mendDraft({ subject: "Kratom policy", body }, {
    safety: AWAY, words: ownWords({ kratom_story: story }, AWAY), spareSubject: "x", invents: () => false,
  })?.body ?? "";
  it.each([
    [USER, "Dear Pat Example,\n\nI used plain leaf kratom for four years, taking it in the mornings before work in Lafayette. I tried many other options first and settled on leaf because I buy it from a shop that tests every batch. I understand that kratom leaf and lab-made 7-OH are distinct products, even when sold as kratom.\n\nPlease let me know where you stand on this issue.\n\nSincerely,\nJordan Sample",
      ["Dear Pat Example,\n\nI used plain leaf kratom for four years, taking it in the mornings before work. I tried many", "because I bought it from a shop"]],
    [SHOP, "Dear Pat Example,\n\nI run a small tea and herb shop on Main Street in Lafayette. A lot of my regulars buy kratom leaf from me, and they are polite, working people. I check ID for everyone at the counter.\n\nI respectfully ask for a clear, evidence-based law that specifies which products it covers and the evidence behind it.\n\nSincerely,\nJordan Sample",
      ["I run a small tea and herb shop on Main Street. I check ID for everyone at the counter."]],
    [USER, "I used kratom for four years. I take plain leaf kratom in the mornings before work here in Lafayette. I tried a lot of other things first and this is what I stuck with. I bought it from a shop that tested every batch and I want it kept that way.\n\nDoes the permit apply to all kratom products, including leaf, extracts, and 7-OH, or only to certain forms?\n\nSincerely,\nJordan Sample",
      ["I used kratom for four years. I took plain leaf kratom in the mornings before work. I tried a lot"]],
  ])("now goes out, personal and safe (%#)", (story, draft, says) => {
    const body = mend(story, draft);
    for (const s of says) expect(body).toContain(s);
    expect(unsafe(body, AWAY)).toBe(false);
    expect(body.endsWith("Sincerely,\nJordan Sample")).toBe(true);
  });
});
