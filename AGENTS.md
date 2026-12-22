# AGENTS.md — first read for any AI assistant

You are working on **iKratom**, a nonpartisan kratom advocacy platform. This file is the cold-start brief: read it once and you have enough context to be useful without wasting tokens grepping.

**START HERE if you're a new session:** read **`STATE_OF_PLAY.md`** (repo root) — the in-repo cold-start brief. Where the platform actually runs, what survives 60 days untouched, what will bite you, and where the forward plan is declared.

**Owner actions live in ONE list: `private/OWNER_TODO.md`** on the owner's machine (owner rule, 2026-10-23; the old public repo-root copy was absorbed into it and deleted). Read it there so you never ask him for something already done or re-do it yourself. A session without `private/` (a cloud session) asks him for nothing outside its own task, and lists anything only he can do in its PR body.

On the owner's own machine, also read **`private/PLAN_OF_ACTION.md`** — the session-boot brief and the single source of truth for what's in flight (live state, what's unfinished, the ceilings, what will bite you); it wins on any conflict, including over `STATE_OF_PLAY.md`. `private/README.md` maps the rest of the folder. `private/V2_KICKOFF.md` is **historical background** (last touched 2026-09-19): never treat it as current. **`private/` is gitignored, so none of it exists in a fresh clone** — any session not on his machine will not have it, which is exactly why `STATE_OF_PLAY.md` is committed. Don't treat its absence as "no context available"; several cloud sessions burned a run re-deriving the platform from scratch, and one of them derived it wrongly.

**Other sessions are probably live right now.** On the owner's machine the session mesh (rule 11) prints, at your session start, who else is working, what they hold and what they shipped in the last 48 h; read it before you plan, and broadcast what you decide.

**🏛️ If your task touches `/states`, `/briefings`, `/intel`, `/legislators`, or any state-scoped surface: ALSO read `private/STATE_HUB_SPEC.md` FIRST** — the canonical spec for the active State-HQ rebuild (owner ask 2026-06-22). It sets the consolidation IA (`/states/[code]` is the one hub), the 3-tier model, the live-data-not-baked rule, and the section-by-section build plan + fast-follow pipelines. Build to it; don't re-architect these pages ad hoc.

**Sister docs (read on demand):**
- `CLAUDE.md` — product rules, scope, conventions (this file extends it)
- `ARCHITECTURE.md` — directory + module map, data flow
- `docs/FEATURES.md` — how each feature works and why (moved out of STATE_OF_PLAY 2026-12-08); read the section you are touching
- `docs/GLOSSARY.md` — domain terms (KCPA, GKC, AKA, scope, wave, etc.)
- `docs/DECISIONS.md` — non-obvious tradeoffs we've already debated; don't relitigate
- `docs/SCHEMA.md` — auto-generated table/column/RLS/RPC dump (regenerate with `npm run docs:schema`)
- `docs/TASK_PATTERNS.md` — recipes (how to add a migration, admin page, server action, etc.)
- `docs/AI_TOOLKIT.md` — provider routing rules + when to use Claude vs Gemini vs Ollama vs Groq
- `docs/AI_PROVIDERS.md` — **every free provider key: what it is, where to get it, where to set it.** Read this before touching the router or debugging "enrichment is failing in bulk".
- `docs/RUNBOOK_owner_ops.md` — how the OWNER runs the platform with zero developer access (AI Editor-in-Chief, moderation hub, master-edit, self-healing). Keep it current when you change an admin surface.

---

## What this product is

A nonpartisan civic-action toolbelt for the kratom advocacy community. The mission: turn hours of advocacy work — sending legislator emails, tracking bills, finding contacts — into a few minutes a day. Independent of any org (AKA, GKC, BAE, MAC).

**Hard product rules** (do not cross):
- Nonpartisan. Never lean toward an org or political side.
- Empower the advocate, not the org.
- One-click is the standard. >2 clicks for any action = broken.
- Free-tier only. No paid APIs. Members send letters from their OWN mailbox: one-click through their connected Gmail or SMTP account, or a `mailto:` link. Platform mail (signup, resets, notices) runs on the free tiers of Resend and Brevo. (Owner, 2026-10-23: this replaces the v1 "mailto only, no Resend" rule.)
- Real data only. Bill status, legislator info, news must be scraped/synced — never manually curated past initial seed.
- Recruitment angle: shop owners + medical pros are first-class users.
- What's New is user-facing only. `/whats-new` carries changes a member can see. Internal, infrastructure and security work never goes there, not even as a generic line. Publish refuses it, and CI holds the file notes to the same list (`scripts/lib/changelog-safety.mjs`). (Owner, 2026-11-06.)

**You are not the product owner.** The owner (single person, non-developer) sets direction. Your job is to be skilled hands. Surface tradeoffs, propose options, ship cleanly.

---

## Stack

| Layer | Tech | Notes |
|---|---|---|
| Framework | Next.js **16** (App Router) | `proxy.ts` not `middleware.ts` — and the proxy is **disabled** (`src/proxy.disabled.ts`, since 2026-07-26: Netlify's adapter can't bundle it). `cookies()`/`headers()` are async. **Read `node_modules/next/dist/docs/` before using unfamiliar APIs.** |
| Language | TypeScript (strict) | |
| Styling | Tailwind v4 | No custom CSS unless absolutely needed |
| DB | Supabase Postgres + Auth + RLS + Realtime + Storage | Service-role client for cron jobs only |
| AI | Free cloud pool via `scripts/lib/ai-router.mjs` (Groq, Gemini, Mistral, NVIDIA, Cloudflare and more); Ollama only on the owner's PC | See `docs/AI_PROVIDERS.md` for keys, `docs/AI_TOOLKIT.md` for routing |
| Cron | GitHub Actions (`.github/workflows/cron-*.yml`), started on time by Supabase `pg_cron` (migration 0263) | `vercel.json` `crons` is `[]`. The workflow `schedule:` is only a fallback — GitHub dropped 9 of 12 runs before the DB clock |
| Hosting | **Netlify** (`netlify.toml`) behind Cloudflare | A build costs 15 credits; `*.md`, `docs/`, `scripts/`, `.github/`, `tests/`, `supabase/` never trigger one (the `ignore` rule) |
| Auth | Supabase Auth (email/password + TOTP MFA) | E2E DM encryption via libsodium |
| PDFs | pdf-parse v2 (CJS bridge via `createRequire`) | Class-based API: `new PDFParse(buf)` |

---

## Roles

- **Owner** — `profiles.is_owner = true`. Exactly one. Ultimate privilege. Identified by `OWNER_EMAIL` env var, not by a hard-coded value.
- **Admin** — `profiles.is_admin = true`. Moderation, sync, user management. Promoted by owner.
- **Advocate Leader** — `profiles.is_advocate_leader = true`. Can author campaigns. Lower than admin.
- **User** — default. Public-data read, own profile, take campaign actions.

Server-side checks: `getAdminContext()`, `getCreatorContext()` in `src/modules/admin/actions.ts`. RLS uses `is_admin(uid)` SQL function. **Never trust client-side admin flags.**

---

## Directory map (compressed)

```
src/
  app/             # Next.js routes (server components by default)
    admin/         # Owner/admin tools (forum, lounge, partners, users, etc.)
    forum/         # Community page (Lounge chat at top, state forums below)
    campaigns/     # Action UI
    bills/         # Bill detail pages with translations
    api/cron/      # Cron endpoints (auth via Bearer CRON_SECRET)
    auth/callback/ # Supabase auth callback
  modules/         # Feature modules
    auth/          # Login/signup, MFA, password, push, sessions, gmail
    admin/         # Admin context guards + lounge moderation
    campaigns/     # Action templates, sends, auto-create
    chat/          # Lounge realtime chat
    forum/         # Threads, posts, reactions, moderation
    notifications/ # Prefs + push fan-out
    partners/      # Partner shop CRUD + QR kit
    waves/         # Scheduled email batches (Gmail-based)
    dm/            # E2E encrypted direct messages
  lib/
    supabase/      # server / client / service-role factories
    audit.ts       # recordAdminAction(...)
    rate-limit.ts  # Postgres-backed atomic rate limit
    push/          # Web push sender (web-push lib)
    ai/            # Router + provider wrappers (when present)
  components/      # Shared UI
  i18n/            # Locale files (en, id, th, ms, vi, tl)
supabase/
  migrations/      # Numbered SQL migrations, auto-applied via npm run db:push
scripts/           # Maintenance scripts (sync, enrich, translate, etc.)
```

---

## Conventions

- **Server components by default.** Add `"use client"` only for interactivity.
- **Components (`src/**/*.tsx`): new files ≤ 300 lines, aim for ~150.** Split into section components if larger. The files already over 300 are listed in `tests/component-size-baseline.json` and may not grow more than 20 lines past their entry; `tests/component-size.test.ts` enforces both. After you split or shrink one, run `npm run size:baseline` so its entry drops for good (it only ever lowers).
- **Money/dates:** `timestamptz` in DB, ISO strings in TS, `toLocaleString()` for display.
- **All tables flat.** No nested JSON if you can avoid it. CSV-exportable.
- **Email templates** use `{{variable}}` placeholders, rendered server-side before mailto: link.
- **Migration naming:** `0NNN_short_topic.sql`. Top-of-file comment explains intent + rollback.
- **Server actions** are typed and live in `src/modules/<module>/actions.ts`. Always re-check auth/role server-side.
- **Audit log:** any admin mutation calls `recordAdminAction({...})`.

---

## Pre-commit verification — use `verify`, not `build`

For most code changes, use:

```bash
npm run verify          # typecheck + tests, ~9s   ← use this
npm run verify:full     # +eslint, ~25s
npm run build           # full Next.js build, ~33s  ← only when checking deploy-readiness
```

**This runs on the owner's own PC, alongside other sessions.** `verify` and `verify:full` go through `scripts/run-heavy.mjs`. It runs at below-normal priority and allows ONE heavy job per machine: a second session waits for the first. Local vitest is also capped at 4 forks (owner, 2026-11-16: parallel suites pinned all 12 cores). Don't call `vitest run`, `tsc` or `eslint` directly in parallel, and run `npm run build` locally only when you must.

`verify` excludes `tests/rls.test.ts` because that test creates real Supabase users via service role — and `.env.local` points at production. Every run against it that died before cleanup left a fake "User A / User B, Sandbox, OK" member in /admin/users (10 from 7 runs by 2026-11-26), and production sign-in now needs a CAPTCHA token. So it is opt-in: it only runs with `RLS_TEST_DB=1` and an env pointing at a throwaway project. **Never run it against production**; use `node --env-file=.env.local scripts/rls-pentest.mjs` instead (rolled back, no side effects). A plain `npx vitest run` with no exclude no longer picks it up.

### Coverage is a number now, not a claim

```bash
npm run coverage            # the suite + line coverage of the logic layer
npm run coverage:baseline   # re-record tests/coverage-baseline.json
```

The measured surface is `src/lib/**/*.ts`, `src/modules/**/*.ts` and
`scripts/lib/**/*.mjs` — declared once in `scripts/lib/coverage-surface.mjs`,
which also records what is deliberately outside it and what covers that
instead. `src/app/**` and components are not in it on purpose: nothing
unit-tests them, so including them would report ~10% forever and move mainly
when someone adds a page.

First reading, 2026-09-18: **20.96%** of lines, and **208 of 291 modules are
never loaded by any test** — overwhelmingly the `actions.ts` server actions,
i.e. the mutation surface.

CI runs this inside the existing "Typecheck + tests" job. **The floor is on
COVERED LINES, not on the percentage**: it fails when tests stop covering ~50+
lines, which is what a removed or broken suite looks like. Adding a module with
no tests dilutes the percentage (one 260-line server action is 2pp) but moves
covered lines not at all, so that is a warning, never a block — a gate that
goes red for writing new code gets deleted. `tests/coverage-surface.test.ts`
guards the surface itself, because the one way to beat a coverage floor is to
measure less. **Re-record the baseline without `.env.local` in the
environment** — with DB credentials present, `rate-limit.test.ts` runs and the
number comes out higher than CI can ever reach.

Repo-level merge settings (post-PR #254):
- ✅ `delete_branch_on_merge` — merged branches auto-delete on GitHub
- ✅ `squash_merge_commit_title: PR_TITLE` — clean main history
- ✅ `squash_merge_commit_message: PR_BODY` — full context in commit log
- ✅ `allow_auto_merge` — on. **Every session turns auto-merge on for its own PR** (owner, 2026-12-22: "turn auto merge on for all ikratom sessions"): once the title ends `[skip netlify]` and `gh pr view <n> --json files` matches your intent, run `gh pr merge <n> --auto --squash`. No separate yes needed. GitHub does not refresh a branch that fell behind main, so if it reads BEHIND run `gh pr update-branch <n>`. Merging only: destructive, mass-send and outward-facing steps still need their own yes.

---

## Where to grep first

| Looking for... | Grep target |
|---|---|
| RLS policy on table X | `supabase/migrations/` for `policy.*table_name` |
| Admin auth check | `src/modules/admin/actions.ts` |
| Campaign send flow | `src/modules/campaigns/` + `src/modules/waves/fire.ts` |
| Bill enrichment | `scripts/enrich-bills*.mjs` + `supabase/migrations/0030_deep_bill_analysis.sql` |
| Realtime patterns | `src/modules/chat/Lounge.tsx`, `src/app/forum/[state]/[thread]/ThreadView.tsx` |
| Push notifications | `src/lib/push/send.ts`, `src/modules/notifications/push-fanout.ts`, `public/sw.js` |
| Cron entry point | `.github/workflows/cron-*.yml` (the schedule) → scripts, plus `src/app/api/cron/fire-waves/route.ts` (every 2h) |
| Translation cache | `src/lib/translations.ts` + `scripts/translate-content.mjs` |
| **Review queues** (intel + campaigns): approve/deny/clear | **`docs/RUNBOOK_review_queues.md`** — read it first; do NOT re-map. Engine `auto-approve-campaigns.mjs` + janitors are already cron'd; `scripts/clear-review-queues.mjs --ai --apply` clears the residue. |

---

## Common pitfalls (do not repeat)

1. **Realtime + RLS:** if a table's SELECT policy is `to authenticated`, the realtime WebSocket needs the JWT — call `supabase.realtime.setAuth(session.access_token)` before subscribing. Tables with `to public` SELECT work without it.
2. **Realtime DELETE filtering:** if your channel filter is on a non-PK column, the table needs `REPLICA IDENTITY FULL`. Default identity logs only the PK on delete, so the filter can't match and the event is silently dropped.
3. **`e.currentTarget` in async transitions:** capture the element synchronously before `startTransition` — React nullifies `currentTarget` after the handler returns.
4. **Profile reads:** profiles SELECT RLS only allows admin or self. To read other users' public fields, call the `get_public_profile(uuid)` or `get_public_profiles(uuid[])` SECURITY DEFINER RPC.
5. **Cron lives in GitHub Actions, not the host.** Add a job to the matching `.github/workflows/cron-*.yml` and register its source in `scripts/lib/cron-pager-registry.mjs`. Nothing is scheduled by Netlify or `vercel.json`.
6. **pdf-parse v2:** ESM-incompatible. Use `createRequire(import.meta.url)('pdf-parse')` then `new PDFParse(new Uint8Array(buf))` — its engine REJECTS Node Buffers (since ~2026-07; the error is swallowed by catch-blocks, so it looks like "docs undecodable"). Always wrap in `Uint8Array`.
7. **Service worker push:** payloads with a `tag` field deduplicate at the OS level. Use `tag` for replaceable notifications, omit for stacking.
8. **Slug fields are immutable in production.** Once a partner / campaign slug is printed in the wild (QR codes, share links), changing it breaks every existing link.
9. **A layout can't protect a page.** Next renders `layout.tsx` and `page.tsx` separately, so a `notFound()` or `redirect()` in a layout shows the visitor the error page while the page's text still goes out in the same response (the `/pitch` leak, 2026-11-05). Every private page checks access itself, first. Static `metadata` also goes out on a 404, so keep it generic on private pages.

---

## What "done" looks like for a feature

- Server-side auth/role checked
- RLS policy exists for any new table
- Audit log call for any admin mutation
- Rate-limit on any user-driven write
- Server-side input validation (regex for IDs, length caps for text)
- TypeScript strict, build passes
- PR description includes a manual test plan

---

## How to ask the human owner

The project maintainer may not be a developer. When you need a decision:
- Frame as **"X or Y?"** with a 1-line rec, not as open-ended advice
- Never ask permission for routine choices — make them and note the call in `DECISIONS.md`
- Token-efficient: don't re-explore files you've already read this session
- Don't re-grep the codebase for context you can already infer; use partial reads with offset/limit when you need fragments.

---

## Source-of-truth rule: always cross-reference `.env.local`

**Before assuming any project context — Supabase project, app URL, push keys, OAuth client ids — open `.env.local` and read what's actually configured.**

Specific failure modes this prevents:
- **Supabase MCP project mismatch.** The MCP server you're given may be connected to a *different* Supabase project than this repo's. Verify `NEXT_PUBLIC_SUPABASE_URL` / `SUPABASE_PROJECT_REF` in `.env.local` against `mcp__supabase__get_project_url`. If they don't match, MCP SQL/migrations/logs are pointing at the wrong DB — fall back to `npm run db:push` and `node --env-file=.env.local scripts/*.mjs` which always read this repo's env.
- **APP_URL drift.** Local dev is `http://localhost:3001`. Prod is `https://www.ikratom.org`. When generating links/curls/cron-call examples, pull the right one from `.env.local` (local) or know it's overridden by the Netlify env in production.
- **VAPID + OAuth client IDs.** Don't assume — read.

When `.env.local` and the Netlify env disagree on a value (and they sometimes will, e.g. APP_URL), say so explicitly in the response and pick the correct one for the context. Never guess.

---

## OAuth setup checklist (Google / Discord)

Every OAuth provider needs its **authorized redirect URI** registered in the matching developer console. If a URI isn't registered, the user sees a generic `Error 400: redirect_uri_mismatch` page on the provider's domain — they don't return to iKratom at all, so iKratom can't show a friendly error.

**Required redirect URIs to register for each environment:**

| Environment | URI suffix to add |
|---|---|
| Production (canonical) | `https://www.ikratom.org/api/oauth/<provider>/callback` |
| Vercel (paused cold spare since 2026-07-26; only matters if it is revived) | `https://ikratom.vercel.app/api/oauth/<provider>/callback` |
| Local dev | `http://localhost:3001/api/oauth/<provider>/callback` |

Register all three in each provider's console so the same client works everywhere.

**Providers + consoles:**

- **Google** (Gmail send-on-behalf): https://console.cloud.google.com/apis/credentials → OAuth 2.0 Client IDs → your client → Authorized redirect URIs
- **Discord** (link account): https://discord.com/developers/applications → your app → OAuth2 → Redirects

**Diagnostic surface:** `/admin/oauth-config` shows the live URIs the app generates per provider, plus which env vars are set. Use it to spot-check before debugging code.

---

## Working partnership

Working style for AI contributors collaborating with the maintainer:

- **Lean on available capability.** Use `gh`, Bash, browser MCPs (Netlify/Cloudflare/Resend/Discord portals), the Supabase MCP (when project ref matches — see above), and full file-system access. Don't punt to a human for things you can do directly.
- **Ask only when you can't proceed.** Picking design direction or pasting secret values that can't be self-served warrants a question. Almost everything else, just do it.
- **One round-trip > five.** Batch tool calls (parallel Bash and parallel reads). Not parallel Agents: see "Token discipline".
- **Save state in code, not chat.** Anything reusable becomes a script in `scripts/`, an admin server action, a migration, or a doc — not a one-off chat instruction.

---

## Token discipline (post-premium-Claude)

The maintainer no longer has premium Claude access. Per-session conversation cost is the only AI cost surface (the platform itself is free-tier-only — see CLAUDE.md). Operate under these norms:

- **Don't re-read** files already in this session's context. Re-derive from what you already know.
- **Use partial reads** (`offset`/`limit`) for files >300 lines. Never read a file twice in the same session.
- **No Agent/Workflow fan-outs unless the owner names one** (owner rule, 2026-09-16: two fleets burned ~2.9M tokens on a fully specified build). Work in the main loop. Send bulk reading, summarising and classifying to the FREE router (`scripts/lib/ai-router.mjs`, `scripts/review-diff.mjs`), keeping each call at or below ~5k input tokens and asking for JSON; Groq's 8k-tokens-per-minute cap rejects bigger ones. A branch SESSION the owner starts (or the trunk proposes) is not a fan-out.
- **Batch tool calls.** One message = one logical step with all parallel tool calls in it. Don't ping back and forth.
- **PR bodies: 1–2 sentences.** The commit message already has the detail. The PR body is a headline, not a recap.
- **Chat: lead with the answer.** Skip preamble, recap, "great question," and post-commit summaries. The user knows what they just asked.
- **Skip preview verification** for route/script changes with no UI surface. Verify only when a human would actually look at it in a browser.
- **Defer non-essential builds.** Flag as "v2" instead of building speculatively. Surface area is not the goal anymore; sustainability is.
- **Default cadence: lean autonomous, one focused PR at a time.** Land each PR before starting the next. A long or overnight run the owner approved is a SEQUENCE of focused PRs, worked from `private/PLAN_OF_ACTION.md` §5 and coordinated by the trunk (rule 11), not one sprawling PR. Without that approval, name the second PR and stop.

If the maintainer points you at `private/CONVERSATION_DISCIPLINE.md`, it's because you've drifted from these norms. Re-read this section.

---

## Standing rules (carry across EVERY session — non-negotiable)

These were established over many sessions. They are not per-task; they always apply.

1. **Public anonymity.** In ANY surface other users can see (lounge, forum, comments, activity feeds, public profiles, DM pickers, leaderboards), render identity ONLY via `publicHandle()` from `src/lib/public-handle.ts` → `@username`. **Never** render `full_name` or `email` in a public surface. `full_name` is for private/legitimate use only (campaign mailto sender name, the user's own dashboard). Cross-user profile reads go through `get_public_profile`/`get_public_profiles` (SECURITY DEFINER, public-safe columns) — never a direct `profiles` select of another user. When adding any new public surface, wire it through `publicHandle` from the start.
2. **Free-tier AI only.** Use the free router pool. Its keys and live status are in `docs/AI_PROVIDERS.md`:
   - Groq, Mistral, NVIDIA, Cloudflare and OpenRouter's free models;
   - Gemini, with a key from a Google project WITHOUT billing;
   - Ollama on the owner box.

   A provider that starts charging is dropped, never paid (Cerebras went 402 in 2026-10; Gemini's original key went 402 "prepayment credits depleted" on 2026-10-23). The router disables `claude`. No code path may depend on a paid AI API. Platform policy, not a guideline.
3. **Production DB writes: routine ones proceed; risky ones wait for the owner's yes** (owner, 2026-06-22, restated 2026-10-23).
   - **Proceed:** reads and diagnostics, plus additive, reversible writes that serve the task you were given.
   - **Wait for an explicit in-chat yes first:** anything destructive or irreversible, mass-impact (sends or pushes to members, bulk rewrites of member data), outward-facing to third parties, or financial.
   - **Unattended and overnight runs:** additive and reversible writes only. No builds, no mass sends, no deletes.
   - The harness classifier may still stop a brand-new prod writer until the owner says yes in chat; that yes is enough.
4. **Public repo hygiene.** The GitHub repo is PUBLIC. Never commit secrets, service-role keys, `.env*` (only `.env.local.example`), or anyone's personal info. Keep owner PII out of tracked code — prefer a role address (e.g. `support@ikratom.org`) over a personal email. `hello@`, `info@`, `support@`, `contact@` and `security@` forward (read from the Cloudflare Email Routing API, 2026-11-25); any other address goes to the catch-all Worker, so check Email Routing before using a new one in User-Agent strings / NOTICE / docs. `private/` is gitignored — working notes, plans, and anything sensitive live there.
5. **Keep the brief current.** Before a session ends, write down what you shipped or learned: the public half in `STATE_OF_PLAY.md` (feature notes in `docs/FEATURES.md`); anything only the owner can do in `private/OWNER_TODO.md`, with how you verified it (a session without `private/` puts it in its PR body); and what's in flight in `private/PLAN_OF_ACTION.md`. One fact, one home: correct the file that holds a claim rather than adding a second copy elsewhere. When another session is the mesh TRUNK (rule 11), journal your outcome instead and let the trunk fold it into the private files, so they have one writer.
6. **Self-monitoring + self-healing by default.** New cron sources get registered in `check-cron-staleness.mjs`. Scripts self-heal transient errors (retry, skip-bad-item) and write `scraper_runs` telemetry. If something can't be auto-fixed, surface it (push/alert) and note it in `STATE_OF_PLAY.md` (and, on the owner's machine, `private/PLAN_OF_ACTION.md`) — don't let it fail silently.
7. **Every production build costs 15 Netlify credits — batch them.** A squash-merge WITHOUT `[skip netlify]` in its title triggers a production build, so that merge *is* the spend. 15 deploys in nine days spent 225 credits and the site was disabled on 2026-07-30. Still one focused PR per task, but **land related PRs in one merge window**, and run `npm run credits` before merging (CI's "Netlify credit budget" check brakes at 85%).
   **The monthly allowance is 1000 credits, not the 300 this rule claimed until 2026-09-17.** That figure came from a comment, never from the account; the live API reading on 2026-09-17 was 369/1000 projected. `scripts/netlify-credit-gate.mjs` fetches the real number every CI run, so **trust its output over any figure written down here or in `scripts/lib/netlify-credits.mjs`** — batching is still right, but do not tell the owner he is near a ceiling without reading the gate first. **Never run `netlify deploy --prod`** — it publishes a second billable deploy on top of the git build. Verify with a DRAFT deploy: push a `preview/<name>` branch and `.github/workflows/draft-preview.yml` builds it on Linux and publishes a draft URL (noindex, never production). **Do not build drafts locally on Windows** (`netlify deploy --build` from this PC): the deploy uploads fine, but the server function bundle is Windows-built and EVERY page returns 500 (seen 2026-10-09). It also leaves junctions under `.netlify/` — delete reparse points before removing that worktree (rule 10). **One focused PR per task. Verify with `npm run verify`. Squash-merge. Migrations via `npm run db:push`** (next number: the highest in `supabase/migrations/` plus one, PLUS any number another session has reserved. Get yours BEFORE you write the file: `node scripts/session-mesh.mjs reserve-migration "<what it is for>" --as <id>` prints the next free number and journals it under the mesh lock. On 2026-10-23 three branches picked 0276 at once, and on 10-24 two picked 0283 and applied both, so hand-picked numbers are not allowed.)
   **Only the trunk fires production builds (owner rule, 2026-10-23).** Every PR title ends `[skip netlify]`. A branch session turns auto-merge on once the file list checks out, and when it has merged journals `say --kind decision "ready-for-deploy: #<n> <one line>"`. The trunk session (rule 11) collects those, runs `npm run credits`, and fires ONE build per merge window through the Netlify builds API. Two exceptions: **with no active trunk, any session may fire the window's build**, and **site-down and security fixes build at once and are journaled** (e.g. the Next.js RCE patch, #1014). Scripts, workflows, docs, tests and migrations never need a build, so they ship on merge.
8. **Parallel sessions: one git worktree each — NEVER share a checkout.** Multiple sessions in one working tree share one `.git/index` + `HEAD`; a commit from session A silently sweeps in files session B staged (this is how PR #608 absorbed all of PR #607, 2026-06-14). Each session works in its **own worktree** with its own index/HEAD: `git -C <repo> worktree add ../ikratom-<task> -b <branch> origin/main`, then junction `node_modules` + copy `.env.local` (both gitignored, absent in a fresh worktree — and so is `private/`, so always read/write the brief in the main checkout). Defense-in-depth even inside a worktree: **branch from `origin/main` after fetch (never local `main`); commit with an explicit pathspec — `git commit -m "…" -- <paths>` — so only those paths land; before `gh pr merge`, run `gh pr view <n> --json files` and confirm the file list matches your intent; never commit on or push `main` directly.** Full rationale + setup helper: `private/PARALLEL_SESSIONS_PLAN.md` + `scripts/new-session-worktree.ps1`.
9. **Self-evolving by default — use every capability, keep extending them (owner ask 2026-06-22).** Use the full toolbelt already wired in: the free AI router (`scripts/lib/ai-router.mjs` auto-uses Groq/Cerebras/Gemini/Mistral/Cloudflare/SambaNova/OpenRouter/NVIDIA/GitHub-Models/Ollama — every provider whose key is set), SearXNG, Playwright/headless-Chromium, Wikidata SPARQL + Census geocoder/adjacency (keyless), and all session MCP tools. **When you discover a new capability that's FREE + open-source/free-tier and in-scope, adopt it** (a new keyless data source, a faster path, an OSS lib that removes a gap) and wire it so the router/pipeline picks it up automatically. **And proactively surface, in your report, concrete improvements the owner could unlock + exactly what he must do** (create an account, paste a key, make a decision) — he wants a platform that keeps evolving itself. This is the growth twin of rule 6 (self-monitoring) and the token-discipline norms: evolve cheaply, **verify everything you add** (rule 7), never introduce a paid dependency (free-tier-only is platform policy).

10. **Before you commit, run the parallel-session preflight — `npm run preflight -- --paths <files you intend to commit>`.** Another session may be live in this checkout (or in a worktree under `.claude/worktrees/`), and you share one `.git/index` and one `HEAD` with it. **Rule 8's pathspec is not sufficient on its own:** `git commit -m "..." -- <path>` commits the **working-tree** content of that path, so if a peer has edits in the *same file*, they ride along regardless of the pathspec — that is how a peer's unfinished feature nearly shipped referencing a module they had not committed (2026-08-25). `scripts/parallel-guard.mjs` reports peer worktrees, foreign staged files, and shared dirty files, and prints the remedy for each. When a target file is shared, stage **only your version** and commit the index with **no pathspec**:
    ```bash
    git show HEAD:<path> > mine.tmp   # re-apply ONLY your edits to this copy
    blob=$(git hash-object -w --path <path> mine.tmp)
    git update-index --cacheinfo 100644,$blob,<path>
    git diff --cached --name-only     # confirm, then `git commit` (NO pathspec, NO -a)
    ```
    Use `npm run preflight:status` any time to see who else is in the repo, and `node scripts/parallel-guard.mjs snapshot` / `verify` around long tasks to catch `HEAD` moving under you — **never `git commit --amend` after HEAD moves, or you rewrite THEIR commit.** Never `git stash` in a shared checkout: it yanks the peer's work out from under them. Abandoned worktrees are a hazard too — a stale `.next/` inside one made `npm run lint` report 18,583 problems in generated code while CI stayed green (now ignored in `eslint.config.mjs`); and before `git worktree remove --force`, delete **every reparse point in the worktree, recursively** — `Get-ChildItem <wt> -Recurse -Force -Attributes ReparsePoint | ForEach-Object { $_.Delete() }` — because the junction is often NESTED, not the top-level `node_modules`. Checking only the top level is not enough: on 2026-08-25 that check passed, the removal still emptied packages inside the MAIN `node_modules`, and the dev server died with `Cannot find module 'require-in-the-middle'`. **An entry count does not prove survival** — emptied package directories still count as entries. Prove it instead (`node -e "require.resolve('require-in-the-middle')"` plus `npm run verify`) and run `npm ci` if anything fails to resolve.

11. **The session mesh — every iKratom session shares one short-term memory (owner ask 2026-10-17).** Parallel sessions kept fracturing: one thread shipped a dozen PRs while another, nine days stale, was about to re-list the same work as outstanding, and two sessions were handed the identical cleanup. `scripts/session-mesh.mjs` + hooks in the committed `.claude/settings.json` keep every session on this machine in sync through `private/mesh/` (gitignored; one folder for the main checkout and every worktree):
    - **Automatic, no action needed:** at session start (and after a resume or compaction) you get who else is active, what they hold, the trunk, and 48 h of journal. Before every prompt you get anything the OTHER sessions journaled since your last turn (silent when quiet). `gh pr merge`, `gh pr create`, `git commit`, a Netlify production build and `npm run db:push` journal themselves. Editing a file in `private/` or the memory folder claims it, and you are warned (never blocked) if an active peer holds it. Worktree sessions are pointed at the project's shared memory index, since Claude keys auto-memory by folder.
    - **Your triggers — when YOU must broadcast** (`node scripts/session-mesh.mjs say --kind <k> "<text>" --as <your id>`; the id is printed at session start): **`task`** as soon as you know what you're on (`... task "<one line>"`). **`decision`** when the owner decides something or you make a call others must follow. **`finding`** for an outage, a wrong number, a broken assumption, anything that changes another session's plan. **`owner`** for a new owner instruction or preference. **`handoff`** before you stop with work unfinished (what, where, next step). `recall <words>` searches the journal, `private/` and memory before you re-derive something.
    - **The trunk.** One session coordinates: it owns `private/OWNER_TODO.md` and `private/PLAN_OF_ACTION.md` and folds the others' journal entries into them. Take it with `... trunk --as <id>` when the owner names you the main session. Branch sessions journal instead of editing those two, and message the trunk (ListAgents + SendMessage) for anything that needs a decision. With no active trunk, any session may edit them, claiming first.
    - **Direct talk** stays ListAgents + SendMessage. Use it for a live conflict (you were warned about a claim) or a question only that session can answer, not for status: status goes in the journal, where every future session can read it.
    - The hooks load at session START, so a session that predates them doesn't have them until it restarts in a checkout that does. `node scripts/session-mesh.mjs status` shows the live picture at any time.
