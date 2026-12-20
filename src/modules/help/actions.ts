"use server";

import { createClient, getCachedAuthProfile } from "@/lib/supabase/server";
import { checkRateLimit } from "@/lib/rate-limit";
import { isPlaceholderHandle } from "@/lib/placeholder-handle";
import { matchTopics } from "./match";
import { topicById, topicsForPage } from "./topics";
import { HELP_MAX_QUESTION, HELP_SYSTEM, helpPrompt, readHelpReply } from "./prompt";
import type { SetupFacts } from "./next-steps";

const DAY = 86_400;
/** Groq allows 100 requests a day on the help model, for the whole site. */
const SITE_PER_DAY = 95;
/** When that model is out, a few more on the members' model, which Personalize needs. */
const SPARE_PER_DAY = 10;
const MEMBER_PER_DAY = 20;

export type HelpAnswer = { answer: string; ids: string[] };

/**
 * Answers a member's question about using the site, from the notes in
 * topics.ts. Members only: the free allowance is small, and visitors get the
 * notes themselves. Nothing is stored, and the question goes to Groq and no
 * other AI (owner, 2026-11-26). null means "use the notes instead", which the
 * panel has already worked out.
 */
export async function askHelp(input: { question: string; path?: string; before?: HelpAnswer & { question: string } | null }): Promise<HelpAnswer | null> {
  const question = String(input?.question ?? "").trim().slice(0, HELP_MAX_QUESTION);
  if (question.length < 3) return null;
  const { userId } = await getCachedAuthProfile();
  if (!userId) return null;
  if (!(await checkRateLimit(`help-ai:${userId}`, MEMBER_PER_DAY, DAY))) return null;
  if (!(await checkRateLimit("help-ai:site", SITE_PER_DAY, DAY))) return null;

  const path = /^\/[\w\-/]{0,80}$/.test(input.path ?? "") ? input.path! : "/";
  const before = input.before && typeof input.before.question === "string" && typeof input.before.answer === "string" ? input.before : null;
  const found = matchTopics(question, path, 5).map((m) => m.topic);
  // A follow-up ("and on my iPhone?") often names nothing, so keep what it's about.
  const about = before && Array.isArray(before.ids) ? before.ids.slice(0, 3).flatMap((id) => topicById(String(id)) ?? []) : [];
  const topics = [...new Set([...found, ...about, ...topicsForPage(path)])].slice(0, 7);
  const userPrompt = helpPrompt({ question, path, topics, before });

  const { aiRouter } = await import("../../../scripts/lib/ai-router.mjs");
  const ask = async (tier: string) => {
    const r = await Promise.race([
      aiRouter({ systemPrompt: HELP_SYSTEM, userPrompt, maxTokens: 450, maxWaitMs: 0, verbose: false, tier, reasoningEffort: "low", only: ["groq"] }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("HELP_TIMEOUT")), 7_000)),
    ]);
    const reply = readHelpReply(r.parsed);
    if (!reply) throw new Error("HELP_EMPTY");
    return reply;
  };
  try {
    return await ask("help");
  } catch (e) {
    console.error("[help] main model:", String((e as Error)?.message ?? e).slice(0, 160));
  }
  if (!(await checkRateLimit("help-ai:spare", SPARE_PER_DAY, DAY))) return null;
  try {
    return await ask("member");
  } catch (e) {
    console.error("[help] spare model:", String((e as Error)?.message ?? e).slice(0, 160));
    return null;
  }
}

/** What this member has set up so far, for "Set up next". Their own rows only. */
export async function getSetupFacts(): Promise<{ facts: SetupFacts; vapidPublicKey: string | null } | null> {
  const { userId } = await getCachedAuthProfile();
  if (!userId) return null;
  const sb = await createClient();
  const has = (r: { data: unknown[] | null }) => (r.data?.length ?? 0) > 0;
  const [profile, email, letter, push, group, search, reminder] = await Promise.all([
    sb.from("profiles").select("username, street, zip, state, kratom_story").eq("id", userId).single(),
    sb.from("email_integrations").select("user_id").eq("user_id", userId).neq("refresh_token", "").limit(1), // blank = expired
    sb.from("campaign_actions").select("id").eq("user_id", userId).limit(1),
    sb.from("push_subscriptions").select("id").eq("user_id", userId).limit(1),
    sb.from("coalition_members").select("coalition_id").eq("user_id", userId).limit(1),
    sb.from("user_saved_searches").select("id").eq("user_id", userId).limit(1),
    sb.from("user_custom_reminders").select("id").eq("user_id", userId).limit(1),
  ]);
  // A failed read must not tell someone to set up what they already have.
  if ([profile, email, letter, push, group, search, reminder].some((r) => r.error) || !profile.data) return null;
  const p = profile.data as { username: string | null; street: string | null; zip: string | null; state: string | null; kratom_story: string | null };
  return {
    facts: {
      hasAddress: !!(p.state && p.zip && p.street),
      emailConnected: has(email),
      hasSentLetter: has(letter),
      hasStory: (p.kratom_story ?? "").trim().length >= 40,
      hasPhoneAlerts: has(push),
      nameChosen: !!p.username && !isPlaceholderHandle(p.username),
      inGroup: has(group),
      hasSavedSearch: has(search),
      hasReminder: has(reminder),
    },
    vapidPublicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || null,
  };
}
