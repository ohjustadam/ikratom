/**
 * The help assistant (src/modules/help). It must never send anyone to a page
 * that doesn't exist, set a reminder for the wrong day, or tell a member to set
 * up what they already have.
 */
import { describe, it, expect } from "vitest";
import manifest from "../src/lib/route-manifest.generated.json";
import { matchTopics } from "../src/modules/help/match";
import { nextSteps, SETUP_STEPS, type SetupFacts } from "../src/modules/help/next-steps";
import { HELP_SYSTEM, helpPrompt, readHelpReply } from "../src/modules/help/prompt";
import { HELP_TOPICS, topicById, topicsForPage } from "../src/modules/help/topics";
import { parseReminder, toLocalInput } from "../src/modules/help/when";
import { guideBySlug } from "../src/modules/tutorials/guides";
import { estimateTokens } from "../scripts/lib/ai-router-support.mjs";
import { reminderLink } from "../scripts/lib/reminder-link.mjs";

const routes = (manifest.routes as { route: string }[]).map((r) => r.route);
const routeExists = (href: string) => routes.includes(href.split(/[?#]/)[0].replace(/\/$/, "") || "/");

describe("help notes", () => {
  it("have their own id, a real page and a real guide", () => {
    expect(new Set(HELP_TOPICS.map((t) => t.id)).size).toBe(HELP_TOPICS.length);
    for (const t of HELP_TOPICS) {
      expect(routeExists(t.href), `${t.id} → ${t.href}`).toBe(true);
      if (t.guide) expect(guideBySlug(t.guide), `${t.id} guide`).toBeDefined();
      expect(t.answer.split(/\s+/).length, `${t.id} is too long`).toBeLessThanOrEqual(50);
    }
    for (const s of SETUP_STEPS) expect(routeExists(s.href), s.href).toBe(true);
    expect(routeExists("/no-such-page")).toBe(false);
  });

  it("offers real notes on every page", () => {
    for (const p of ["/", "/dashboard", "/campaigns", "/campaigns/ok-hb-1", "/account", "/account/security", "/bills/x", "/forum", "/login", "/nowhere"]) {
      const t = topicsForPage(p);
      expect(t.length, p).toBeGreaterThan(1);
      expect(t.every(Boolean), p).toBe(true);
    }
  });
});

describe("matching without AI", () => {
  it.each([
    ["how do i connect my gmail", "connect-email"],
    ["my letters keep opening my mail app", "connect-email"],
    ["google says this app is unsafe", "google-warning"],
    ["google hasn't verified this app, what do i do", "google-warning"],
    ["why did my letters pause", "send-limit"],
    ["where are my tone presets", "tone-presets"],
    ["how do i use my saved wording", "tone-presets"],
    ["yahoo says my password is wrong", "app-password"],
    ["how do I write to my senator?", "send-letters"],
    ["did my letter get sent", "letter-sent"],
    ["can I change the colors", "colors"],
    ["make it lighter", "colors"],
    ["what else can i do after i sent my letter", "after-letter"],
    ["a senator wrote back to me, where is the reply", "after-letter"],
    ["can i get a text when there is a vote", "phone-alerts"],
    ["Make the colors lighter", "colors"],
    ["it's too dark, how do I make it light", "colors"],
    ["stop sending me so many emails", "alerts"],
    ["turn off notifications at night", "quiet-hours"],
    ["how do i get alerts on my iphone", "phone-alerts"],
    ["how do reminders work", "reminders"],
    ["is kratom legal in texas", "state-law"],
    ["what's the dosage", "medical"],
    ["is it safe with blood pressure medicine", "medical"],
    ["I forgot my password", "forgot-password"],
    ["how do I delete my account", "my-data"],
    ["who are my representatives", "my-officials"],
    ["my council member is wrong", "wrong-officials"],
    ["can people see my real name", "privacy"],
    ["how do I change my username", "name"],
    ["add a profile picture", "picture"],
    ["where can I buy kratom", "no-sales"],
    ["how do I start a group in my town", "groups"],
    ["send a private message", "messages"],
    ["I want to talk to a person", "person"],
    ["I moved, how do I update my address", "address"],
    ["how do I put this on my home screen", "install"],
    ["show me the tour again", "tour"],
    ["what should I do first", "do-now"],
    ["print a card for my shop counter", "shops"],
  ])("%s → %s", (question, id) => {
    expect(matchTopics(question).map((m) => m.topic.id).slice(0, 2)).toContain(id);
  });

  it("finds nothing in nonsense", () => {
    expect(matchTopics("asdf qwerty")).toEqual([]);
    expect(matchTopics("")).toEqual([]);
  });
});

describe("reminders from plain words", () => {
  // Saturday, 6:30 in the evening.
  const now = new Date(2026, 11, 19, 18, 30);
  const read = (text: string) => { const r = parseReminder(text, now); return r && [toLocalInput(r.at), r.title]; };
  it.each([
    ["remind me monday morning to write my senator", "2026-12-21T09:00", "Write your senator"],
    ["Remind me Monday at 9 to call my senator", "2026-12-21T09:00", "Call your senator"],
    ["remind me tomorrow at 2:30pm to check HB 1784", "2026-12-20T14:30", "Check HB 1784"],
    ["can you set a reminder for friday to post in the forum?", "2026-12-25T09:00", "Post in the forum"],
    ["remind me in two weeks to send another letter", "2027-01-02T09:00", "Send another letter"],
    ["remind me in 3 hours to call", "2026-12-19T21:30", "Call"],
    ["remind me tonight to write my story", "2026-12-19T19:00", "Write your story"],
    ["remind me on January 5th at noon about the hearing", "2027-01-05T12:00", "The hearing"],
    ["remind me 12/28 to call the council", "2026-12-28T09:00", "Call the council"],
    ["remind me saturday at 10am to go to the meeting", "2026-12-26T10:00", "Go to the meeting"],
    ["remind me at 5 to call", "2026-12-20T17:00", "Call"],
    ["remind me next month to check my bills", "2027-01-19T09:00", "Check your bills"],
    ["remind me today at 8pm to send a letter", "2026-12-19T20:00", "Send a letter"],
  ])("%s", (text, at, title) => expect(read(text)).toEqual([at, title]));

  it("picks tomorrow morning when no time is given, and says it guessed", () => {
    const r = parseReminder("remind me to send a letter", now)!;
    expect([toLocalInput(r.at), r.title, r.guessed]).toEqual(["2026-12-20T09:00", "Send a letter", true]);
  });

  it("never sets one in the past", () => {
    for (const t of ["remind me today at 8am to call", "remind me at noon", "remind me this morning", "remind me december 1 to call"]) {
      expect(parseReminder(t, now)!.at.getTime(), t).toBeGreaterThan(now.getTime());
    }
  });

  it("leaves questions about reminders alone", () => {
    for (const t of ["how do reminders work", "where are my reminders", "how do I set a reminder", "call my senator monday"]) expect(parseReminder(t, now), t).toBeNull();
  });
});

describe("set up next", () => {
  const none = { hasAddress: false, emailConnected: false, hasSentLetter: false, hasStory: false, hasPhoneAlerts: false, nameChosen: false, inGroup: false, hasSavedSearch: false, hasReminder: false } satisfies SetupFacts;
  const all = Object.fromEntries(Object.keys(none).map((k) => [k, true])) as SetupFacts;
  it("shows only what's missing, and forgets what was waved away", () => {
    expect(nextSteps(none).todo.map((s) => s.id).slice(0, 2)).toEqual(["address", "email"]);
    expect(nextSteps({ ...none, hasAddress: true, emailConnected: true }).todo[0].id).toBe("letter");
    expect(nextSteps(none, ["address"]).todo[0].id).toBe("email");
    expect(nextSteps(all)).toMatchObject({ todo: [], done: SETUP_STEPS.length });
  });
  it("has a step for every fact", () => {
    for (const k of Object.keys(none) as (keyof SetupFacts)[]) expect(nextSteps({ ...all, [k]: false }).todo, k).toHaveLength(1);
  });
});

describe("what the AI is sent, and what we keep of its reply", () => {
  it("fits the model's small per-minute allowance", () => {
    const longest = [...HELP_TOPICS].sort((a, b) => b.answer.length - a.answer.length).slice(0, 7);
    const prompt = helpPrompt({ question: "x".repeat(2000), path: "/campaigns", topics: longest, before: { question: "y".repeat(900), answer: "z".repeat(900) } });
    expect(estimateTokens(HELP_SYSTEM, prompt) + 450).toBeLessThan(2000);
    expect(prompt).toContain("[person]");
  });
  it("keeps only known buttons and plain text", () => {
    expect(readHelpReply({ answer: "Open **Settings** at https://evil.example now [alerts].", notes: ["alerts", "made-up", 4, "alerts", "colors"] }))
      .toEqual({ answer: "Open Settings at now.", ids: ["alerts", "colors"] });
    expect(readHelpReply({ answer: "" })).toBeNull();
    expect(readHelpReply(null)).toBeNull();
    expect(readHelpReply({ answer: "word ".repeat(400), notes: "x" })!.answer.length).toBeLessThanOrEqual(601);
  });
  it("is told to stay neutral and off medical and legal advice", () => {
    expect(HELP_SYSTEM).toMatch(/nonpartisan/);
    expect(HELP_SYSTEM).toMatch(/medical or legal advice/);
    expect(topicById("no-sales")!.answer).toMatch(/doesn't sell/);
  });
});

describe("where a reminder takes you", () => {
  const id = "54a5f63f-86a4-4e2c-94eb-14431df49327";
  it("opens a letter by its slug, never by its id", () => {
    expect(reminderLink({ target_kind: "campaign", target_id: id }, new Map([[id, "ok-keep-it-legal"]]))).toBe("/campaigns/ok-keep-it-legal");
    expect(reminderLink({ target_kind: "campaign", target_id: id })).toBe("/campaigns");
  });
  it("opens the right page for everything else", () => {
    expect(reminderLink({ target_kind: "bill", target_id: id })).toBe(`/bills/${id}`);
    expect(reminderLink({ target_kind: "legislator", target_id: id })).toBe(`/legislators/${id}/briefing`);
    expect(reminderLink({ target_kind: "custom", target_id: null })).toBe("/reminders");
  });
});
