# State of play

**The in-repo cold-start brief. Read this first.**

The owner's working plan lives in `private/PLAN_OF_ACTION.md` on his own
machine (`AGENTS.md` tells you to start there). `private/` is gitignored, so it
does not exist in a fresh clone — which means it does not exist for any session
running anywhere else. Cloud
sessions have repeatedly had to re-derive the state of the platform from
scratch, and one of them re-derived it wrongly.

This file is the public half of that brief: everything a new session needs
that is safe to commit to a public repository. It carries no secrets, no
owner PII, and nothing about an unannounced plan. What only the owner can do
lives in ONE list, `private/OWNER_TODO.md` on his machine (2026-10-23; the old
public root copy was absorbed into it). A session without `private/` asks
him for nothing outside its task, and lists what only he can do in its PR body.
When the private plan is present it wins on any conflict, but when it is not
there, this file is the map. On the owner's machine, the session mesh
(`scripts/session-mesh.mjs`, AGENTS.md rule 11) also tells you which other
sessions are working right now.

It lives at the repository root on purpose. `netlify.toml`'s build `ignore`
rule skips a build for top-level markdown (`:(exclude,glob)*.md`, and git's
glob magic stops `*` at a `/`), so changing this file costs nothing. A file
under `docs/` would be free too; one under `src/` would not.

_Last hand-verified: 2026-10-17, against `main` at f2ecac3._
_Slimmed 2026-12-08 (trunk 270b16): feature notes moved to `docs/FEATURES.md`, merge-window logs to its History section._
_For the live picture — which jobs ran, what is stale — run
`node --env-file=.env.local scripts/generate-state-of-play.mjs`._

---

## What this is

A nonpartisan civic-action platform for the kratom community. The product
rules in `CLAUDE.md` are hard constraints, not preferences: nonpartisan,
one-click, free-tier only, real synced data, public anonymity.

Scale, on this branch: 215 pages, 127 `CREATE TABLE` statements across 253
migrations, 194 scripts, 17 GitHub workflows, 104 monitored job sources.
(`scripts/generate-state-of-play.mjs --repo-only` reprints these from the tree,
so they cannot quietly rot.)

The `CLAUDE.md` "v1 scope" section describes a product that shipped long ago.
Do not read it as the current state — it is the original brief, kept for its
rules.

---

## Where it runs

