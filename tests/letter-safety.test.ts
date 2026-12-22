/**
 * Banned-state safe mode (migration 0275) in the two letters the AI writes from
 * scratch: to a single official, and in response to an alert. Every member here
 * is made up, and Groq's reply is canned.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { admitsUse, letterSafety, namesHome, safeDraft, safetyPrompt } from "../src/modules/compose/letter-safety";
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
  });
  it("hides the home from everyone but their own state's officials", () => {
    expect(letterSafety(ON, HOME, "LA")?.hideHome).toBe(false);
    for (const elsewhere of ["MS", "ALL", "FED", null, undefined]) expect(letterSafety(ON, HOME, elsewhere)?.hideHome).toBe(true);
  });
  it("changes nothing in a draft when safe mode is off", () => {
    const draft = { subject: "s", body: "I use kratom in Lafayette, LA." };
    expect(safeDraft(draft, null)).toBe(draft);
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
  it.each([
    ["a use it can't reword", "LA", "I take plain leaf kratom in the mornings before work."],
    ["the home, to another state", "MS", "I used kratom for four years in Lafayette."],
    ["the home, to an official we can't place", null, "I used kratom for four years in Louisiana."],
    ["something they never told us", "LA", "I have used kratom for four years."],
    ["something they never told us, in the past", "LA", "I was a kratom consumer."],
  ])("gives the plain letter when the AI writes %s", async (why, state, line) => {
    if (why.startsWith("something")) site.profile = { full_name: "Jordan Sample", ...HOME, advocate_type: "veteran" };
    const r = await press(state, `${line} ${ASK}`);
    expect(r.provider).toBe("template");
    expect(r.body).not.toMatch(USE_NOW);
    expect(PLACE.test(r.body)).toBe(state === "LA");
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
    ["a use it can't reword", "LA", "I take plain leaf kratom in the mornings before work."],
    ["the home, for another state", "MS", "I used kratom for four years in Lafayette."],
    ["the home, for a national alert", "FED", "I used kratom for four years in Louisiana."],
    ["something they never told us", "LA", "I served in the Army for four years."],
  ])("gives the plain letter when the AI writes %s", async (_why, locality, line) => {
    const r = await press(locality, `${line} ${ASK}`);
    expect(r.provider).toBe("template");
    expect(r.body).not.toMatch(USE_NOW);
    expect(PLACE.test(`${r.subject}\n${r.body}`)).toBe(locality === "LA");
  });
  it("checks the subject line too", async () => {
    expect((await press("MS", ASK, "A Louisiana advocate on kratom")).provider).toBe("template");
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
