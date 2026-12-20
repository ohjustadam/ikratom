# AI providers — every key, where to get it, where to put it

The platform is **free-tier only**. No code path may depend on a paid AI API
(CLAUDE.md, standing rule 2). This file is the complete list of providers the
router can use, what each one needs, and exactly where to set it.

**You never need to paste a key into a chat.** Every key below is set either in
GitHub → repository secrets, or in your local `.env.local`. Nowhere else.

**Live status (`npm run ai:smoke`, 2026-11-25): 4 answering.**
- **Answering:** Groq, Gemini, Cloudflare and NVIDIA. Cloudflare had been answering empty: Gemma 4's thinking used the whole token budget, so it is now called with thinking off.
- **Retired, skipped by both routers:** Cerebras, Mistral and GitHub Models (`scripts/lib/ai-retired.mjs`). Cerebras and Mistral moved to paid; GitHub Models shut down. Name one in `AI_PROVIDER_ORDER` if its free tier comes back.
- **Needs the owner:** SambaNova rejects its key (401), so make a new free key or delete the secret. Ollama answers only while it runs on the owner's PC.
- **Throttled:** OpenRouter's free models stop at 50 requests a day without credits, and we don't buy credits.
- **2026-12-13:** Gemini answers 402 "prepayment credits depleted" again (since 12-12), so grounded checks fall through to Groq's `browser_search` and Tavily. SambaNova still 401.
- **2026-12-19: Groq now allows 100 requests a day per model** (read from its `x-ratelimit` headers; it was 1,000). So a model that members wait on must not be shared with jobs, and a site-wide cap belongs in front of every member feature.
- **Tavily** (`TAVILY_API_KEY`, set on Netlify and in `.env.local`): free web search, 1,000 searches a month, about 1 s. Wired in `webSearch()` (`src/lib/ai/public-lane.ts`) and used by the queue checks.

