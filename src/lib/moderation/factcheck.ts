import "server-only";

import { complete } from "@/lib/ai/router";
import { groqJson, webSearch } from "@/lib/ai/public-lane";
import type { PromptInput } from "@/lib/ai/types";

/**
 * Grounded, free-tier web fact-check for a pending queue item — the in-site
 * (server-reachable) equivalent of scripts/clear-review-queues.mjs. NEVER Claude
 * (router disables it; platform policy).
 *
 * Search, in order (2026-12-12):
 *   1. Groq gpt-oss-120b with its built-in `browser_search` tool (free, 2-20 s).
 *      Groq meters 8,000 tokens a MINUTE per model and one searched check costs
 *      4-8k, so a minute-limit 429 returns `retryAfterMs` and the resolver
 *      waits. A DAY-limit 429 (the cron jobs spend 120b's 200k by mid-morning)
 *      moves on. Never the members' model, gpt-oss-20b: see public-lane.ts.
 *   2. Tavily's free search, judged by Groq alone (groqJson: 120b, then its
 *      spare model), since an intel tip can hold a member's words.
 *   3. Gemini with Google Search (the only grounding until 2026-12; its key has
 *      answered 402 "prepayment credits depleted" since then, which turned every
 *      check into "unsure" and made Auto-resolve all do nothing).
 * Called directly, not through the router: the router passed Gemini's
 * google_search tool to Groq as well, which Groq refuses with a 400.
 *
 * Rules (2026-10-21, same policy as scripts/lib/moderation-gate.mjs): the item's
 * own source is the primary evidence; "couldn't confirm it" is never a reason to
 * reject; intel is news, so an enacted ban is publishable. And a verdict only
 * counts when it was actually GROUNDED: an answer without a search is a guess.
 */

export type FactVerdict = {
  disposition: "approve" | "reject" | "unsure";
  confidence: number; // 0..1
  reason: string;
  /** Where it actually happened (state code or FED), when the model says so. */
  location?: string | null;
  /** Set when every search model is at its per-minute limit: try again after this. */
  retryAfterMs?: number;
};

export type FactContext = { summary?: string | null; sourceUrl?: string | null };

const COMMON =
  "You fact-check ONE queued item for iKratom, a strictly NONPARTISAN kratom-advocacy platform, using web search. " +
  "Items are built automatically from news, so they can be stale or mis-tagged, but most are real. " +
  "Start from the SOURCE URL when one is given: it is the story the item was built from. Search results that are unrelated prove NOTHING about the event. " +
  "NEVER reject because you could not confirm the event or found little: answer unsure, and a person will look. ";

const JSON_SPEC =
  'Reply with ONLY a JSON object: {"disposition":"approve|reject|unsure","confidence":0..1,"location":"<2-letter state code, or FED for a federal or national story, where it actually happened>","reason":"<=180 chars citing what you found"}.';

export const CAMPAIGN_SYSTEM =
  COMMON +
  "This item is a CAMPAIGN: it asks constituents to email their STATE legislators (or members of Congress when tagged FED). " +
  "A bill that only passed ONE chamber is still LIVE, unless the legislature's session has ended. " +
  "reject = POSITIVE evidence that the matter is final with nothing left to influence (the bill died, the session ended, or a ban was signed AND there is no further vote, session, rulemaking, comment period or repeal effort), OR the action is in a DIFFERENT state than the tagged location, OR it is a city or county matter (state legislators can't act on it), OR it is framed around attacking or praising a named politician or party, OR it is a company's or clinic's promotion rather than a policy action; " +
  "approve = a real, current kratom policy action in the tagged location that constituents can still influence (pending bill, upcoming session or vote, proposed or emergency rule, an official pushing for legislation); " +
  "unsure = anything else. " + JSON_SPEC;

export const INTEL_SYSTEM =
  COMMON +
  "This item is INTEL: a public NEWS post. A signed ban, an enacted law, an arrest, a death investigation or a failed bill is still news advocates need, so 'already enacted / nothing to act on' is NEVER a reason to reject intel. " +
  "A real story tagged to the wrong place is still approve: put the right place in location. " +
  "reject = POSITIVE evidence that the story is not about kratom or 7-OH at all, OR it is partisan framing or a promotion with no news value; " +
  "approve = a real kratom-related development; " +
  "unsure = anything else. " + JSON_SPEC;

const GROQ_SEARCH_MODEL = "openai/gpt-oss-120b";
const GROQ_TIMEOUT_MS = 20_000;

function parseVerdict(text: string): Partial<FactVerdict> | null {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    return JSON.parse(m[0]) as Partial<FactVerdict>;
  } catch {
    return null;
  }
}

/** Shape a model's JSON into a verdict; anything malformed reads as unsure. */
export function toVerdict(text: string): FactVerdict {
  const d = parseVerdict(text);
  const disposition = d?.disposition === "approve" || d?.disposition === "reject" ? d.disposition : "unsure";
  const confidence =
    typeof d?.confidence === "number" && Number.isFinite(d.confidence) ? Math.max(0, Math.min(1, d.confidence)) : 0;
  const loc = typeof d?.location === "string" ? d.location.trim().toUpperCase() : "";
  return {
    disposition,
    confidence,
    location: /^([A-Z]{2}|FED)$/.test(loc) ? loc : null,
    reason: String(d?.reason ?? "").replace(/【[^】]*】/g, "").slice(0, 300) || "no reason given",
  };
}

