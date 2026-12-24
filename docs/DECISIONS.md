# Decisions log

Non-obvious tradeoffs we've already debated. **Don't relitigate** — if you want to change a decision, propose the change with new evidence, don't quietly rewrite it.

Format: each entry is a heading. Keep them short.

---

## The 7-OH help page leads with plain leaf, and always shows medical help as a real option (2026-12-11)

**Decision (owner, /grill round 1):** for people coming off 7-OH, the page leads with stepping down on plain kratom leaf, the way many people do it, so nobody is pushed toward Suboxone or other pharma products first. It also says clearly that a doctor and medicines like buprenorphine are a legitimate choice, and the safer one for heavy use or bad withdrawal. It makes no medical claims. Mitragynine (MIT) extracts appear as an optional bridge step (7-OH, then an MIT extract, then plain leaf), only for products with a lab report showing low 7-OH, with a note that some states limit extracts; plain leaf stays the goal.

**Why:** many people coming off 7-OH do not want pharma products, and leaf is what the community uses. But there are no human trials, and some heavy 7-OH users have needed high-dose buprenorphine, so hiding the medical route would leave them without a path and hand opponents an easy attack.

**Applies to:** `private/drafts/2026-12-08-7oh-help-explainer.md` and any page, alert, campaign or AI answer that tells people how to get off 7-OH.

**Where and when:** a public Library page that anyone searching can find, linked from the DEA 7-OH alert and the federal campaign; in states where leaf is banned it shows a clear state note instead of the leaf steps. It went live on 2026-12-12 as a Featured Library page (owner: "live now, review after", because people coming off 7-OH need it this week). A medical reviewer (a doctor or pharmacist who supports kratom access) reads it afterwards, and their changes go in.

**Not decided:** who the medical reviewer is.

## A member's details go to Groq and no other AI (2026-11-26)

**Decision (owner):** anything holding a member's name, story, letter, chat message or call transcript goes to Groq only. On the web router that means no `gemini` on `general`, `chat_moderate` or `email_stance_screen`; on the pooled router (`scripts/lib/ai-router.mjs`) a member-data call passes `only: ["groq"]`. Public material (news, bills, links, published posts) keeps the whole free pool. `tests/member-data-ai.test.ts` holds both.

**Why:** Gemini's no-billing key is an "Unpaid Service" (Google may train on what it receives and people may read it), and the live host also holds keys for several other free tiers that the Personalize button was reaching.

**Cost:** when Groq is down or out of allowance, Personalize and call summaries say so, drafting falls back to the template letter, the letter screen keeps only its pattern checks, and chat posts go unscreened.

**Don't:** add a second provider to a member-data lane without the owner's yes, and change /privacy in the same PR.

---

## Every campaign is actionable by everyone; out-of-state advocates PICK, not auto-blast (2026-06-22)