| Thing | Reality | Note |
|---|---|---|
| Hosting | **Netlify**, `netlify.toml`, behind Cloudflare | Older docs said Vercel; corrected 2026-10-17 |
| Cron | **GitHub Actions**, started on time by Supabase `pg_cron` (migration 0263) | `vercel.json` `crons` is `[]`; workflow `schedule:` is a deduped fallback |
| Request middleware | **Disabled** — `src/proxy.disabled.ts` | Since 2026-07-26 |
| Bot blocking | **Cloudflare Bot Fight Mode** + anonymous page caching | The UA blocklist left with the proxy |
| Public page reads | **Cloudflare R2 snapshots** (#990, #994, #996) | Legislator, briefing, State HQ, bill, research pages read Supabase at most once per 12h |
| Database | Supabase Postgres, RLS on every table | — |
| AI | Free providers only, via `scripts/lib/ai-router.mjs` | See `docs/AI_PROVIDERS.md` for which keys exist |

The proxy was renamed, not deleted, when the Netlify adapter could not bundle
Next 16 middleware. Security headers and CSP were unaffected — they are
enforced from `next.config.ts`. Two things it used to do have **not** been
restored:

- the account-lock / force-password-change redirect (data is still
  RLS-protected; this was the UX bounce to `/locked`)

Attribution capture was **not** one of them, contrary to what reading the
proxy's comment block suggests. PR #845 rebuilt it as a client island plus
`src/app/api/attribution/route.ts`. Partner QR scans were silently rejected
there until 2026-09-18 (a hostname regex demanded a dot, and shop slugs have
none); release #928 fixed it and restored the 60-day window.

**The lesson outlives the bug:** a rejected referral is indistinguishable from
a visitor who arrived without one. Nothing logged, nothing alerted, and it
survived seven weeks. Verify attribution by exercising it, not by reading it.

---

## What survives 60 days untouched

The standing goal is that the platform keeps working with nobody watching and
no dependency on the owner's PC being powered on. As of 2026-09-18 that is
almost true.

**Refreshes on its own:** the site itself, bills and votes and sponsors, the
news and alerts pipeline, campaign and wave delivery, the money and intel
scrapers, local officials and meetings, translations, portraits.

**Still needs the owner's PC** — `system: "local-box"` in
`scripts/lib/cron-pager-registry.mjs`:

- `session_prep` — writes a brief into the owner's own checkout. It has no
  user-facing effect, so its silence is not an outage. Arguably it should not
  be in the pager at all.
- `bill_embeddings` — bill-similarity clusters. A cloud path exists via
  `scripts/lib/embed-router.mjs` but the cutover is dispatch-only, pending a
  provider decision.

`topic_bill_discovery` **was** box-only on the stated grounds that LegiScan's
query API refuses GitHub Actions IPs. That note was stale: re-probed from a
runner on 2026-09-17, `getSearch` answered 3/3. It runs in CI now. Re-measure
with `scripts/diagnose-cloud-gaps.mjs` rather than trusting a comment — this
one cost weeks.

**The real 60-day risk is budget, not compute.** Both limits have brakes.

---

## Money, and the one number that keeps being wrong

The Netlify allowance is **1000 credits a month**, not the 300 that `AGENTS.md`
and `scripts/lib/netlify-credits.mjs` claimed until 2026-09-17. That figure
came from a comment and was quoted as fact for weeks. The live reading that
day was 369/1000 projected.

A production build still costs 15 credits, and a squash-merge to `main` *is*
that build, so batching merges is still right. But **read the gate before
telling anyone they are near a ceiling**: `npm run credits`, or the CI
"Netlify credit budget" check, which fetches the real allowance every run.

Supabase egress has its own load-shedding gate (`scripts/egress-gate.mjs`),
which defers deferrable cron jobs rather than failing them.

**Database space is the next free-plan wall (500 MB, counted over all
databases).** 2026-11-18: 337 MB after a reindex took back 29 MB of dead index
entries. Since 2026-11-19, `scripts/db-reindex.mjs` runs weekly
(cron-weekly). The nightly `prune-retention.mjs` drops expired rate-limit
windows, bot run records after 35 days, and AI-call and auto-approval records
after 90 (0367). Never set the run records below 31 days: two budgets count
runs back to the start of the month. Hidden news rows keep search words for
their title only (0368). **Deleting a news row used to bring it straight
back:** the feeds list old links for months, so 1,729 of the copies deleted on
2026-12-15 returned within a day. A deleted row now leaves its address in
`news_deleted_urls` and the insert is skipped (0370). Deleting rows frees space for reuse but does not lower the number;
only a rebuild (REINDEX, VACUUM FULL) does. **What grows with members is
`notifications`:** every broadcast writes one row per member, ~74 per member
per month, 94% never read. That is ~1 GB a month at 30,000 members, so no
retention window fixes it; broadcasts must be stored once.

**2026-10-02: the credit gate was right and the site still went down.** One
rented server replayed ~440 server-rendered URLs about 28 times each for 25
minutes. Those renders (~6.5s each, 30s on timeout) burned ~635 credits, the
account hit its cap three days before reset, and Netlify disabled the site. The
gate's estimate was accurate for the baseline. It cannot see a burst: it models
compute from bandwidth (which stayed flat) and is sampled once a day by a
GitHub schedule that runs hours late. Three things follow, and none of them are
fixed by a better estimate:

- **The true meter is readable now, but only after the fact.** Since
  2026-10-03 `scripts/lib/netlify-credits.mjs` reads Netlify's billing
  endpoint (CI prints `TRUE METER`); it still samples, so it cannot stop a
  burst mid-flight. Netlify's emails at 50/75/100% are not configurable.
- **The evidence lives in Cloudflare.** `scripts/cf-origin-report.mjs` ranks
  who is spending origin time; Netlify's function logs keep 24h and will not
  load while the site is paused. Since 2026-11-16 `scripts/flood-alarm.mjs`
  (its own job in `cron-hourly.yml`, source `flood_alarm`) reads it for every
  5-minute bucket since its last scan and pages the owner when bots spend the
  origin far above the last 7 days, naming the window, user agents, paths, IP
  count, max per IP and the share Cloudflare challenged. A residential-proxy
  crawler (~1,000-1,200 IPs, ≤30 requests each, Chrome/120 + Firefox/121)
  hit around 12:25-13:45Z on most days of 11-05..11-16; `/api/me` was 63% of its
  server time on 11-11.
- **Prevention has to happen before the origin.** A per-IP rate limit at
  Cloudflare would have stopped this outright, and caching a page for anonymous
  visitors bounds a replay to one render per URL per TTL
  (`scripts/cloudflare-cache-setup.mjs`, `LONG_TTL_PATTERNS`).

**2026-11-10: crawls hit each URL once, so cache can't save them; only a
cheaper render can.** 839 of 840 `/legislators/*` URLs crawled in a day were
fetched exactly once, each a ~4 s cold ISR render. A timing probe on a draft
deploy (`console.log` lines are readable through Netlify's request logs)
found the cost. `generateMetadata` and the page each ran the snapshot chain,
and each chain waited on an R2 PUT of 1.1–1.6 s. React `cache()` around the
getter plus a background R2 write took a cold render from 3.7 s to 1.0 s
(#1149). Two traps for the next measurement. Netlify's runtime
sends no `x-nextjs-cache`: read `Cache-Status: "Netlify Durable"`
(`uri-miss; stored`, then `hit`) instead. And TTFB on a dynamic page measures
only the streamed `loading.tsx` shell, so time the full response.

---

## How the platform watches itself

`scripts/check-cron-staleness.mjs` compares every source in
`scripts/lib/cron-pager-registry.mjs` against `scraper_runs` and pushes the
owner once per silent period at 3× the expected interval. A sleeping PC
coalesces into one alert instead of nine. `tests/cron-pager-registry.test.ts`
guards the registry in both directions — every registered source must have a
real writer, and every writer must be registered.

Four budget and uptime guards sit alongside it: egress, Netlify credits, a
live-URL watchdog, and the staleness pager itself.

**It can also reflect, on request.** `scripts/weekly-self-review.mjs --dry-run`
prints what moved, what decayed and what it would do next. It catches what the
pager cannot: a job that runs on time and writes nothing. Its Sunday job is
paused (2026-11-06) because CI output on this repo is public, so run it on the
owner's machine. Nothing acts on its proposals automatically.

---

## Feature notes

How each feature works, and why, moved word for word to [`docs/FEATURES.md`](docs/FEATURES.md) on 2026-12-08 to keep this brief short. Read the one you are touching:

- [State intel: every state watched like Oklahoma (2026-10-23/24)](docs/FEATURES.md#state-intel-every-state-watched-like-oklahoma-2026-10-2324)
- [Officials turnover (built 2026-10-21 → 10-23; year-round from 2026-11-28)](docs/FEATURES.md#officials-turnover-built-2026-10-21-10-23-year-round-from-2026-11-28)
- [Groups (coalitions), built 2026-10-21 → 10-25](docs/FEATURES.md#groups-coalitions-built-2026-10-21-10-25)
- [Forum bot, letter subjects, Media Persuasion (2026-11-06)](docs/FEATURES.md#forum-bot-letter-subjects-media-persuasion-2026-11-06)
- [Reused bill numbers (2026-11-08)](docs/FEATURES.md#reused-bill-numbers-2026-11-08)
- [Forum roles, spam limits and member posts (2026-11-06)](docs/FEATURES.md#forum-roles-spam-limits-and-member-posts-2026-11-06)
- [Roles, badges and leader invites (2026-11-17)](docs/FEATURES.md#roles-badges-and-leader-invites-2026-11-17)
- [Search and the brand (2026-11-17)](docs/FEATURES.md#search-and-the-brand-2026-11-17)
- [The crawl block is a staged switch (2026-11-24)](docs/FEATURES.md#the-crawl-block-is-a-staged-switch-2026-11-24)
- [The smart link box (2026-11-25)](docs/FEATURES.md#the-smart-link-box-2026-11-25)
- [The video and podcast library (2026-11-28, migration 0346)](docs/FEATURES.md#the-video-and-podcast-library-2026-11-28-migration-0346)
- [Before the Vote (2026-11-28)](docs/FEATURES.md#before-the-vote-2026-11-28)
- [Letters: rounds, address reports, setup pop-up (2026-12-11, PJ round 5)](docs/FEATURES.md#letters-rounds-address-reports-setup-pop-up-2026-12-11-pj-round-5-1251)

Add a new feature's notes there, not here. This file keeps only what every session needs: where things run, what costs money, how the platform watches itself, and what will bite you.

## Things that will bite you

1. **The changelog no longer lives in the repo.** As of 2026-09-18, patch
   notes are rows in `patch_notes` (migration 0250), drafted by the daily and
   Sunday jobs and published from `/admin/whats-new`. The 33 markdown files
   under `src/content/patch-notes/` are the back-catalogue and still render. Do
   not add a new `.md` note — it would cost a build, which is the whole reason
   this moved. Publishing sends nothing, and no job pushes a note: a push is
   `scripts/broadcast-whats-new.mjs`, run by hand after the owner says yes.
   The page carries only changes a member can see: Publish refuses internal or
   security wording, and CI holds the files to the same list.
   Since 2026-11-17 a note can also carry ledger items (`patch_note_items`,
   one row per change) and number tiles (`patch_note_figures`), migration
   0323. With at least one item, `/whats-new/[slug]` shows a scoreboard, a
   chart by area and a searchable ledger instead of the markdown, and the
   index card shows the counts. The generator drafts the items with the note;
   the owner edits them under each note at `/admin/whats-new`, and Publish
   checks them like the body. A note's ledger can also be loaded from
   `scripts/data/patch-notes/<slug>.json` with `scripts/fill-patch-note-ledger.mjs`
   (`--undo` removes it). The areas have no slot for internal work, by design.
2. **A branch that looks unlanded may already be merged by content.** Release
   PRs squash several branches at once, so GitHub never marks the sources
   merged and they stay permanently "ahead". Test-merge into `origin/main` and
   read the *resulting* diff before concluding anything.
3. **`next build --webpack` must not come back.** It OOM'd the Netlify
   container at ~2034MB and froze the site. The history is in the comment at
   `netlify.toml:68`.
4. **Generator output is never publishable copy.** Raw commit subjects once
   shipped an editor instruction onto the public page. Anything a model writes
   for a public surface gets a human read first.
5. **Parallel sessions share one checkout.** Run `npm run preflight` before
   every commit. See standing rules 8 and 10 in `AGENTS.md`.
6. **Letters get their iKratom lines at send time, never in templates.**
   The recorder's clip line ("Listen to my 30-second message: <url>") is added
   to the member's own text (`src/modules/campaigns/letter-extras.ts`). The
   footer lives in `src/lib/email/letter-footer.ts`: plain "Sent via iKratom —
   https://www.ikratom.org" for mailto/compose, and the iK logo plus a link in
   the HTML part. `sendOnUserBehalf` sends every letter as text + HTML with
   both, so a new one-click path gets the footer without asking; a new
   compose path must call `withLetterFooter` (`tests/letter-extras.test.ts`
   lists the paths). The logo is `public/ikratom-icon-180.png`: renaming it
   breaks the image in every letter already sent. The clip recorder needs
   `camera=(self), microphone=(self)` in the Permissions-Policy
   (`next.config.ts`): with `()` it silently did nothing from 2026-05 to
   2026-10-24.
7. **Recipient chips show the official record, never a stance label.** They
   read sponsorships and votes (`src/lib/kratom-record.ts`), not
   `legislator_stance`, whose champion/hostile labels no human reviewed.
8. **Member emails count clicks through `/e/<kind>/<page>`.** The route
   `src/app/e/[kind]/[[...path]]` 302s to `<page>` (only ever an iKratom
   page: `clickTarget` blocks open redirects), and `scripts/email-clicks.mjs` counts the
   redirects in Cloudflare's analytics (the free plan sees paths, not query
   strings; it keeps ~31 days). The sender checks the redirect at the Netlify
   origin before every run and sends plain links if it fails ("links plain" in
   the `scraper_runs` note), so never tag a link outside `emailLink()`. The
   numbers decide how much of a story an email carries (owner, 2026-10-29).
9. **Row rules check who wrote a row, not what it says.** A policy like
   `author_id = auth.uid()` still lets a member write any value into the
   counters and moderation columns of their own row. Migration 0302 closes this
   with BEFORE INSERT/UPDATE triggers that reset those columns for
   non-moderators (`guard_member_content_insert`, `guard_story_update`). Any new
   member-writable table with counts, pins or a review status needs the same
   guard, plus a case in `scripts/rls-pentest.mjs`. That script runs weekly in
   `cron-weekly.yml` (source `rls_pentest`). It attacks production as a real
   member and as a visitor, inside transactions that always roll back.
10. **The background jobs spend Groq's main model every day, so members get
    their own.** Groq limits tokens per day for each model separately. On
    2026-10-31 the jobs (all on the `large` tier) had used 198,983 of
    `openai/gpt-oss-120b`'s 200,000, while `openai/gpt-oss-20b` sat idle, and
    Personalize was failing for members nearly every time. Calls a member waits
    on now pass `tier: "member"`: Groq's `openai/gpt-oss-20b`, with a cooldown
    of its own (`groq:member`), so a throttle on the jobs' model can't park it.
    The `small` tier defaults to that same model, and nothing runs on `small`
    today. Before moving a job to `small` (or setting `AI_TIER_DEFAULT=small`),
    give members a model of their own with `GROQ_MODEL_MEMBER`. Otherwise the
    job spends the members' allowance too. Mistral, Cloudflare and OpenRouter
    meter per key, not per model, so the jobs drain those for everyone.
    **2026-12-12 the admin side drained it too:** the queue checks tried
    gpt-oss-20b first and the local-rep reader ran on route `general` (Ollama,
    then the same 20b), using 199,941 of its 200,000 tokens in a day, so every
    queue screen said "Free AI busy". Site admin work now goes through
    `src/lib/ai/public-lane.ts` (#1279; see docs/AI_PROVIDERS.md), and a test
    pins the queue checks to 120b, Tavily and Groq-only judging.
    Two more follow from the same limit. The website's own Groq calls (letter
    and campaign screening, chat moderation, in `src/lib/ai/providers/groq.ts`)
    run on the members' model too, and a model that answers 429 falls back to
    it. A job whose Groq model is out of daily tokens (the 429 says "per day")
    retries once on `qwen/qwen3.8-27b` (`GROQ_MODEL_OVERFLOW`), with at most
    1,000 output tokens, because that model allows 1,000 a minute. The
    overflow never takes the members' model.
11. **An official's email comes from their own page, never from the model.**
    "550 5.4.1 Recipient address rejected" from a .gov server means the mailbox
    does not exist, not that the server blocks us. On 2026-11-03 that was an
    AI-guessed address: sites that mask addresses with Cloudflare show
    "[email protected]", and the model filled the gap. `page-text.mjs` decodes
    the mask, `emailOnPage()` keeps only addresses on the page, and
    `scripts/verify-official-emails.mjs` re-checks saved ones. `legislators.email`
    also holds contact-form URLs by design, so every send path asks
    `isMailbox()` (`src/lib/mailbox.ts`), never `startsWith("http")`.
12. **The `SUPABASE_ACCESS_TOKEN` repo secret starts with a byte-order mark.**
    `fetch()` refuses it in a header, which is how the weekly RLS pentest
    crashed every run from #1088 to #1106. Any script that reads a repo secret
    into a header strips `﻿` and trims first, as `db-snapshot-api.mjs` does.
13. **Auth emails are our templates, and they link to `/auth/confirm`.** Since
    2026-11-10 the signup, reset and magic-link emails send a `token_hash` to
    `/auth/confirm` (`scripts/lib/auth-email-templates.mjs`), which signs the
    person in from any browser or mail app. Supabase's default link is a PKCE
    `?code=` that only the browser that asked can redeem, and signup sent no
    redirect, so for months confirm links landed on the homepage signed out.
    Templates are editable only while Auth SMTP is custom (Resend). Check
    drift with `node --env-file=.env.local scripts/auth-email-templates.mjs --check`;
    `--rollback` restores Supabase's defaults. A second signup never changes
    the password (Supabase keeps the first), and the username a new member
    types is stamped with the service role, because they have no session yet:
    as `anon`, any profiles query trips the owner policies, and since
    migration 0310 that ERRORS ("permission denied for function is_owner").
    From Nov 5 to Nov 10 every signup showed that error after the account
    had been created.
14. **Every GitHub job is pinned to `ubuntu-24.04`, not `ubuntu-latest`.**
    On 2026-11-16 around 13:00 UTC, `ubuntu-latest` became Ubuntu 26.04.
    `playwright-chromium`'s install step refuses that OS, so `npm ci` failed
    in every job: CI, the hourly and daily crons, the send drain and backups.
    `tests/workflow-runner-pin.test.ts` fails if a workflow goes back to
    `ubuntu-latest`. Unpin only once Playwright supports the new image and a
    draft run proves it.

---

15. **Sign-in captcha: code first, switch second (2026-11-16).** Every
   Supabase Auth call forwards a Cloudflare Turnstile token (`src/lib/captcha.ts`,
   `src/components/auth/useTurnstile.ts`), but Supabase only checks it once its
   captcha setting is on, and then it rejects every call WITHOUT a token. The
   site key is baked in at build time, so the order is: keys in Netlify, a
   production build, `node --env-file=.env.local scripts/auth-captcha.mjs status`
   says Ready, then `... enable`. `... disable` is the rollback. **ON since 2026-11-25** (owner yes): a call without a token now gets `captcha_failed`, and a real visitor gets a token with nothing to click. Every admin write
   calls `requireMfaForMutation` (#1166; `tests/admin-mfa-coverage.test.ts` fails CI
   on an ungated one), and admins and the owner with no 2FA factor are blocked
   (`ADMIN_MFA_ENFORCED` in `src/modules/admin/mfa.ts`, owner go 2026-11-25, live
   from the first production build after #1166). Leaders keep the grace rule.
   **A refused action asks for the code on the page (2026-12-04).** Every
   server action the 2FA gate refuses opens the code pop-up and is replayed once
   the code is in (`src/components/auth/mfa-action-interceptor.ts`, installed by
   `SignInProvider`); no button wires this itself. The refusal is any returned
   error starting with `MFA_REQUIRED_PREFIX` (`src/lib/mfa-error.ts`, the only
   file allowed to spell it). The pop-up's code check is
   `POST /api/auth/mfa/step-up`, a route because server actions run one at a
   time. "Remember this device" lasts 30 days and now also passes the admin and
   leader gates (`hasMfaBypass`); password change and removing an authenticator
   still ask, because Supabase itself requires aal2 for those.
16. **The OpenStates key is one budget (2026-12-14).** 250 calls per UTC day,
   refusals included, and about 10 a minute. Five daily jobs share it, one
   after another in `cron-daily.yml`, each with a fixed share
   (`JOB_BUDGETS` in `scripts/lib/openstates-budget.mjs`): hearings 50, bill
   sweep 60, votes 25, sponsors 30, journey 20. A new caller goes through
   `createOpenStatesClient` with its own share, or `tests/openstates-budget.test.ts`
   fails. Never call it from a page: the bill page did, on every render, and
   every call came back 422. `node --env-file=.env.local scripts/openstates-usage.mjs`
   shows what each job spent and covered per day. Details: docs/FEATURES.md,
   "The OpenStates key budget".
17. **Legistar refuses our scripts, city sites included (since ~2026-10-24).**
   `webapi.legistar.com` and every `<city>.legistar.com` site answer our client
   with an Akamai "Access Denied" page. The same pages open in a normal browser on
   the same PC, so it is bot detection, not our IP (checked 2026-12-19: 45 of 47
   tenants blocked). **Never send a browser's user agent to get past it.**
   New York City and Chicago are read from the clerk's own system instead
   (`scripts/lib/clerk-readers.mjs`; the live lookup's copy is
   `src/lib/city-clerk-rosters.ts`). The others are still asked once a day, so
   they come back by themselves if Granicus lets us in. Until then
   `scan_legistar_tenants` logs `partial` with the blocked count, which is the
   true state and not a new fault; `error` means it read nothing at all.
   **A New York key does not help** (tried 2026-12-21): the block answers 403
   before the key is looked at, as a header or as `token=`. Smaller cities are read
   from CivicPlus, CivicClerk and PrimeGov instead (docs/FEATURES.md, "Smaller
   places' own agendas").

## Where the forward plan is declared

There is no roadmap file in this repo, but the plan is not a secret — it is
visible in surfaces users already see:

| Source | What it declares |
|---|---|
| `src/config/site.config.ts` | Four flags held `false`: `proSubscription`, `medicalRecruitment`, `aiPersonalization`, `briefMvpTeaser` |
| `src/app/leader/page.tsx` | The leader workshop: 3 tools live, 7 marked "soon" or "planned", rendered to leaders |
| `src/app/membership/page.tsx` | What the Pro tier would include |
| `docs/APP_STORE_PACKAGING.md` | Android $25 once, iOS $99/yr plus a Mac, desktop already shipped |
| `docs/VISION.md` | What winning means: 10,000 advocates, 50 per contested state, 20 signups per partner shop per month |

The shape across the codebase: **everything that reads the world is close to
done; everything that recruits a human is not.** Bills, money, news and
meetings refresh themselves. Leader field tools, app-store presence, medical
outreach and the rough edges in attribution are where the work is left — and
`docs/VISION.md` measures winning entirely in those terms.

---

## Keeping this file honest

Update it when you learn something a future session would otherwise
rediscover, or when one of the "stale belief" rows above stops being true.
It is top-level markdown, so a change costs no build and no credits.

It is a public file in a public repository. Nothing goes in it that would not
be safe on the front page: no keys, no email addresses, no personal
information, no unannounced plans.

