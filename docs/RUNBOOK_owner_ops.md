# Owner ops runbook — running iKratom with zero developer access

This is the "if we lose access to Claude (or any developer) tomorrow" document.
The platform is built to run itself; this page tells you, the owner, how to
operate, diagnose, and fix it **from inside the site**, with nothing but a
browser (or the desktop app) and your admin login.

---

## 1. Your command center

Everything below lives under **`/admin`** (sign in as owner/admin first).

| Surface | What it's for |
|---|---|
| **✅ `/admin/checklist` — Daily checklist + manual** | **Start here.** The guided 5-minute morning routine — each step shows its LIVE status (cron flow, failed runs, brief delivery, every review queue, abuse, emergency flags), the tool to open, and what to do when it's red. The full operator manual (every tool: what it does + when to use it) lives on the same page. This runbook is the out-of-site copy. |
| **🧭 `/admin/ai-editor` — AI Editor-in-Chief** | Your daily driver. A free in-house AI you chat with. It reads live site status, **looks things up itself** (bills, campaigns, officials, review queues, cron health, recent errors), diagnoses problems, and **proposes actions you confirm with one click** — run a sync, approve/reject a pending campaign or alert, auto-resolve a whole queue, fix a wrong field. Nothing runs without your click; everything is audit-logged. |
| **🛡 `/admin/moderation`** | The unified review hub. One-click **Auto-resolve** clears the campaign + intel queues (dedup → supersede, junk → reject, verified-real → approve). A nightly cron does the same with zero clicks. Campaign drafts marked **🔗 link box · needs a person** are skipped by both, and by the campaign auto-approver: only a person publishes those. New public groups wait here too, under **Groups waiting to be listed**: only a person approves those, so check it when you get the notice. |
| **🛠 `/admin/master-edit`** | Spreadsheet-style editor over bills, campaigns, officials, alerts, and states. Search → edit whitelisted fields inline → review the exact before→after diff → apply (audited). Use it for anything the AI editor proposes that you'd rather do by hand, or for batch fixes. |
| **📊 `/admin/intel-health`** | Pipeline observability — per-source freshness + recent failures. Green = the blood is flowing. |
| **🧪 `/admin/data-quality`** | Known data-integrity issues across bills/alerts/news, trending to zero. |
| **📮 `/admin/user-errors`** | User-reported errors. An auto-fix classifier handles user-side issues silently; real patterns bubble up here. |
| **🤖 `/admin/ai-control`** | Live status of the free AI providers (Ollama / Gemini / Groq) + quotas. |
| **📜 `/admin/audit`** | Every sensitive action ever taken (by you, by admins, by the AI editor's confirmed actions). |
| **🕹 `/admin/console`** | Manual triggers + raw SQL. **Run-any-cron:** the "Run any pipeline (GitHub Actions)" panel fires every automation — hourly/daily/nightly/weekly, local-reps, news backfill, portraits, topic classify — on GitHub's cloud runners, no GitHub login needed. (The AI editor can run these for you too: "run the daily cron".) Raw SQL is owner-only; prefer the surfaces above. |

## 2. The desktop program

**The iKratom desktop app is your dedicated PC program.** It's a native
Windows window around the live site — same login, same admin panel, zero
maintenance (it always shows the latest deploy; there is nothing to update).

- Install: the **`/install`** page on the site → "Windows app" (or the PWA
  "Install" button — identical result, and the PWA gets desktop push).
- Open it → sign in → go to `/admin`. That's the command center, as a local app.
- Everything in this runbook works identically in the app, a browser, or your phone.

Why we didn't build a separate local editor program: a standalone app with its
own database access would need its own copies of the security rules, its own
updates, and its own secrets on your PC. Putting the full ops capability
**inside the site** means one security model (RLS + audit + MFA), one deploy,
usable from any device — and the desktop app wraps it natively for free.

## 3. The forever-free guarantee

- **AI:** every AI feature routes through the free chain (the site: Groq,
  Gemini, Ollama; the scheduled jobs: a larger pool of Groq, Gemini, Mistral,
  NVIDIA, Cloudflare and OpenRouter free models). If one provider
  dies or rate-limits, the router falls through to the next automatically.
  Paid AI is disabled by platform policy — nothing on the site can silently
  start costing money.
- **Hosting:** Netlify (1000 credits/month, behind Cloudflare) + Supabase free
  tier + GitHub Actions (free for public repos). Only `session_prep` and
  `bill_embeddings` still need your box.
- **Email:** members send letters from their OWN mailbox — one click through a connected Gmail, Outlook, or Yahoo/AOL/iCloud app password, or a `mailto:` link — so letters never cost us. Platform mail (signup, resets, notices) runs on the free tiers of Resend and Brevo.
- If a free tier ever shrinks: the site keeps running; the affected feature
  degrades (slower AI, staler data) rather than breaking. `/admin/ai-control`
  and `/admin/intel-health` show you which leg is limping.

## 4. Self-healing (what runs without you)

- **Every 2 hours (GitHub Actions, started on time by Supabase pg_cron):**
  news intake → enrich → actions → watchdog.
- **Daily (GitHub Actions):** bill/legislator syncs,
  state briefings, campaign generation + cleanup janitors, queue clearing,
  staleness self-checks.
- **Weekly:** portraits, elections, topic classification, and the self-review
  posted to GitHub issue #929.
- Every job writes telemetry (`scraper_runs`); a staleness checker pages you
  (push notification) when a source goes quiet. The moderation queues drain
  themselves nightly; the AI editor and `/admin/moderation` are your manual
  override.

## 5. Common situations → what to do

| Symptom | Fix (no developer needed) |
|---|---|
| Data looks stale (bills/news/briefings) | Ask the AI editor "what's stale?" → confirm its `trigger_cron` proposal. Or `/admin/console` → run the sync. |
| A forum post is wrong or spam | `/admin/forum`. Reported posts appear there even while they're still visible. Remove hides the post. On the thread itself, an admin can edit a post, and it then reads "edited by a moderator". Pin and lock are on the thread too. |
| Someone edited a post and you want the old words | `/admin/forum` → Recent edits keeps the wording from before each edit or delete. |
| An old bill thread is cluttering a state | `/admin/forum` → Old bill threads lists bill threads with member replies that have been quiet for 90 days. Leave one to keep it, or remove it. Nothing goes on its own. |
| Review queue piling up | `/admin/moderation` → Auto-resolve (or ask the AI editor to do it). |
| A member shared a link with the **Share it** box | It lands in `/admin/intel-queue` as a pending tip with a blue 🔗 line: what the free AI made of it. Open the link, check it, then Approve + publish or Reject. A link already on the site never reaches the queue; the member is shown the existing page. If the link is about a state bill that restricts kratom and is still moving, a campaign draft also waits at `/admin/campaigns/pending`, marked "🔗 link box · needs a person". Check the bill is still alive, read the letter, then approve or reject it yourself. A tip may also say **the member asks for a letter campaign**, and show a note and how many members shared the same link. Whatever you decide, the member and everyone who shared it get one notice. |
| You want to change what's on **/videos** | Open **`/admin/videos`**. Videos members shared wait at the top: **Approve**, **Approve + follow channel** (its new uploads then arrive on their own), or **Reject**; the member is told either way. Below, mark up to six videos **Featured**, fix a topic, or hide one. Under **Podcasts**, press **Follow** on a show from the Apple Podcasts list or one a member suggested; its episodes appear with the next sync. The Apple list is search results, so skip shop ads. |
| You want to know if Share it is working | Open **`/admin/link-box`** (linked from the intel queue as "Share it health"). It shows the self-check (✓/✗), how many times each answer came up in 7 and 30 days, campaign requests on live alerts, and the last errors. A daily job fixes what it can (missed notices, old log rows) and sends you one notice if something is still wrong. |
| A leader or admin asks how to add news or a campaign | Send them `/how-it-works/for-leaders/walkthrough`: three short tick-as-you-go checklists (share a link, write a campaign, review the queues), with the Share it box built in. The admin campaign and intel screens show a "New here?" box on first visit that points to it, then a small "Step-by-step help" link. |
| A bill shows the wrong status | AI editor: "look up <bill> — is its status right?" → confirm the fix. Or `/admin/master-edit` → Bills → edit `status`. |
| Wrong contact info on an official | `/admin/master-edit` → Officials, or ask the AI editor. |
| **Address reports (N)** on `/admin` | A member says an official's auto-reply asks to be written at another address. Open **`/admin/address-reports`**, check the official's own site, then **Apply** (the new address is saved, and syncs never put the old one back) or **Dismiss**. Nothing changes on its own. |
| A campaign should go out again to members who already wrote | `/admin/campaigns/<id>/edit` → **Start a new round**. Everyone can send again right away. Without it, a member can write the same official again after 60 days, or once the bill moves. |
| A user reports something broken | `/admin/user-errors` — most user-side issues auto-classify; real bugs need a coding session (see §6). |
| You want to answer a feedback report | `/admin/feedback` → type under the report → Send reply ("Mark resolved" is ticked for open ones). A signed-in member reads it in their notifications and on `/feedback`; an anonymous sender gets one email from the team, and their reply lands at support@. Each report shows its reply thread and whether each reply was delivered. A report sent without signing in and without an email address can't be answered. |
| A cron source shows ERROR for days | AI editor: "show recent errors" — if it's an external site being down, it self-retries; if it persists >3 days, note it for a coding session. |
| Site is being abused / emergency | `/admin` → emergency controls (read-only mode / kill switches gate the automation too). |

## 6. What still needs a coding session

Code changes, database migrations, new features, dependency updates. The AI
editor will tell you when something crosses that line — it's honest about not
being able to edit code (free models can't do that safely).

When you get developer access (any capable AI coding tool or human):
1. Point them at **`AGENTS.md`** (repo root) — the cold-start brief.
2. Then **`STATE_OF_PLAY.md`** (repo root), and on your own machine
   `private/PLAN_OF_ACTION.md` (what's in flight) + `private/OWNER_TODO.md`
   (your one to-do list).
3. House rules: one focused PR, `npm run verify`, squash-merge, migrations via
   `npm run db:push`.

## 7. Keys that keep the lights on

Names only (values live in the Netlify env, GitHub Actions secrets, and `.env.local`
on your box — never in this repo): Supabase URL/keys, `CRON_SECRET`,
`LEGISCAN_API_KEY`, `OPENSTATES_API_KEY`, Groq/Gemini/etc. free AI keys, VAPID
push keys, Google/Discord OAuth ids. If one is revoked/expired, the matching
feature degrades and `/admin/intel-health` or `/admin/ai-control` shows it.
Rotating a key = update it in Netlify (site) and GitHub secrets (crons). The
site picks up a Netlify env change only on its next build; crons pick up a
secret on their next run.