**Which lane site code uses (2026-12-13, #1279).** The site's route `general` is Ollama, then the members' Groq model, so admin and background work on the site never goes through it. Use `src/lib/ai/public-lane.ts`: `groqJson` (Groq only: gpt-oss-120b, then its spare model) for anything that may hold a member's words, and `publicJson` (the whole free pool) only for a public web page with no member text. `tests/member-data-ai.test.ts` names the files allowed to call `publicJson`.

---

## How the pool works

`scripts/lib/ai-router.mjs` tries providers one after another until one answers.

- **A provider with no key is skipped silently.** Adding a provider is *just*
  adding a key — no code change, no deploy.
- A `429` parks that provider for 60 seconds and the router moves on.
- A `402` (payment required) or `410` (gone) parks it for 6 hours, so a provider
  that has left the free tier costs one round-trip per run instead of hundreds.
- When every provider fails, the error says whether the pool was **empty** (you
  need to add a key) or **exhausted** (wait it out). Those used to look identical.

Scripts that need live web search (`sync-news`, `verify-bill-status-ai`,
`recheck-watchlist-meetings`, `discover-municipal-meetings`) go through
`scripts/lib/grounded-ai.mjs` instead, which needs **Gemini specifically** —
it is the only free provider with a Google Search tool. Those jobs refuse to
answer ungrounded rather than invent a date or a source.

---

## The providers

Ranked by what is worth your five minutes first.

| # | Provider | Secret name | Free tier | Get a key at |
|---|---|---|---|---|
| 1 | **Gemini** | `GEMINI_API_KEY` | Flash / Flash-Lite free, plus the only free grounded web search. **The key's Google project must have NO billing linked** — since 2026-04 a project with prepaid billing answers 402 "prepayment credits are depleted" instead of using the free tier. Create the key in a NEW project. Status 2026-10-23: the primary key answered 402 for exactly that reason. **2026-10-27: Gemini answered again from .env.local** (personalize test, 8.4 s). Extra no-billing project keys (`GEMINI_API_KEY_2` to `_9`) are still the cheapest way to add free capacity. | https://aistudio.google.com/apikey |
| 2 | **Groq** | `GROQ_API_KEY` | ~30 req/min, daily token caps; fastest in the pool | https://console.groq.com/keys |
| 3 | **Mistral** | `MISTRAL_API_KEY` | Free plan: $10/month of API credit, no card | https://console.mistral.ai/api-keys |
| 4 | **OpenRouter** | `OPENROUTER_API_KEY` | ~20 req/min, 50 req/day on free models (1,000/day after a one-time $10 credit purchase, which is not required) | https://openrouter.ai/keys |
| 5 | **Cloudflare** | `CLOUDFLARE_AI_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` | 10k neurons/day | https://dash.cloudflare.com → AI → Workers AI |
| 6 | **NVIDIA NIM** | `NVIDIA_API_KEY` | ~40 req/min, no card. **Models retire every few months** and answer 410 "end of life" (llama-3.3-70b 2026-08, nemotron-3-super 2026-10). Default since 2026-11-24: `nvidia/nemotron-3.5-super-vl-120b-a12b`, tool calls verified. List the live ones with `GET https://integrate.api.nvidia.com/v1/models`. | https://build.nvidia.com |
| 7 | **Vercel AI Gateway** | `AI_GATEWAY_API_KEY` | $5 credit every 30 days, no card, never bills unless you buy credits. Last in the chain on purpose (a reserve). **The current key is REJECTED (401)** — the router drops it for the run; replace it only if you want the reserve back. Using the gateway does not mean the site is hosted on Vercel; it is on Netlify. | https://vercel.com/dashboard → AI Gateway → API Keys |
| 8 | **SambaNova** | `SAMBANOVA_API_KEY` | Fast Llama; current key is REJECTED (401) — replace it only if signup is still free without a card | https://cloud.sambanova.ai/apis |
| — | Cerebras | `CEREBRAS_API_KEY` | **Left the free tier** (answers 402). Kept wired in the one-shot router in case it returns; removed from the tool-calling chain (`scripts/lib/tool-chat.mjs`) on 2026-11-24. | https://cloud.cerebras.ai |
| — | GitHub Models | `GH_MODELS_TOKEN` | **Being retired** (answers plain "OK", not JSON). Kept wired in case it returns. | https://github.com/settings/tokens |
| — | Cohere | — | **Not used:** trial keys are free but their terms forbid production use. | — |
| — | Ollama | `OLLAMA_URL` | Local only — unreachable from CI by design | your own machine |

> **`GH_MODELS_TOKEN`, not `GITHUB_MODELS_TOKEN`.** GitHub Actions refuses to
> create any secret whose name starts with `GITHUB_`. The router accepts either
> name, but the *secret* must be `GH_MODELS_TOKEN`.

### Extra Gemini keys multiply your quota

Gemini's free limits are **per Google Cloud project**, not per account. A second
project under the same account is free and has its own fresh allowance.

```
GEMINI_API_KEY      primary
GEMINI_API_KEY_2    second free project
GEMINI_API_KEY_3    third   ( … up to GEMINI_API_KEY_9 )
GEMINI_API_KEYS     or one comma-separated list instead
```

The router and the grounded path both rotate across all of them and park only
the *exhausted key*, not the whole provider. This is the cheapest way to unblock
grounded work: each extra key is a new project, no billing, no card.

---

## The sturdier engine (2026-10-27)

Five changes, all in `scripts/lib/ai-router.mjs` + `scripts/lib/ai-router-support.mjs`. Callers that pass nothing new behave exactly as before.

| What | How to use it | Why |
|---|---|---|
| **Shared provider health** | Automatic. Table `ai_provider_health` (mig 0297), scoped `gha` / `site` / `local`. | A throttled or dead provider used to be rediscovered by every process (`github 0/49`). Now the first failure is shared, and others skip it until the cooldown ends. Scopes never mix, because each environment holds its own keys. |
| **Hedged calls** | `aiRouter({ ..., hedgeMs: 3000 })` | When a member is waiting: if the first provider hasn't answered in time, the next one races it and the faster wins. Personalize uses it. |
| **Response cache** | `aiRouter({ ..., cacheTtlHours: 24 })` | For prompts that repeat. Kept in memory per process and in table `ai_response_cache`; expired rows are purged on write. |
| **Model tiers** | `aiRouter({ ..., tier: "small" })`, or `AI_TIER_DEFAULT=small` on one workflow | Small models for sorting and classifying: Groq `openai/gpt-oss-20b`, or `<PROVIDER>_MODEL_SMALL`. Trial it one job at a time; the default stays `large`. **But `openai/gpt-oss-20b` is also the members' model**, so set `GROQ_MODEL_MEMBER` to another model before any job uses `small`. |
| **Member lane** | `aiRouter({ ..., tier: "member", hedgeMs: 3000 })` for any call a member waits on | Groq meters tokens per day per model, and the jobs spend `gpt-oss-120b`'s 200k by mid-day. Members get Groq `openai/gpt-oss-20b` (`GROQ_MODEL_MEMBER` overrides) with its own cooldown, `groq:member`. A hedged call also retries the two soonest-to-recover throttled providers once before it gives up. `reasoningEffort: "low"` cuts gpt-oss's thinking tokens. Used by Personalize (2026-10-31). The website's own Groq provider (`src/lib/ai/providers/groq.ts`) defaults to the same model and falls back to it on a 429. |
| **Help lane** | `tier: "help"` (the Help tab only) | Groq `openai/gpt-oss-safeguard-20b` (`GROQ_MODEL_HELP` overrides), with its own cooldown, `groq:help`. Nothing else uses that model. It takes 2,000 tokens a minute, so prompt and answer together stay under that (`tests/help-assistant.test.ts`). |
| **Groq overflow** | Automatic for `large`-tier calls with no `modelOverride` | When the jobs' Groq model answers a "per day" 429, the call retries once on `qwen/qwen3.8-27b` (`GROQ_MODEL_OVERFLOW`, empty turns it off), capped at 1,000 output tokens (that model's per-minute output limit). A per-minute 429 still parks Groq as before. Never the members' model. |
| **Size-aware routing** | Automatic, plus `chunkText(text, maxTokens)` for long documents | A prompt bigger than a provider's per-request budget skips it (Groq's 8k TPM cap answers 413). If nothing fits, the router throws `PROMPT_TOO_LARGE`. Budgets can be overridden with `AI_BUDGET_<PROVIDER>`. |