Owner policy: "all campaigns should be actionable by all users always, regardless of their state." We removed the `wrongState`/`wrongLocality` hard-block cards in `CampaignAction.tsx` and stopped gating on `campaigns.allow_non_residents` (the column stays as data but no longer gates). There is **no server-side residency check** (`logCampaignAction`/`sendCampaignViaGmail` only record an `is_non_resident` flag), so removing the client gate is sufficient. The non-obvious part is **who an out-of-state advocate emails**. For the 73 explicit-target campaigns and the 4 federal ones it's trivial (exact officials / the user's own delegation). For the 79 **role-based state** campaigns, `getUserLegislators()` returns the user's OWN reps — wrong officials for another state's bill — so `[slug]/page.tsx` now drops reps not in the campaign's state and routes the out-of-state user through `pickableStateReps` (the campaign-state officials) + the existing `StateRepPicker`. We deliberately do **NOT** auto-target an entire out-of-state legislature: a one-click Gmail blast to ~150 officials from the advocate's own account would torch their email reputation and is exactly the low-quality astroturf the anti-weaponization work guards against. In-state users are unaffected — still one-click to their two district reps. **Local campaigns** scope the same way but by locality, not just state (`getUserLegislators` matches the user's OWN city/county, so a same-state user in a different city must be filtered out and routed to the locality picker). The **wave fire path** (`waves/fire.ts`) mirrors this — out-of-area wave joiners resolve to zero targets and are skipped rather than blasted to their own wrong-state reps (waves fire unattended, so there's no interactive picker; per-user picked targets at join time is a future follow-up). `campaigns.allow_non_residents` is **no longer an action gate** — it now only controls notification reach in `notify_users_for_campaign` (whether out-of-state users get pinged about a new campaign). The server send actions now re-validate campaign membership server-side (#656, `src/modules/campaigns/scope.ts`): `logCampaignAction`/`sendCampaignViaGmail` drop any client-supplied target outside the campaign's scope, so a crafted request can't repurpose a campaign to reach arbitrary officials (legit non-resident sends — campaign-state officials — stay allowed; `legislatorInCampaignScope` mirrors this page's resolution). Don't "simplify" by auto-blasting the whole legislature, and don't re-add the residency gate.

---

## The alert→news feeder seeds REAL NEWS only, never gov/portal links (PR F)

"If it's not in /news, create it" (`scripts/feed-news-from-alerts.mjs`): alerts with a `source_url` but no linked `news_item` get a /news row seeded + linked. But the unlinked population is dominated by `bill_event` alerts whose source is a legislative/gov portal (openstates.org, *.gov, nysenate.gov, leginfo…) — those are NOT news articles (they'd extract to an empty /news page and are already covered by the bill page). So the feeder applies a `NON_NEWS_HOST` denylist (gov / legislative / bill-tracker / advocacy-org) and a clean-publisher-URL check, seeding ONLY genuine news. On the first run that was 2 of 179 unlinked (130 portal-skip, 47 google-redirect-skip). Don't "fix" the low yield by removing the denylist — seeding the 130 portal alerts is the bug, not the feature. Seeded rows set `resolved_url`=the clean URL + `policy_classified_at` + `body_has_kratom_keyword=true` so the nightly extract+summarize pipeline enriches them; existing same-URL rows are linked, not duplicated (news_items.url is unique).

---

## In-app news = publisher EMBEDS + bounded lead, never rehosting (PR E)

Owner directive: "max in-app, ZERO legal risk." The line we hold on `/news/[id]`: we surface our own AI summary + a **bounded fair-use lead** (`PARAGRAPH_CAP=10` AND `EXCERPT_CHAR_CAP=2500` in `article-content.mjs` — the char cap is the real guard; never the full body even for long-paragraph articles) + the publisher's **own** media, then link out. Media is the publisher's served players ONLY: video (YouTube/Vimeo) + audio (SoundCloud/Spotify/Apple Podcasts) as iframes, images hotlinked from the publisher CDN. We do NOT: rehost text/images, nor hotlink raw publisher `.mp3`s into our own `<audio>` (that's closer to rehosting AND would force loosening `media-src` to `https:`). Audio extraction matches embed-iframe forms ONLY (`/embed/`, `w.soundcloud.com/player/`) — bare "follow us" profile links are deliberately ignored so a station's whole show doesn't attach to an unrelated story. Each render-side iframe src is host-gated (`page.tsx` EMBED_HOSTS, `^`-anchored) on top of CSP `frame-src`. Don't "improve" this by raising the cap to full text or adding direct-`<audio>` hotlinking.

---

## The auto-campaign LEAK fix lives in SQL, not the JS script (PR C)

News-spawned campaigns were pasting raw `news.google.com` redirect URLs into legislator letters. The obvious fix — guard the URL in `scripts/auto-campaign-from-alert.mjs` — is nearly useless, because that script is only a cron *safety net*. The **primary** campaign-creation path is the Postgres trigger `auto_campaign_on_alert`, which renders the letter body in SQL via `render_template_for_alert()`. And because `resolve-news-urls.mjs` runs *daily* while `classify-news-policy.mjs` runs *hourly*, `policy_alerts.source_url` is still a raw redirect at the instant the trigger fires. So the real fix is migration `0201`: `render_template_for_alert()` itself refuses Google redirects / video embeds and falls back to the internal `/alerts/<id>` page. The JS classifier also now stores a clean URL, and the JS safety net mirrors the same guard — but the SQL render is the load-bearing one. Don't "simplify" by removing it.

---

## News-story alert dedup keys carry NO day; bill-action keys do (PR D)

`compute_policy_alert_dedupe_key` (0079) keyed news-story alerts on `news:{title}:{locality}:{day}`. The trailing day let a syndicated story re-published a day or two later evade the unique index → one story spawned many alerts (a TN ban = 13, NC under-21 = 6) and /pulse showed it repeatedly. Migration 0202 drops the day from the **news-story branch only**: a re-publish of the same headline now collides regardless of date. The `bill:{bill_id}:{day}`, `bop:`, `stale:`, `intel:`, and fallback branches KEEP the day on purpose — a bill action on two different days is two genuinely different events. Don't "consistency-fix" by re-adding the day to news or removing it from bill. Title-based dedup only collapses same-headline re-publishes; cross-headline same-event clustering is the news_items.duplicate_of layer's job, not this. Existing dups were collapsed earliest-wins by `scripts/merge-duplicate-alerts.mjs` (matches the unique index's first-insert-wins).

---

## We FILL a NULL campaign bill_id — we never reassign one (PR C)

`campaigns_one_auto_per_bill_idx` (0024) allows only one auto-campaign per bill. When a *dead* duplicate (rejected/superseded) holds a bill link an *active* campaign wants, the tempting move is to "promote" — clear the dead holder, give the link to the live one. We considered it and the owner declined (2026-06-13). The right cure for a duplicate is collapsing it through the dedup/supersede system, not churning `bill_id` in a backfill. `scripts/backfill-campaign-bill-id.mjs` therefore only fills NULLs and skips any bill already held (active or dead).

---

## Use `mailto:` not Resend for legislator emails (v1)

> **Superseded 2026-10-23 (owner).** Members now send letters from their OWN mailbox: one-click through a connected Gmail or Outlook account, or an app password for Yahoo, AOL and iCloud (`src/lib/email/user-send.ts`), or a `mailto:` link. Platform mail (signup, resets, notices) runs on the free tiers of Resend and Brevo. The reasoning below still holds for one thing: the platform never sends letters from its own domain, so letter volume never touches a platform mail quota.

**Why:** Resend is paid past 100/day. With 1,000 advocates × 2 actions/week = 8,000+/month, we'd be paying. mailto: opens the user's mail client — they hit send themselves. Slightly worse UX, but $0 + works without any sender-domain setup + the recipient sees a real human's address.

**Watch:** if conversion-on-send drops below 50%, revisit (could mean the mail-client friction is killing actions).

---

## `proxy.ts` not `middleware.ts`

Next.js 16 renamed middleware to proxy. Same purpose. AI training data still calls it middleware — don't be confused, the new file was `src/proxy.ts`.

**Update 2026-07-26:** the proxy is disabled. It was renamed `src/proxy.disabled.ts` because Netlify's adapter cannot bundle Next 16 middleware. Don't restore it without proving a Netlify build; see `STATE_OF_PLAY.md` for what it used to do and where each job went.

---

## pdf-parse v2 via CJS bridge

v2 of pdf-parse switched to a class-based ESM-incompatible API. We can't import it normally. Workaround:
```ts
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { PDFParse } = require("pdf-parse");
const parser = new PDFParse(buffer);
```
Don't try to upgrade or refactor without testing the import. v1 had `pdf(buffer)` — v2 is different.

---

## `FED` as a state code for federal

Reserved value for the `state` column on bills, campaigns, threads. Cleaner than a separate `is_federal` boolean (which would require all queries to filter both). The state-code regex (`STATE_RE`, allowing `^([A-Z]{2}|FED)$`) was first written in `proxy.ts`; the proxy is disabled now, and the live copies are in the modules and routes that validate input (e.g. `src/app/api/attribution/route.ts`, `src/modules/admin/entity-edit.ts`).

---

## Vercel cron limits → GitHub Actions for hourly jobs

Vercel Hobby plan only allows daily crons. Our `fire-waves` job needs to run hourly (so users wait ≤1h after their wave's scheduled time). Solution: hourly cron lives in `.github/workflows/cron-hourly.yml`, hits `/api/cron/fire-waves` with bearer auth. Free, reliable enough (~5 min skew during high GH load is fine).

**Don't** try to add another sub-daily cron to `vercel.json` — the deploy will fail. Add to the GitHub Actions workflow instead.

**Update 2026-10:** the site moved to Netlify on 2026-07-26 (Vercel is a paused cold spare, `vercel.json` `crons` is `[]`), and the rule got stronger: ALL scheduled work is GitHub Actions. `fire-waves` runs every 2 hours from `cron-hourly.yml`, and Supabase `pg_cron` starts the workflows on time (migration 0263) because GitHub's own scheduler dropped most runs.

---

## Partner table separate from `profiles.is_shop_owner` flag

Two distinct flows:
- **`profiles.is_shop_owner`** — a *user* self-declares as a shop owner during signup. Lightweight, no verification, just an outreach signal.
- **`partners` table** — admin-curated list of real shops that have been physically visited and recruited. Drives the printable kit + QR attribution.

Reasoning: the kit is a real-world artifact (printed materials shipped on USB) — gating on user signup would block the recruitment workflow ("I just talked to a shop owner who isn't on iKratom yet"). And we want the curated quality bar admin-controlled.

**Future link:** when we ship verified vendor accounts (see VENDOR_ACCOUNTS.md), an approved vendor *could* trigger auto-creation of a partner record. Not v1.

---

## Realtime + RLS = need to set auth manually

`@supabase/ssr`'s `createBrowserClient` doesn't auto-attach the user's JWT to the realtime WebSocket on first mount. If a table's SELECT RLS is `to authenticated`, the channel silently drops events. Fix: call `supabase.realtime.setAuth(session.access_token)` before `.channel()`.

We hit this with `chat_messages`. `forum_posts` has `to public` SELECT and works without it — that masked the bug for weeks.

---

## Realtime DELETE filtering = need REPLICA IDENTITY FULL

Default replica identity logs only the primary key on DELETE. If your realtime channel filter is on a non-PK column (e.g. `room=eq.lounge`), Supabase can't evaluate it without that column in the WAL payload — events drop silently.

Fix: `alter table T replica identity full;` for any table where realtime delete + filter is needed. We did this for `chat_messages`; INSERT was unaffected because new rows are always logged in full.

Cost: marginally bigger WAL writes on UPDATE/DELETE. Negligible at our scale.

---

## Bot blocklist in `proxy.ts`, not WAF

Vercel WAF is a paid feature. Our free substitute: a regex of declared AI crawlers + abusive scrapers checked in `proxy.ts`. Returns 403 before any Supabase work happens. Adding a UA to the blocklist is one PR — instant deploy.

**Limit:** doesn't stop bots that lie about UA. For real defense we'd need rate-limit-per-IP (we have it for some endpoints) or paid WAF. Acceptable for v1.

**Superseded 2026-07-26:** the proxy is disabled, so there is no UA blocklist in the app any more. Bot blocking is Cloudflare Bot Fight Mode plus anonymous page caching, and `robots.txt` carries the cost-control crawl blocks (see the 2026-09-17 entry below). Bot Fight Mode also challenges GitHub-runner `curl`s, so a scheduled job that calls the site needs a WAF skip rule or an origin-direct URL.

---

## VAPID keys: rotated once, currently in plain `.env.local`

The first VAPID keypair was leaked in chat (regenerated). Current keypair only lives in `.env.local` (gitignored) + the Netlify environment variables. **Don't ever paste these in chat or commit them.** Rotate again if exposure suspected.

Web Push uses asymmetric crypto: leaking the *public* key is fine (browsers expose it anyway). Leaking the *private* key means anyone could push to subscribed devices.

---

## Slugs are immutable in production

Once a slug is encoded in any user-facing artifact (printed QR codes for partners, share links for campaigns), changing it breaks every existing reference. The schema constraint allows updates, but our admin UIs deliberately don't expose slug edit fields.

Want to "rename" a partner? Create a new partner record. Old QRs keep working until they wear out.

---

## Lounge author names via SECURITY DEFINER RPC

`profiles` SELECT RLS is admin-only + self. So a regular user reading the lounge can't resolve author names directly. Fix: `get_public_profile(uuid)` and `get_public_profiles(uuid[])` — both `SECURITY DEFINER`, both whitelist only public-safe columns (no email/addr/phone).

When in doubt: prefer a SECURITY DEFINER RPC over loosening RLS.

---

## New-account chat throttle: 5 msg/min (was 2)

2/min was tripping legit new users typing 3 short messages in quick succession. 5/min still blocks stuck-key floods (cap is per-minute, not per-second) without UX hostility.

The flood regex (`/(.)\1{9,}/`) catches the actual abuse pattern (10+ same char in a row) regardless of rate.

---

## Mute history capped at 168h per event for "ban review"

If we summed raw mute durations, a single "forever" mute (5 years) would dominate every other user's history forever. Capping each event at 168h (1 week) lets the 72h ban-review threshold trip from genuinely repeat offenses (3×24h, 4×18h, etc.) — and a single forever-mute trips it on its own (168 ≥ 72), which is the intended signal.

---

## Token efficiency rules for AI contributors

- Don't re-grep the codebase to refresh context already in this session
- Use partial reads with offset/limit when only a fragment is needed
- Lean commit messages over verbose ones
- No re-exploration just to be thorough

Treat AGENTS.md as the cold-start brief. Treat this DECISIONS.md as "what we already know." Don't search for context that's already documented.

---

## AI provider routing (toolkit)

See `docs/AI_TOOLKIT.md` (the "Layered priority scale"). Short version, 2026-10: deterministic code and data first, then local Ollama for privacy-sensitive work, then the free cloud pool (Groq first; see `docs/AI_PROVIDERS.md` for which keys work), then fetch-the-page-and-read for fresh facts. Claude is the scarce last layer for judgment and verification, never bulk. The platform itself never calls a paid AI API; the router disables `claude`.

---

## Auto-merge on green for trusted classes of PRs

Owner's rule: "as long as you are only merging one at a time and we confirm it is working after, then it is no problem." Refined into trust classes:

- **Auto-merge OK** (no human gate): docs-only, scaffolding (uncalled new code), non-breaking npm audit fixes
- **Wait for human:** schema/RLS changes, behavior changes, anything user-facing that requires manual smoke-test
- **Hard stop:** anything paid, anything destructive, anything outside agreed scope

This file plus AGENTS.md is the trust contract.

---

## Campaign dedup uses THREE keyspaces, intentionally distinct

Campaign de-duplication is enforced in three places that **do not share a key format**. This is deliberate — do **not** "align" them by string-equality without owner sign-off (that's a runtime behavior change, not a cleanup). Pinned by `tests/campaign-autoapprove.test.ts` → "three-keyspace dedup relationship".

1. **DB unique index — insert-time hard gate.** `campaign_topic_key(state,title)` (migration 0107) → `STATE|kw|event`, enforced by `ux_campaigns_topic_key_live` (0108) across `pending_review | auto_active | manual`. Narrow event vocabulary; a title that doesn't parse both a keyword and an event becomes `STATE|unknown|unknown`, which the index **excludes** (the DB refuses to collapse what it can't confidently key). The trigger (`auto_campaign_on_alert`, 0183) and `auto-campaign-from-alert.mjs` catch the 23505 and **link the new alert to the canonical row** — so a DB-clustered duplicate *never becomes a second row*.

2. **Auto-approve engine — decision-time dedup.** `auto-approve-campaigns.mjs` does **not** read `topic_key` and does **not** use the broad `topicKey()`. It keys via `keysFor()` = `billKey` ⊕ `normalizedTitleKey` ⊕ `strongTopicKey` (a STRICT event set: `ban|restrict|schedul|hearing|enact|veto|repeal|ordinance|crackdown|prohibit|classif|outlaw`). Conservative on purpose: a wrong auto-supersede silently buries a real call-to-action, so it only collapses on a strong-specific event, an exact normalized title, or a bill number.

3. **Daily janitor — broad cleanup.** `cleanup-pending-campaigns.mjs` uses `topicKey()` with the BROAD `EVENT_RX` (adds `propose|introduce|vote|advance|warn|action|…`). Broadest of the three; only sweeps the pending queue, never sends anything.

**Why three keyspaces is safe (the relationship the test pins):**
- The engine's only *fuzzy* collapse (`strongTopicKey`) always lands **inside** DB-enforced space: any title that yields a strong key also yields a DB key that is *not* `…|unknown|unknown` (the keyword always parses), so the index actively enforces it. The engine never guesses a supersede in the DB's blind spot.
- The engine **covers** the DB's blind spot: for `…|unknown|unknown` titles the index ignores (incl. keyword-free bill-step alerts), the engine still dedups via exact normalized title and `billKey`. This is the intended safety-net — see the `scripts/lib/topic-key.mjs` header.
- Approve only flips `pending_review → auto_active`; both states are inside the index's `WHERE`, and `topic_key` doesn't change on the flip, so an approve can never raise a fresh 23505.

**Bill axis aligned (migration 0186).** The DB key originally had **no bill-number awareness**: two distinct same-state bills both phrased as "kratom ban" collapsed to one DB cluster at insert, even though the engine's `billKey` keeps them apart. Migration **0186** makes `campaign_topic_key()` bill-aware — bill-numbered titles now key as `bill:ST|<chamber><num>`, identical to the engine's `billKey` — so distinct bills stay distinct and every step of one bill collapses, at insert and at decision time alike. The remaining divergences (topic-token normalization `7-OH → mitragynine`; narrower DB event vocabulary; the broad janitor keyspace) are intentional and must **not** be "aligned" away.

0186 safety: it **depends on 0183** (the trigger's 23505 auto-link — keyword-free bill steps now collide at insert where they didn't before), which is already applied to prod. Its back-fill is non-destructive — non-live rows bulk-update; live rows update oldest-first and any collision keeps its old key (the existing cleanup crons / engine collapse the dup later). Pre-apply sizing: `scripts/diagnose-topic-key-0186.mjs`.

**Doc drift, corrected:** migration 0107's header claimed its keyword+event lists "match `cleanup-pending-campaigns.mjs`". They don't — the janitor's `EVENT_RX` is far broader. The 0107 comment has been corrected to point here.

## Street addresses never enter email bodies (2026-07-09)

**Decision:** `buildVars()` (`src/modules/campaigns/templates.ts`) always renders `{{street}}` as empty, and `renderTemplate()` drops placeholder-only lines that resolve empty. `profiles.street` exists **only** for Census district matching. Letters carry the constituent signal via name + city + state + zip — what legislative CRMs actually match on.

**Why:** Field report (2026-07-09): an advocate in a felony-status state deleted his street from his profile specifically to keep it out of campaign emails ("not tryin to get swatted") — which also silently broke his district auto-matching, the worse outcome. 139+ active campaign templates (the per-state trio) embedded `{{street}}` in signatures via the old wizard default. Fixing at the renderer covers every template, past and future, with no DB rewrite; legacy `{{street}}` lines collapse cleanly.

**Don't** re-add street to `TemplateVars` output or "fix" the empty street var — it's load-bearing privacy, pinned by `tests/compose-uniform.test.ts`. The AI paths (`actions-personalize.ts`, `compose/actions.ts`, `rebuttal-actions.ts`) already strip street/zip from prompts; keep it that way.

---

## Cost-control crawl blocks are re-armed past the unattended window, not just to the next reset (2026-09-17)

**Decision:** `COST_CONTROL_EXPIRES_AT` is set past the owner's 60-day-untouched requirement, rather than to the next egress reset. It was set to 2026-11-16 on 2026-09-17; it now lives in `src/lib/crawl-policy.ts` and reads **2027-01-16** (a billing-cycle boundary). `tests/robots-cost-control.test.ts` goes red **two weeks before** that date instead of only after it passes.

**Why:** the 09-08 plan was two halves — block the ~28 high-cardinality dynamic route families now, and make them CDN-cacheable so the block could be deleted for good. Only the first half was automated. The expiry fired at 2026-09-16T00:00Z, the hourly `revalidate` put the permissive robots.txt live with no deploy exactly as designed, the caching work had never shipped, and within ~36 hours egress was running ~189 MB/day against a sustainable 167 — projecting a breach on ~2026-10-11, five days before the 10-16 reset. The prior cycle with these paths open peaked at 96.3%; the one before it breached and restricted the project (2026-07-16).

The load-shedding gate cannot cover this. It sheds GitHub Actions jobs by tier, and measured traffic on this class of page is **99.97% bots** hitting live page renders. The gate has no lever on a crawl, so a date-based measure that lapses inside the unattended window has no backstop behind it.

**Don't** treat a future red from that test as a date bump. The two legitimate fixes are: ship the CDN caching (move the signed-in signup wall client-side, per the `/api/me` pattern the root layout already uses) and delete the block, or re-arm deliberately and say why in the comment. Blocking `/bills/` costs the platform its most valuable indexed content, so the caching route is the one worth paying for.

---

## Banned-state safe mode for letters (2026-10-23)

**Decision:** a member whose profile state is `banned` in `state_status` gets safe mode, on unless they turn it off (`profiles.banned_state_safe_mode`, migration 0275; NULL = not chosen yet = on, and the campaign page explains it once):
- letters to officials **outside** their state name no home: `adaptForHiddenHome()` rewords the constituent phrases and renders city/state/ZIP empty (composer and the one-click queue's template path);
- the composer flags lines that say the member uses kratom **now** (`src/lib/use-admission.ts`) and offers past-tense wording; a warning, never a block. Personalize is told to write in the past tense and its output is reworded as a backstop;
- letters to their **own** officials keep city/state.

**Why:** field report from a Louisiana member: writing hard for kratom while signing from a banned state felt unsafe, so they switched their profile to Mississippi, which made their letters to other states claim the wrong home. The state itself is not the exposure (petitioning is protected speech, and the street address was already removed on 2026-07-09); a signed, present-tense statement of using a Schedule I substance is. Our own preset example read "As a {{state}} resident who relies on kratom".

**Waves (2026-10-27):** `fireDueWaves` sends with nobody watching, so it applies the same two rules itself (`src/modules/waves/safe-mode.ts`): out-of-state officials get no home, and current-use lines are put in the past tense. A line `rewordUseAdmissions` can't fix (for example "my daily kratom use") **stops that member's copy** (`skipped`, `safe_mode_use_admission`) instead of warning, because there is no member to decide at fire time. If `state_status` can't be read, nothing fires that tick. The admin wave form and the join panel say so.

**The two letters the AI writes from scratch (2026-12-22):** the letter to a single official, council or committee (`compose/actions.ts`) and the alert response (`rebuttal-actions.ts`) follow the same two rules through `src/modules/compose/letter-safety.ts`. The AI reads the member's story with those parts already taken out, its reply is reworded, and a sentence that still says the member uses or sells kratom now, dates their use by the ban, or names their home to another state is **taken out** (see "Keep the letter personal" below). That is stricter than the composer's warning because the words are the AI's, not the member's: they can still type what they like. A letter about a national alert, or to an official whose state we don't know, counts as outside their state. The plain letters and the ready-made ones leave the home out too, and the form doesn't ask for it.

**Don't** hide city/state on letters to the member's own legislators: staff discard mail they can't tie to a district, and those legislators are the only ones who can lift the ban. **Don't** turn the warning into a block; the member decides what they sign.

## Keep the letter personal when the AI breaks a rule (2026-12-22)

**Decision (owner):** members should not end up with the plain letter more often than not because the AI broke a rule. The letter has to show who is writing and why they care. So in all three AI letters (Personalize, one official or council, alert response) a rule break costs **the sentence, not the letter** (`src/modules/compose/letter-repair.ts`):
1. the first bad sentence about the member is swapped for one or two sentences from their own story (or what they picked on their profile), and any other bad sentence is dropped;
2. the whole letter is checked again. If it is too short, lost its request, or still breaks a rule, the plain letter goes out with the member's own words in it. Personalize keeps the member's letter as it was;
3. there is never a second AI call.

**Why:** in the first live check 3 of 5 drafts were thrown away, each for one or two sentences. Groq allows about 100 calls a day for the whole site, so asking again isn't an option.

**Don't** borrow a sentence with a health claim or a private trouble (pain, recovery, arrests) in it: `ownWords()` skips those, because the member didn't choose to put them in this letter. **Don't** add borrowed words to the letter that opens before anyone presses the AI button.

## State-news pushes: one per story, one per state per day (2026-10-23)

**Decision:** `scripts/push-state-news.mjs` skips an item that is the same story (`scripts/lib/story-dedupe.mjs`, shared with the email digest) as one the state was pushed in the last 72h, caps each state at one news push per 20h, and skips headlines that name other states but not this one. Skipped items are stamped `auto_pushed_count = 0` and still reach the digest and /news.

**Why:** each outlet was its own push. Louisiana got 6 pushes about the Ole Miss deaths on 2026-09-23; a member read the stream as the same news on repeat. Replaying the 45 days to 2026-10-23: 47 pushes would have been 29.

## Send record: which compose paths BCC the copy (2026-10-27)

**Decision:** every path that opens the member's own mail program BCCs `r-<nonce>@ikratom.org` (B9, migration 0276) behind the visible notice and opt-out: `CampaignAction`, `ComposeModal`, `GroupComposeModal` and the alerts `DraftResponsePanel`. The nonce is minted at click time and stored on the logged `campaign_actions` row (`record_nonce`).
- **One row, one nonce.** The two modals log a single row per letter, so later clicks reuse its nonce (`nonceForClick`); a fresh one would BCC an address no row holds and the ingest drops it. `DraftResponsePanel` logs every click, so each click mints its own.
- **No BCC where it can't work:** the contact-form/website flow (a web form has no BCC), a signed-out visitor (no logged click to match), and `DraftResponsePanel`'s Copy (mostly pasted into an agency portal).
- Every letter still goes through the uniform composer and ends with the "Sent via iKratom" footer.

## News stories belong to every state they are about (2026-10-29)

**Decision:** `news_items.mentioned_states` (migration 0301) lists the other states a story names in its headline or in 3+ body paragraphs (`newsStatesMentioned` in `scripts/lib/news-state.mjs`, the same paragraph counter that re-files a misfiled story). Every per-state list (state hub, /news filter, Pulse, Brief, forum) shows it under each of those states (`src/lib/news-state-filter.ts`), the article links each state's hub, and `push-state-news.mjs` notifies each of those states' members (`newsPushStates`), with the 72h same-story check and the one-push-a-day cap applied per state. A story naming more than 4 states is national: only its home state is pushed, and the daily national digest, which leaves out what a member was already pushed, carries it to everyone first.
- **Members' settings decide delivery, not this code.** Each push is a `notifications` row: `notify_news` off drops it, the email digest carries `state_news` under "Your state", and quiet hours and digest cadence hold the web push.

**Why:** the owner, 2026-10-29: a story re-filed under its real state should still link and notify the states it discusses (a Mississippi story about Louisiana's ban reaches Louisiana members).

## What's-new pushes are manual; the weekly draft goes to the database (2026-11-05)

**Decision:** no workflow pushes a What's New note. `weekly-patch-digest-broadcast` is gone from `cron-weekly.yml`, and `auto-weekly-update.yml` writes a `patch_notes` draft instead of opening a file PR. A push is `scripts/broadcast-whats-new.mjs`, run by hand with `--dry-run` first, after the owner's yes.
- **Database notes do not auto-push either.** Publishing puts a note on the page and nothing more. Making Publish send would turn one click into a mass send, and that needs the owner's say-so.
- **`broadcast_whats_new` is not a monitored cron.** It left the pager registry, `cron-expectations.ts` and the `/admin/automation` catalog, because a quiet month is normal. The script still writes its `scraper_runs` row as a record of each push.
- **New members get no back-issue.** Someone who joins after a note went out sees it at `/whats-new`, not as a push.

**Why:** the Sunday job read only files, so after notes moved to the database it kept sending the 2026-10-08 note to each new member, while the weekly workflow said pushes were never automated. A merged weekly file also cost a 15-credit build.
## What's New is user-facing only (2026-11-06)

**Decision:** `/whats-new` carries only changes a member can see. Internal, infrastructure and security work never goes on it, not even as a generic "security improvements" line.

- **The back-catalogue was cleaned.** 23 notes with nothing a member could see were removed, and their URLs now return 404. 19 notes of raw commit subjects were rewritten in plain words, and 11 were trimmed. Commit links, PR numbers, commit counts and "Under the hood" sections are gone, and so is the page's promise to link every change to its commit.
- **Publish checks the words.** `/admin/whats-new` refuses a note with a blocked term, and refuses an edit that would put one into a live note. A draft can hold anything while it is being curated. CI holds the file notes to the same list in `scripts/lib/changelog-safety.mjs`.
- **Drafts start closer.** The generator lists only `feat:` and `fix:` commits that pass the list, with no links and no catch-all line. A day with nothing member-facing gets no draft.
- **Corrections stay.** The 2026-08-28 correction is still up: it tells readers what we got wrong, so it is user-facing.

**Why:** the owner's call, 2026-11-06. The generated notes put raw commit subjects in front of the public.

**Limits:** this cleans the site, not GitHub. The repository is public, so commit subjects stay visible there. A direct database write skips the check, so run the list over anything written that way.

## "Session ended" is a label over the status, not a new status (2026-11-06)

**Decision:** `bills.status` stays as synced. `session_sine_die` is shown as "Session ended" over an open status only, and it never touches a terminal one. `status` keeps the last real stage the bill reached, and "dead" is still never inferred from a calendar (#1129).

- **Who gets the flag.** `sessionFlag()` in `scripts/lib/review-dates.mjs`. City and county rows get none. A bill waiting on the governor gets none, and isn't retired. A row whose last action falls outside its matched session gets none, because that means it carries another bill's data. An open bill whose last action is its outcome, or an adopted one-chamber resolution, gets none.
- **Illinois is named in code.** LegiScan marks the General Assembly adjourned after spring, but it passes bills in veto and lame-duck sessions until January, and LegiScan's own history shows Senate action on 2026-07-02. One named state is cheaper than a calendar feed, and it is the only state where we have seen this. New York's term also runs to December 31, but the last floor action in our data is June, so its flag stands. The owner can overrule that.
- **Congress is worked out from its number.** LegiScan's session list has no federal rows.
- **Companions keep the flag.** Their session did end, and #1129 already chose not to count one law twice. The bill page says the companion moved ahead, so nobody reads it as a defeat.
- **The cron writes both directions, on inactive rows too.** It used to set the flag only on active rows and never clear it, so a wrong flag stayed forever and a bill retired another way never got one. Terminal rows are left alone, except city and county rows.

**Why:** PJ noticed Georgia HB 968 still reading "introduced" after its term ended. The audit that followed found the flag wrong on 33 of the 216 open rows, including a New York bill both chambers had passed.


## Who can change a forum post (2026-11-06)

**Decision:** members edit or delete their own posts. Leaders hide posts but never rewrite them. Only an admin or the owner can change someone else's words, and the post then reads "edited by a moderator". Two admins can't act on each other. The rules live in `forumRights()` (`src/lib/forum-permissions.ts`).

- **Hiding is reversible, rewriting isn't obvious.** Putting words in a member's mouth is the worst thing a moderator can do, so the power sits high and it shows on the post.
- **Every change keeps the old wording.** `forum_edits` holds it, and the database refuses forum text changes from anything but the service role, moderators included. A moderator can't quietly skip the log.
- **A member can delete in a locked thread but not edit.** Taking your own words down is a privacy right. Rewriting a thread someone locked isn't.
- **Reports hide at three, from accounts a week old.** Same rule as 0307, so a burst of new accounts can't silence anyone.

**Why:** the owner, 2026-11-06: "acknowledge the different permissions and roles", after PJ found no edit or delete button and warned about false posts and spam.

## Old bot threads are hidden, not deleted (2026-11-06)

**Decision:** bill threads are never deleted automatically. No action in 180 days puts a banner on the thread. A bill thread with member replies that's been quiet for 90 days is listed at `/admin/forum` for a moderator. 374 old bot threads with no replies stay in the table, off the forum lists, because bill pages still link to them.

**Why:** PJ asked for a cutoff, with threads that drew real conversation going to manual review. Deleting needs the owner's yes, and nothing is lost by hiding them.

## A session label must fit the bill the sync fetched (2026-11-08)

**Decision:** the LegiScan sync merges a fetched bill only when some reading of the row's session label fits that bill's session: its LegiScan session id, its assembly number, or its years. A two-year reading is exact. A one-year reading may be a year off. A label with no reading never blocks.

- **Exact for a biennium.** Bills die when the biennium ends, so the 103rd GA (2023-24) is never the 104th (2025-26). The old guard allowed a year either side and let them through.
- **Loose for one year.** OpenStates names Oklahoma's legislature by its end year (HB 1784, enacted 2021, is "2022"). Virginia relabels a continued bill with the next year, and an annual LegiScan session can hold a carried-over bill. All three are the same bill.
- **An assembly number is exact,** even for its one-year special session. Widening "108th Legislature 1st Special Session" (2024) would let the 109th's 2025 bills through.

**Why:** 12 Illinois rows, NE LB 972 and TN HB 861 showed unrelated newer bills. Run on today's 120 live rows, the rule blocks exactly the two live ones and nothing else.

## Leader campaigns always go to review; the owner's tag reads Admin (2026-11-17)

**Decision:** a campaign written by anyone without `approve_campaigns` (leaders included) is saved inactive and `pending_review`, with the AI screen's verdict attached for the reviewer. Admins and the owner skip review. On public surfaces the owner's role tag reads **Admin**, not Owner.

- **Review for every leader campaign.** The AI screen is a free model and can be wrong both ways, and a campaign sends letters to real officials in members' names. A human look costs an admin one click.
- **Owner shows as Admin.** One account holds every key. Labelling it publicly makes it the obvious target for phishing and pressure, and members gain nothing from knowing which admin it is. `publicRole()` maps owner to "admin".

**Why:** the owner asked for roles to be current and visible (2026-11-17). Leaders couldn't save a campaign at all from #847 until this fix, so there was no live behaviour to preserve.

## Leader promotion waits for verification; the owner invites instead (2026-11-17)

**Decision:** `verifyUserForPromotion` refuses a leader who lacks a confirmed email, 48 hours of account age or a full mailing address. Two-step sign-in is recommended, not required: it stays on the checklist, marked optional. Any admin-level gate passes `requireMfa`. The refusal now lists what's missing, and the owner can send an invite. The role turns on by itself once the member is verified, without the owner checking back.

**Why:** a promotion for a member who hadn't set up 2FA or their address was refused with a one-line error the owner missed. An invite keeps the bar and removes the follow-up. The same day the owner dropped 2FA from the bar ("turn off the 2fa requirement for leaders"): email, address and account age still keep throwaway accounts out, and admins keep 2FA.

## The audit gate allows an advisory only when no fix exists, and only until a date (2026-11-18)

**Decision:** CI's required "npm audit (high+)" job runs `scripts/ci-audit-gate.mjs`. It still fails on any high or critical advisory in production dependencies, except those in a short list (`scripts/lib/audit-gate.mjs`). Each entry is a single GHSA with a reason and an expiry no more than 90 days out. When an entry expires, the gate goes red again: drop the entry if a patch has shipped, otherwise re-check it and extend.

**Why:** GHSA-fc5q-39xc-vjpf (picomatch ReDoS) flags every release up to 4.0.7 and has no patched version. Plain `npm audit --audit-level=high` has no way to say "this one, until a fix exists", so the required check was red on every PR. In production it is reached only through rollup plugins that glob our own file paths, never member input. The other choice was an admin merge on every PR, which teaches everyone to ignore the gate.

## A What's New note's numbers are tiles in their own table (2026-11-17)

**Decision:** the scoreboard figures of a note ("votes on record", "officials added" ...) live in `patch_note_figures`, one row per tile with a key, a number, a label and a line of small print. Not as columns on `patch_notes`.

- **Each note has different numbers.** Columns would fix the set forever, or grow a column for every figure anyone ever wanted, most of them empty.
- **A row is what the owner edits.** The tile's label and small print are copy, and he changes them at `/admin/whats-new` next to the items. Still flat and CSV-exportable.
- **Two tiles are never stored.** "Changes you can see" and "started with a member report" are counted from `patch_note_items`, so they can't disagree with the ledger under them.
- **Internal numbers stay off.** Update-run counts and "files changed, lines written, including the ones not listed" were in the mockup and are not tiles: the owner's 2026-11-06 rule bars even a generic line about internal work.

**Why:** the owner picked the scoreboard + ledger layout on 2026-11-17 after feeling the notes undersold the work.

## The crawl lift is a staged switch, not a date (2026-11-24)

**Decision:** robots.txt and sitemap.xml read `site_config.crawl_stage` (0 to 3, migration 0332) instead of lifting every cost-controlled family on a code date. Stage 0 is the old fully blocked list and is the default; anything unreadable is also 0. Stage 1 opens `/research/` and `/bills/`, stage 2 adds `/legislators/` and `/briefings/`, stage 3 adds `/library/` and `/topics/`. `/forum /coalitions /profile /i /partners /meetings /alerts /campaigns /intel /academy` never open (`NEVER_LIFTED_PATHS`). `COST_CONTROL_EXPIRES_AT` is gone; `CRAWL_POLICY_REVIEW_BY` (2027-01-16) is a review date that turns a test red two weeks before it and lifts nothing. Only a human raises the stage (`scripts/crawl-stage.mjs`, which refuses at 80% of credits or blind). The hourly `crawl_brake` job lowers it to 0 at 90% of credits or a spike. `private/scripts/cf-bot-brake.mjs` is the immediate Cloudflare lever.

**Why:** the 2026-09-17 decision above kept the date lift and moved it out. Re-reading it on 2026-11-24, during a competitor audit (KratomIndex shows for its own name; we show for nothing because our own robots.txt blocks every deep page), three things were wrong with a date. It lifts families that should never lift: member content cannot be pulled back out of a search index, and alerts and campaigns are thousands of thin pages that expire. It lifts all at once, with no way to watch a smaller step first. And it has no brake: Googlebot and Bingbot are Cloudflare verified bots that skip the crawl shield and the per-IP rate limit, and they cache robots.txt for about a day, so undoing a lift by code costs a 15-credit build plus a day. Credits were 753 of 1,000 on 11-24, with a signup fix not yet serving.

**Don't:** raise the stage before the 12-05 reset and the build that carries the signup fix, or without running `scripts/crawl-lift-check.mjs` first. Don't add a family to the staged list without checking it renders without per-viewer reads. Don't treat the review-date test going red as a date bump: re-read docs/RUNBOOK_crawl_lift.md and decide the stage. Runbook: `docs/RUNBOOK_crawl_lift.md`.

## Lounge controls: a fixed menu, not a free-for-all (2026-11-26)

**Decision:** B8 phase 1 gives members four color themes plus high contrast (no color picker), five text sizes, one easy-read font (Atkinson Hyperlegible via `next/font`, preload off), six quick reactions (a DB CHECK, not any emoji), `**bold**` / `*italic*` parsed into React elements (no HTML, no markdown library), and a hand-picked emoji set in six groups (no emoji package). Phones and tablets (under 1024px, where the tab bar shows) get a three-height bottom sheet instead of a draggable window. "Keep chat open when I change pages" defaults OFF: with it off, changing page closes the chat. Reads (history, reactions, prefs) go straight to Supabase under RLS; only writes go through server actions with a rate limit.

**Why:** many members are older and on phones, so every choice is a big plainly-labelled button, and the shortlists were checked for contrast. Fixed lists can't be abused (no hidden-text colors, no slur emoji reactions) and need no new dependency. The default-off toggle means the label tells the truth either way; before, the chat stayed open on some page changes and closed on full reloads. Reading straight from Supabase means opening the chat wakes no Netlify function.

**Don't:** add a free color picker or arbitrary-emoji reactions without a moderation story. Don't render chat bodies through `dangerouslySetInnerHTML` (a test scans `src/modules/chat`). Don't keep the realtime channel open while the panel is closed: free Supabase allows 200 sockets.

## 2FA step-up is caught once, under every action (2026-12-04)

**Decision:** the browser wraps `window.fetch` once (`src/components/auth/mfa-action-interceptor.ts`). A server-action reply whose returned error starts with `MFA_REQUIRED_PREFIX` is held, the code pop-up opens, and on a good code the SAME request is sent again and its reply handed to the button; then the page refreshes. The pop-up checks the code at `POST /api/auth/mfa/step-up`, not a server action. "Remember this device" stays 30 days (owner, same day) and counts at the admin and leader gates, not only at sign-in.

**Why:** the owner asked for an in-page pop-up "site wide" on 2026-05-16; six months later 3 of ~180 gated actions had it and the forum Approve button still said "Visit /login/mfa". Per-button wiring rots, so the fix sits under all of them. The verify can't be a server action because Next.js queues server actions one at a time: a verify sent while the refused action is held would wait forever. Replay is safe because a refusal returns at the gate, before anything changes; a reply that revalidated or redirected is never treated as a refusal. A remembered device that still demanded a code for every admin click was the reported bug, so trust now counts, but only while the person still has a verified factor (removing the last one forgets every remembered device).

**Don't:** hand-wire `wasMfaRequired` + `requireMfa` in a component again (it would open the pop-up twice). Don't spell the prefix anywhere but `src/lib/mfa-error.ts` (a test scans `src/`). Don't make the step-up check a server action. Don't return a gate refusal AFTER a write, or the replay repeats the write.

## Patch notes are for members with 2-step sign-in (2026-12-04)

**Decision:** `/whats-new` and every `/whats-new/<slug>` ("show our work") need a signed-in member who has cleared 2FA. A remembered device (30 days) and the one-hour code cookie count, the same as at sign-in. A member without a factor is asked to turn it on; one with a factor who hasn't entered it is asked for the code. Both pages are dynamic, check access before reading a note, and carry the same generic noindex metadata for every slug. The weekly note goes out once its features are live.

**Why:** the owner sees required 2FA as one of the strongest tools against members who want to abuse the platform, and the patch notes are a reason to turn it on. On 2026-12-04, 6 of 72 accounts had a factor, and 3 of the 22 who signed in during the previous 30 days. Most members will see the "turn on 2-step sign-in" screen until they enroll.

**Don't:** put the pages back on ISR or add `generateMetadata` (a cached render or a title in metadata gives the note to readers without access). The Cloudflare HTML rule may keep `/whats-new`: it bypasses every request with the auth cookie, so it only ever caches the anonymous "sign in" screen. A guard test scans both pages (`tests/patch-notes-2fa-gate.test.ts`).

## One "already sent" rule, by rounds (2026-12-08)

**Decision:** a member's letter to an official locks that official, for that campaign, until the official's email changes, a campaign admin or leader starts a new round (`campaigns.round_started_at`, migration 0347), 60 days pass, or the campaign's bill records a new action once the send is a week old. One-off sends, one-click batches and the "already sent" badges all use `lockedTargets()` in `src/modules/campaigns/resend-cooldown.ts`.

**Why:** PJ's round 5 asked for a second round on a stalled bill and for a federal campaign everyone can send again. Before this, a one-off send locked for 7 days and a batch send locked forever, so after a week the page offered officials the batch then refused. The owner's recommendation was "after 60 days, or as soon as the bill moves", so one-off sends now wait 60 days too unless the bill moves or a new round starts. The week floor under the bill rule stops a bill that moves daily in session from turning a campaign into a daily mailing.

**Don't:** add a second lock in one send path. A brand-new campaign is never blocked by sends on older campaigns: every lock is per `campaign_id`.

## Business rules live in scripts/lib (2026-12-08)

**Decision:** a rule both the site and the cron scripts need (bill status, campaign expiry, state names, kratom stance, committee names) lives once, as plain JavaScript with JSDoc types, in `scripts/lib/<rule>.mjs`. The site imports it through a typed re-export in `src/lib` (`src/lib/bill-status.ts` re-exports `isTerminalStatus` from `scripts/lib/bill-status.mjs`). A rule only the site uses stays in `src/lib/*.ts` (`voteDirection` in `src/lib/vote-tally.ts`). Rule modules stay pure: no server-only imports and no database client, so tests load them directly. `tests/rule-ratchet.test.ts` fails when a centralized rule grows an inline copy, and when more `page.tsx` files call `.from()` themselves.

**Why:** the 2026-12-08 health check found fixes at 50-60% of merges, mostly data accuracy, and traced several to copies: the "voted to restrict" rule sat in four files with the same bug (#1252), and the LegiScan status-code map in three. The API sync's map was corrected on 2026-07-16; the datasets sync and the daily discrepancy resolver kept reading code 6 (Failed) as "enacted" until this fix. `.mjs` scripts run under plain Node and can't import `.ts`, while `tsconfig` has `allowJs`, so `.mjs` is the one format both sides can load. Campaign expiry (`scripts/lib/dated-expiry.mjs`, #1253) was already built this way.

**Don't:** paste a rule into a page or a script to avoid an import. Add the rule's old pattern to `RETIRED` in `tests/rule-ratchet.test.ts` when you centralize one. Don't raise `PAGE_DB_BASELINE`; put the read in `src/lib` or `src/modules`.

## How long a campaign stays open (2026-12-12)

**Decision:** "Keep open forever" (`is_standing`) and a campaign on a live state or federal bill have no timer; the bill's own janitors close the second. A campaign about a dated event closes when the event is over. Every other campaign closes at its end date, 90 days after it starts. Letters sent in the last 30 days move that date out 30 days at a time, to at most 180 days after the start. An end date a person sets on the edit form is the end: never moved, never capped. The rule is `rotatingEndDecision` in `scripts/lib/dated-expiry.mjs`, applied daily by `expire-rotating-campaigns.mjs` Pass 2, and the edit form says in one line which case a campaign is in.

**Why:** the owner asked for a clear rule after finding a Pennsylvania campaign about an August story still running in December. The old rule retired a news campaign only when it was 90 days old AND had no letters for 60 days, so a trickle of sends kept it open with no limit. Recent letters still earn a busy campaign more time, but no longer forever.

**Don't:** extend by a free date. The janitor's dates sit on the 90/120/150/180-day ladder because that is how `isShelfStamp` tells its own dates from a person's or an event's; a date off the ladder is treated as set by hand. Saving the edit form without touching End date leaves `ends_at` alone (`readEndDate`), so an edit never turns a timer into a fixed date.

## What counts as a "recent win" (2026-12-12, PJ round 6)

**Decision:** the Recent wins strip (home, /campaigns) and `/wins` list only outcomes that a source records: a local ban voted down (no later ban in the same place), a local body adopting rules in place of a proposed ban, a state bill that would have banned the natural leaf and died or was vetoed, and a bill classified `pro` that became law. Each line says what happened ("Ban bill did not pass", "Became law") with its source link. The rules are `src/lib/recent-wins.ts`, a site-only rule.

**Why:** `local_vote_outcomes.outcome='passed'` is the measure passing, which for a ban is a loss, so a measure's kind is now stored (`measure_kind`, migration 0352). "Instead of a ban" (`instead_of_ban`) is set by hand from sources and never read from a headline, because a regulation passing says nothing about whether a ban was ever on the table. Tabled votes are left out: Spokane deferred, then banned. Only the natural-leaf axis counts, since the community splits on synthetic 7-OH (stance-neutral tracker, 2026-07-11). Bills stored `active=false` still count, because that is how a bill that died with its session is kept; hidden news stubs (`verification_status='unverified'` or the stub mark) do not. Dead never beats terminal: a twin row that is law or vetoed, or that moved later, cancels a "did not pass" line.

**Don't:** frame a passed local ban as anything but a passed ban, label officials, or list a win without a link a reader can open (legislature API and data-file URLs fall back to Open States).

## Tags never become a member search (2026-12-24)

**Decision (owner):** members can tag people, their own groups and forum posts everywhere, and the owner alone can tag everyone, the leaders or the admins.

**How the privacy line holds:** suggestions are only names already on the page, or a group's own members inside that group. A name nobody has gets at most one near-identical public name back (`closest_member_handle`, one or two letters off), rate limited, so the hint can't be used to list members. The box doesn't mention blocks: it would tell the writer about them.

**Crowd words are never highlighted.** `@everyone` looks the same whoever writes it, so the page doesn't mark which account is the owner's.

**A group tag is written `@group/slug`,** with a slash, because a username can't hold one. A private group is offered only inside itself, and a tag for a group you can't see reads the same as one that doesn't exist.

**Don't:** add an "all members" lookup to the suggestion list, or push a tag alert outside `notifyTags()`.