/** Seconds Groq asks us to wait, from "Please try again in 5.79s" or the header. */
function retryMs(res: Response, body: string): number {
  const h = Number(res.headers.get("retry-after"));
  if (Number.isFinite(h) && h > 0) return Math.ceil(h * 1000);
  const m = body.match(/try again in ([\d.]+)s/i);
  return m ? Math.ceil(Number(m[1]) * 1000) + 500 : 15_000;
}

type GroqTry = { text: string } | { limitedMs: number } | { failed: string };

async function groqSearch(prompt: PromptInput, model: string): Promise<GroqTry> {
  const key = process.env.GROQ_API_KEY;
  if (!key) return { failed: "GROQ_API_KEY not set" };
  const messages = typeof prompt === "string" ? [{ role: "user", content: prompt }] : prompt;
  try {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model, messages, temperature: 0, max_completion_tokens: 2000,
        tools: [{ type: "browser_search" }], tool_choice: "required",
      }),
      signal: AbortSignal.timeout(GROQ_TIMEOUT_MS),
    });
    const body = await res.text();
    // Only a per-minute limit is worth waiting for; a per-day one lasts hours.
    if (res.status === 429) return /per day|\(TPD\)|\(RPD\)/i.test(body) ? { failed: "Groq daily limit" } : { limitedMs: retryMs(res, body) };
    if (!res.ok) return { failed: `Groq ${res.status}: ${body.slice(0, 200)}` };
    const text = (JSON.parse(body) as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content ?? "";
    return text ? { text } : { failed: "Groq returned no text" };
  } catch (e) {
    return { failed: (e as Error).message };
  }
}

/** Search with Tavily, then let Groq judge the item against what it found. */
async function tavilyCheck(kind: "campaign" | "intel", title: string, state: string | null, ctx: FactContext): Promise<FactVerdict | null> {
  const where = state && state !== "FED" ? state : "federal";
  const results = await webSearch(`${title} kratom ${where}`);
  if (!results.length) return null;
  const evidence = results.map((x, i) => `[${i + 1}] ${x.title} (${x.url})\n${x.content}`).join("\n\n");
  const out = await groqJson({
    systemPrompt: kind === "intel" ? INTEL_SYSTEM : CAMPAIGN_SYSTEM,
    userPrompt:
      `TYPE: ${kind}\nHEADLINE: ${title}\nTAGGED LOCATION: ${state || "FED/national"}\n` +
      (ctx.sourceUrl ? `SOURCE URL: ${ctx.sourceUrl}\n` : "") +
      (ctx.summary ? `ITEM SUMMARY (AI-written, may be imperfect): ${ctx.summary.slice(0, 600)}\n` : "") +
      `TODAY: ${new Date().toISOString().slice(0, 10)}\n\nWEB SEARCH RESULTS (your only evidence beyond the item itself):\n${evidence}\n\nReply with the JSON verdict only.`,
    maxTokens: 600,
    deadlineMs: 15_000,
  });
  if (!out || typeof out.parsed !== "object") return null;
  return toVerdict(JSON.stringify(out.parsed));
}

async function geminiSearch(prompt: PromptInput): Promise<string | null> {
  try {
    const { text, provider } = await complete(
      "general",
      prompt,
      { forceProvider: "gemini" },
      { temperature: 0, maxTokens: 500, extra: { tools: [{ google_search: {} }] } },
    );
    return provider === "gemini" ? text : null;
  } catch {
    return null;
  }
}

export async function factCheckItem(
  kind: "campaign" | "intel",
  title: string,
  state: string | null,
  ctx: FactContext = {},
): Promise<FactVerdict> {
  const prompt: PromptInput = [
    { role: "system", content: kind === "intel" ? INTEL_SYSTEM : CAMPAIGN_SYSTEM },
    {
      role: "user",
      content:
        `TYPE: ${kind}\nHEADLINE: ${title}\nTAGGED LOCATION: ${state || "FED/national"}\n` +
        (ctx.sourceUrl ? `SOURCE URL: ${ctx.sourceUrl}\n` : "") +
        (ctx.summary ? `ITEM SUMMARY (AI-written, may be imperfect): ${ctx.summary.slice(0, 600)}\n` : "") +
        `TODAY: ${new Date().toISOString().slice(0, 10)}\nSearch the web, then reply with the JSON verdict only.`,
    },
  ];
  const r = await groqSearch(prompt, GROQ_SEARCH_MODEL);
  if ("text" in r) return toVerdict(r.text);
  const waitMs = "limitedMs" in r ? r.limitedMs : 0;
  const t = await tavilyCheck(kind, title, state, ctx);
  if (t) return t;
  const g = await geminiSearch(prompt);
  if (g) return toVerdict(g);
  if (waitMs) return { disposition: "unsure", confidence: 0, reason: "free AI search is at its per-minute limit", retryAfterMs: waitMs };
  return { disposition: "unsure", confidence: 0, reason: "fact-check unavailable (AI search down) — review manually" };
}