Under vitest the shared tables are never touched (a unit test must not write to production). `AI_ROUTER_PERSIST=0` turns them off anywhere.

## Extra slots: add any free host without code

Any free **OpenAI-compatible** host joins the pool with env alone, for n = 1..5:

```
AI_EXTRA_1_NAME=shortslug          # shows in logs and AI_PROVIDER_ORDER
AI_EXTRA_1_URL=https://host/v1     # /chat/completions is appended if missing
AI_EXTRA_1_MODEL=model-id
AI_EXTRA_1_KEY=...                 # blank for keyless hosts
```

Set them in `.env.local` (the slots are already there), in Netlify for the website, and in GitHub for the crons:
- `AI_EXTRA_<n>_NAME`, `_URL` and `_MODEL` go in **Variables**;
- `_KEY` goes in **Secrets**.

Every cron workflow already maps slots 1–3.

**Candidates to try**: unverified, since free tiers churn. Check each with `node scripts/test-ai-providers.mjs` before relying on it:
- Together AI (its free endpoint models);
- Hugging Face Inference Providers (small monthly credit);
- Scaleway Generative APIs;
- Zhipu GLM Flash;
- LLM7 (keyless).

Keep a host only if it answers clean JSON and needs no card.

---

## Where to set them

### 1. Scheduled jobs (GitHub Actions) — this is the one that matters

Add each as a **repository secret**:

> GitHub → your repo → **Settings** → **Secrets and variables** → **Actions**
> → **New repository secret**
>
> Direct link: `https://github.com/ohjustadam/ikratom/settings/secrets/actions`

Name it exactly as the **Secret name** column above. That is all — the workflows
already read every secret in that list at **workflow level**, so every job and
every step inherits it. You do not need to edit any YAML to add a key.

Workflows carrying the pool:

```
.github/workflows/cron-hourly.yml
.github/workflows/cron-daily.yml
.github/workflows/cron-weekly.yml
.github/workflows/cron-nightly-cloud.yml
.github/workflows/cron-grounded-queues.yml
.github/workflows/cron-localreps-cloud.yml
```

`tests/ai-provider-wiring.test.ts` fails CI if a workflow runs an AI script
without exposing the full pool, so this cannot silently rot again.

### 2. Local development

Put the same names in `.env.local` (gitignored, never committed):

```bash
GEMINI_API_KEY=...
GROQ_API_KEY=...
MISTRAL_API_KEY=...
```

Scripts read it via `node --env-file=.env.local scripts/<name>.mjs`.

### 3. Netlify (the website itself)

**The site makes model calls too**, so it needs keys of its own: the AI Editor-in-Chief
(`/admin/ai-editor`), letter personalize and compose, rebuttals and moderation run at
request time through `src/lib/ai/`. Set the same secret names as above under Netlify →
Site configuration → Environment variables, for **all deploy contexts**.

- Today that router reads `GROQ_API_KEY` and `GEMINI_API_KEY` (and `OLLAMA_HOST`, which is
  unreachable from Netlify by design). A key that is missing or dead means that site
  feature fails, not the scheduled jobs.
- Netlify reads an environment change only on the **next build**, unlike GitHub Actions
  secrets, which the next scheduled run picks up.
- Never put a key in the repo. Names only live here; values live in Netlify, GitHub
  secrets and `.env.local`.

---

## Changing the order without a deploy

Optional repository **variable** (not a secret):

> Settings → Secrets and variables → Actions → **Variables** tab → `AI_PROVIDER_ORDER`

```
AI_PROVIDER_ORDER=groq,mistral,openrouter
```

Providers named there are tried first, in that order; everything else keeps its
default position behind them. Unknown or unconfigured names are ignored. Use it
to demote a provider that has gone flaky without touching code.

---

## Checking what is actually live

```bash
node --env-file=.env.local scripts/test-ai-providers.mjs
```

Every cron script that makes many AI calls now prints a per-provider
`ok / fail` summary at the end of its run, so a GitHub Actions log answers
"which providers answered today?" directly. A run where nothing answered says so
in one line rather than leaving you to count failures.
