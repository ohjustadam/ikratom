import "server-only";

/**
 * Free AI for work the site does on an admin's behalf, off the members' Groq
 * model (tier "member", openai/gpt-oss-20b). That model's 200,000 tokens a day
 * are what Personalize and the screens run on; on 2026-12-12 the admin queue
 * checks spent it, and the site's "general" route (Ollama, then that one
 * model) failed every call for the rest of the day.
 *
 *   groqJson   — Groq only (owner, 2026-11-26: a member's details go to Groq
 *                and no other AI). For anything that may carry a member's words,
 *                such as a member-submitted intel tip. Large tier: gpt-oss-120b,
 *                and Groq's spare model when 120b's day is spent.
 *   publicJson — the whole free pool. ONLY for a public web page with no
 *                member's text in it (a council roster). tests/member-data-ai.test.ts
 *                lists the files allowed to call it.
 */

type Out = { parsed: unknown; provider: string } | null;

async function call(only: string[], input: { systemPrompt: string; userPrompt: string; maxTokens?: number; deadlineMs?: number }): Promise<Out> {
  const { aiRouter } = await import("../../../scripts/lib/ai-router.mjs");
  const deadline = new Promise<null>((r) => setTimeout(() => r(null), input.deadlineMs ?? 20_000));
  const base = { systemPrompt: input.systemPrompt, userPrompt: input.userPrompt, maxTokens: input.maxTokens ?? 1500, maxWaitMs: 0, verbose: false, tier: "large", reasoningEffort: "low" as const };
  try {
    const run = only.length === 1
      ? aiRouter({ ...base, only: ["groq"] })
      : aiRouter({ ...base, only: PUBLIC_POOL });
    const r = (await Promise.race([run as Promise<{ parsed: unknown; provider: string }>, deadline]));
    return r && r.parsed != null ? { parsed: r.parsed, provider: r.provider } : null;
  } catch {
    return null;
  }
}

const PUBLIC_POOL = ["groq", "mistral", "cloudflare", "openrouter", "github"];

/** JSON from Groq (never another AI), or null. */
export function groqJson(input: { systemPrompt: string; userPrompt: string; maxTokens?: number; deadlineMs?: number }): Promise<Out> {
  return call(["groq"], input);
}

/** JSON from the first free provider that answers. Public pages only: see the header. */
export function publicJson(input: { systemPrompt: string; userPrompt: string; maxTokens?: number; deadlineMs?: number }): Promise<Out> {
  return call(PUBLIC_POOL, input);
}

/** A few web results for a query from Tavily's free tier (1,000 searches a month), or []. */
export async function webSearch(query: string, max = 5): Promise<{ url: string; title: string; content: string }[]> {
  const key = process.env.TAVILY_API_KEY;
  if (!key) return [];
  try {
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ query: query.slice(0, 380), max_results: max, search_depth: "basic" }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return [];
    const j = (await res.json()) as { results?: { url?: string; title?: string; content?: string }[] };
    return (j.results ?? []).filter((x) => x.url).map((x) => ({
      url: String(x.url), title: String(x.title ?? ""), content: String(x.content ?? "").replace(/\s+/g, " ").slice(0, 700),
    }));
  } catch {
    return [];
  }
}
