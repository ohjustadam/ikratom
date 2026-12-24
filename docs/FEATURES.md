# Feature notes

How each feature works and why. Moved word for word from `STATE_OF_PLAY.md` on 2026-12-08; add new feature notes here. Durable platform facts (hosting, money, what bites) stay in `STATE_OF_PLAY.md`.

## State intel: every state watched like Oklahoma (2026-10-23/24)

- **Agency watch, every state + DC.** Each state's health department and
  attorney-general newsrooms and its state register / notice-of-intent page
  are `bop_sources`, verified from GitHub's IPs by
  `scripts/register-state-intel-sources.mjs` (candidates in
  `scripts/data/state-intel-sources.json`; run `intel-sources-verify.yml`).
  Only official .gov / state .us domains are accepted. Florida's AG and
  register and New Mexico's health department are official but not .gov, so
  they are left out.
- **The BoP engine's alert path had never worked.** Its trigger inserted an
  alert kind the database forbids. Fixed in migration 0279: kind follows the
  source (`rule_filed`, `news_break`, `bop_hearing`). A source's first walk is
  marked `is_baseline`, and backlog or press-release hits go to the review
  queue. Unrelated non-PDF links are no longer stored, and PDFs are classified
  in full, not just the first 50KB.
- **Agency-watch pings stay quiet for repeats** (migrations 0304, 0358). A
  finding pings admins at most once, and only when the AI is sure it is about
  kratom. Since 0358 these stay quiet:
  - a press release whose newest written date is over 45 days before it was
    found (CDPH's January and May releases surfaced in December);
  - a twin whose title is another finding's title plus its date and opening
    sentence;
  - a second finding from the same source within 6 hours, unless it is more
    hostile than the one that already pinged.

  An old meeting document still pings, but its intel item waits in the queue.
- **Campaign staleness gate** (migration 0278). The alert-to-campaign trigger
  skips an expired alert, a past hearing, a sine-die bill, or a story more
  than 21 days old. `alertStaleReason()` in `scripts/lib/campaign-eligibility.mjs`
  mirrors it.
- **News state tagging.** A story was filed under whichever state's query found
  it, so a Tennessee explainer landed under LA. `scripts/lib/news-state.mjs`
  now tags by the headline at insert, and 1,302 past stories were retagged.
- **Playbook matches.** `scripts/playbook-match-alerts.mjs` runs daily after
  bill embeddings. A live restrictive bill that takes the same approach as
  another state's bill becomes a `watch` alert in the review queue. Any two
  kratom bills score about 0.75, so the threshold is 0.88.
- **Legal status** was re-checked against primary sources on 2026-10-23/24.
  Seven rows had gone stale since June: TN (now banned), WY, OH, VA, DE, RI
  and ND. A "takes effect July 1" note does not update itself, so re-check any
  dated note once its date passes.
- **One finding per press release (2026-10-29, #1083).** A newsroom item used to
  be stored twice, once as a link and once as the heading or table row around
  it, and both copies alerted. The extractor now drops the url-less copy.
  Also fixed: the Cloudflare AI lane returned the API envelope as the answer
  when Gemma 4's thinking used up `max_tokens`, so 12 kratom findings were
  stamped "classified" with an empty verdict and never alerted. Watch for
  `ai_classified_at` set with `ai_relevance` null: that is this bug again.
- **Sources that block GitHub's IPs** run in the Playwright lane
  (`adapter = playwright_browser`): TN Health, TN AG, AK public notices, AL
  pharmacy board. The TX Register fails in both lanes and still needs a
  different URL.
- **News bodies behind Akamai (2026-10-29, #1092).** TEGNA's TV sites (KING5,
  WWLTV, WKYC, 11Alive…), HHS.gov and GlobeNewswire serve Akamai's "Access
  Denied" page to plain fetch and to headless Chromium, even from a home IP.
  329 stories showed that page as their body. The extractor now rejects it and
  stamps those stories with no body. Their reader page links out to the source.
  Never clear `news_items.body_extracted_at` to force a re-extract: every news
  feed lists only rows that have it. Clearing `body_paragraphs` is enough.
  Since 2026-11-05 a 403 or timeout also counts toward the retry cap once a
  story is a day old, so paywalled Reuters and NYT stories reach the feeds.
  Since 2026-11-06 a story with no text shows its headline as its summary,
  because AI summaries of a headline alone invented facts. `summarize-news`
  waits for extraction to finish, and `enrich-news` only scores stories.
- **Which videos a story shows (2026-12-21, #1311).** `article-content.mjs` only
  lists a page's videos as candidates; `storyVideos()` in
  `scripts/lib/story-videos.mjs` decides, for every type. A clip stays when its
  own title fits the story or the publisher put the player inside the text.
  Newscasts, promos and dead links go. To redo one story's media:
  `extract-news-content.mjs --id <uuid> --media-only`.
- **News twins (2026-11-24, migration 0330).** One story arrives under several
  Google News URLs and only collapses once `resolve-news-urls` fills
  `resolved_url`. The insert-time dedupe never saw it, so 7,511 twin rows
  (30% of `news_items`) piled up. Now a row that resolves to a URL another story
  already has becomes that story's duplicate (database trigger, all writers),
  so feeds list it once and the extractor skips it. An error page
  (`chrome-error://…`, Google consent/sorry, Akamai) is stored as NULL and
  retried, never kept as the answer. The old twins are cleared by
  `scripts/dedupe-news-resolved.mjs`: dry-run by default, `--mark` hides them
  (reversible), and `--apply` deletes them on the owner's yes, writing an undo
  file to `private/backups/`. 2,060 twins carry their own intel alert because
  `classify-news-policy` makes one alert per row, so those are kept as
  duplicates rather than deleted.
- **Legal status re-check, 2026-10-29/30.** The 43 rows without a recent
  confirmation were checked against primary sources and stamped, so all 51
  are confirmed. Four were wrong:
  - **MA is banned**: 105 CMR 726.000 puts the plant in Schedule I from Aug 28,
    2026, for one year.
  - **KS leaf is legal**: the enrolled HB 2365 schedules only 7-OH, although
    the legislature's own summary says mitragynine too.
  - **FL 7-OH is restricted**: Emergency Rule 2ER25-1/-2 covers only 7-OH
    concentrated above 1%.
  - **NC is legal, not restricted**: the under-18 bill we cited (HB 747, 2016)
    never became law, and the General Assembly's own analysis calls kratom
    unregulated.

  The last five needed sources that bill trackers miss: Arkansas's rule on
  codeofarrules.arkansas.gov, the 2026 Indiana Code, DC's 22-B DCMR 1201 (a
  .doc behind a "View Text" button on dcregs.dc.gov), and CDPH's Jan 9, 2026
  letter (cdph.ca.gov answers 403 to scripts, but a browser loads it).
  Re-check KY on Jan 1, 2027 (the HB 757 sales ban, Acts Ch. 161 §136) and MA
  on Aug 28, 2027.
- **A confirmed status shows only confirmed values.** Until 2026-10-30 the
  state hub's status header (and the dashboard's district widget) filled a
  blank 7-OH status with the nightly derivation. In 27 states that put a
  guessed 7-OH label next to "✓ confirmed", and in MI, NJ and NY the guess was
  "Banned", taken from bills that never passed. A blank now reads "Not yet
  classified". A bill is cited as the basis only when it is enacted law that
  agrees with the confirmed status.
- **One status, everywhere.** `state_status.admin_leaf_status` is the confirmed
  status. The home page counts, the maps, `/banned` and the state hubs read it.
  Until 2026-10-29, the forum state pages, `/admin/legislators` and the
  briefing generator read the legacy `states.kratom_status`, which had drifted
  for 23 states. As a result, the AI briefings told readers kratom "remains
  legal" in CT, MA and TN, all three of which ban it. Two fixes went in:
  - Migration 0303 adds a trigger that copies every confirm into the legacy
    column.
  - The briefing prompt now opens with the confirmed status, because the
    critic reads only the first 4000 chars. A text check
    (`scripts/lib/briefing-status-check.mjs`) blocks saving any draft whose
    Snapshot contradicts it.

  All 51 active briefings passed that check after a regeneration the same
  night.
- **State-status audit rows were never written.** `admin_audit_log.target_id`
  is a uuid column and every confirm passed a state code, so the insert failed
  and nobody read the error. `recordAdminAction` now moves a non-uuid id into
  `details.target` and logs insert errors. The 46 B2 confirms were re-recorded.
- **Live-node audit, 2026-10-29** (`/admin/intel-health/states`): 3 of 51 states
  pass all four checks (MI, OH, OK). Intel coverage, legislator email reach and
  status pass almost everywhere. The open gap is people: only CA, MI, OH and OK
  have 3+ advocates.
- **Local bans: the opponents count 327, we counted 64 (2026-11-28).** Global
  Kratom Policy Review (globalkratom.org/bans, anti-kratom) lists 327 places in
  21 states. Six it named were read by hand from the government's own record
  and added to `bills` (Coal City IL, Darien IL, Gold Bar WA, Schoharie County
  NY, Tewksbury MA, Braintree MA); Blaine WA is single-source. The other 207 it
  lists that we didn't know are queued in `locality_intel` for the two-source
  sweep (20 a run, twice daily), and `queue-ban-directory-leads.mjs` (weekly)
  queues new ones. Its list is never truth here; our sweep decides.
  Kansas City, MO was filed "no local ordinance found": Ord. 251028 (in force
  2026-04-13) licenses kratom for 21+ and bans >2% 7-OH, vape and candy-like
  products. Migration 0344 adds `legal_status = 'regulated'` for that kind of
  law; the dashboard shows "Regulated locally", and a sweep can't overwrite it
  with anything weaker than a ban or repeal.
- **The groups we track are watched weekly (2026-11-28).** `policy_orgs` had
  no `monitor_url` or `last_seen_at` on any of its 91 rows.
  `watch-policy-orgs.mjs` reads each group's page, keeps its news page as
  `monitor_url` (39 found), stamps `last_seen_at` (80 of 95 live) and flags a
  group unseen for 60 days. Added the network behind the ban directory:
  Global Kratom Policy Review, Mothers Against Herbal Abuse, Gas Station Heroin
  and the Anti-Kratom Association (shared analytics, cross-linked).
  Save7OH.org now redirects to Aerolytics LLC.

## Officials turnover (built 2026-10-21 → 10-23; year-round from 2026-11-28)

Promise to members: nobody emails someone who has left office, and nobody is
dropped before they leave. One daily job (cron-daily `roster-diff`) runs, in
order:

| Step | Script | Rule |
|---|---|---|
| Roster diffs | `sync-state-roster-diff.mjs`, `sync-congress-roster-diff.mjs` | exact openstates / bioguide ids. A person who changes chamber gets a record for the new seat and their ids move to it (`lib/seat-moves.mjs`); the old record keeps its votes and letters. A seat already full here takes nobody new from openstates: a second spelling of the sitting member is folded into one record. In Congress, the seat and the name are compared too, and leaving before the term's end takes a second word: the House Clerk's vacancies page, the Senate's own list, or a stated end date three days old |
| State contacts | `sync-state-legislator-contacts.mjs` | email / phone / office address of sitting members from openstates/people; never clears, never steps an official email down to a personal one; **before it replaces a value it opens the member's own page and the chamber's list (`lib/official-contact-word.mjs`): what the office prints stays**, a phone or room changes only when the page prints the new one; **over 25 rows with a value replaced, those replacements hold** for the owner's yes (`--allow-bulk`); a blank phone or office address is filled either way and never counts (owner 2026-12-23), but a badly formed one (a zip for a city, a city with no street) is never used; a new email for a member who has none always waits for that yes, without holding the rest up |
| Roster emails (weekly) | `check-legislator-rosters.mjs` | each chamber's own member list beats openstates/people (MI Fairbairn bounced off the upstream spelling). Swaps only when the page lists ≥90% of the chamber and exactly one address carries the member's own name; 60-90% pages and anything else are reported, never cleared. Most chambers show emails only on detail pages, so ~19 of 100 can be checked. Over 25 swaps hold |
| Official rosters | `check-official-rosters.mjs` (daily; `--discover` weekly) | each state chamber's OWN member list (migrations 0339, 0340), read **seat by seat** since 2026-12-22 (`lib/official-list.mjs`): official data files first (`lib/official-feeds.mjs`: New Hampshire's `Members.txt` and 40-odd more), then pages. It learns which column is the district, name and address from the members we are sure of, then says who was re-elected, who took a seat, who changed district, and which addresses differ. A list that still shows the people who left, already shows next term's winners, or misses a tenth of the seats is not acted on. A page counts only when it lists 85% of the members we expect to stay; a seat past its handover with no stored winner is left out of that test. A seat past its handover whose winner is listed and whose outgoing member is not gets `official-roster:<day>`, plus the address the chamber prints. Members missing from a vouched list go in `official_roster_checks` (review only, never retired). After 7 reads in a row missing, a `seat_elections` row of kind `vacancy`, status `vacancy_review` (migration 0342) lands in the /admin turnover list; it closes itself when they are listed again or leave our roster. Vacancy rows are not public (RLS) and never show on a profile. Pages that work are remembered in `official_roster_pages`; the weekly run crawls home pages for chambers it can't read, so a moved site or a new session's URL is re-found. 88 of 98 chambers readable (2026-12-22; Nevada is never read) |
| Swap on the handover day | `turnover-swap.mjs` | retires the incumbent only when openstates/people, congress-legislators or the chamber's own list (above) shows the successor **in office**; the record is kept. Confirmed by the chamber's list alone, the successor's row is added from the seat and the roster diff links it to openstates/people later. A special or runoff has no handover day: it is due from its election day |
| Newcomer emails | `fill-newcomer-emails.mjs` | a member the swap added without an address gets the one the chamber's list or the member's own profile page prints (same site or .gov/.us, carries their name, unique, nobody else's). Never guessed; writes only empty emails; over 40 holds. 2026-11-28: 11 of the 108 added 11-27 (DE 10, TN 1). The rest print none: FL, SC and IN use contact forms, so they wait for openstates/people |
| Election results | `ingest-election-results.mjs` | every election held in the last 100 days (the even-year general, an odd-year one, a special, a runoff; outlasts the Jan 13-20 handovers). Specials and runoffs on their own day are read from Wikipedia's state legislative elections list, keyed by the day that decided them; a winner lands only when a **later day's** reading names the same person. Called seats are re-read daily: a changed winner goes back to review, over 40 in one run is held as a parser fault. `--audit` lists called seats the sources no longer support, read-only |
| Seat watch | `sync-seat-watch.mjs` (every 3 days) | `term_calendar` + `seat_elections` (migrations 0277, 0342) for this year's and next year's cycle, plus the specials and runoffs on Wikipedia's "<year> United States state legislative elections" list (a runoff is a closed first-round row plus a `runoff` row; a TBD race gets no row until it has a date). A race that drops off the list goes to review, never cancelled |
| Settle who is due | `settle-officials.mjs` (last; migration 0371) | everyone whose `verify_by` has come is settled as staying (next check date, and a new end date after a term ends), replaced, left, or not confirmed with the reason in `official_followups`. Reads city and county pages itself. Never drops anyone for being unconfirmed |

**A check date on everyone (2026-12-22, migration 0371).** `legislators.verify_by`
is 30 days before the term ends, or 90 days after `last_confirmed_at` when there
is no end date (most city and county officials). A trigger keeps it filled
whoever writes the row. Each reader above stamps who it saw in office
(`lib/official-due.mjs` `confirmSeen`), and writes only for people who are due or
not stamped for 30 days. The rules worth knowing:
- Inside the last 30 days one confirmation from any source carries them to the
  end date. **From the end date on, only an own list or office page counts**:
  openstates/people can still show last term's members.
- Past the end date and unconfirmed: still listed, the profile says "We're
  confirming this seat", and they are read again every day.
- A city or county official comes off only after their own page, naming at least
  60% of their colleagues, has not named them on 3 reads over 7 days. Over 25 at
  once is held. The place goes back in the roster queue (20 a day).
- People who left come off committees, letters still waiting, and saved letter
  lists. On a list of 41 or more (a whole legislature) the seat's new holder takes
  the place; a shorter one is a committee or a hand-picked few, so the name only
  comes off.
- A new official's gaps stay on the retry list for 30 days. Address and phone
  come from the two contact jobs, so their 25- and 40-row holds still apply.

Where the facts come from, all free and keyless:
- **Seats up:** NCSL's per-chamber table. For staggered chambers, the Wikipedia
  election article's district list, accepted only when its count equals NCSL's.
- **Odd-year chambers** (VA, NJ, LA, MS): NCSL publishes no odd-year table, so
  the even-year table's counts are the official ones. The chamber's article must
  say "All N seats" with the same N (and its district table, if any, must agree).
  Louisiana votes in October: its day comes from the Board of Ethics schedule
  PDF and the article must name the same days. 2027 dry run (2026-11-28): all 8
  chambers verified, 580 seats; LA 2027-10-09, the rest 2027-11-02; handovers
  LA 2028-01-10, MS 01-04, NJ 01-11, VA 01-12.
- **Handover day:** a term-start rule that must reproduce the openstates/people
  start dates of the two latest cycles.
- **State `term_end_date`** is set from the SEAT's handover day, never from
  start date + term length, which is wrong for every appointee.

**The 2026 general, as of 2026-11-25:** 4,738 of 6,679 seats called (3,593
re-elected, 1,145 successors), 1,764 not yet read, 166 in review. Most of the
review queue is turnover-swap holding seats whose handover passed (FL, IN, TN,
SC, AL, DE, HI, OK) until openstates/people shows the successor; it drains as
upstream updates. Unread chambers are the ones Wikipedia hasn't tabled yet (PA,
IL, WV, WA, RI, SD, ID, NV House, VT, MT Senate). Only the first commit of
#1133 landed on 11-16, so the cron ran without the later fixes until #1207. An
audit that day found 19 of 4,728 calls the sources no longer supported (pages
corrected after two readings, typos, one wrong hand review), which is why
called seats are now re-read. Handover days that no rule fitted were set from
the law or the chamber's calendar: MN 2027-01-12 (the 95th Legislature's
convening, not the first-Tuesday rule), IA Senate 2027-01-02 (Iowa Code 39.8),
ME 2026-12-02, WI 2027-01-04, CO 2027-01-11. HI Senate's seat list is still
unverified (the page lists 15 districts, NCSL 13), so it has no seat rows.
**2026-11-27: the chambers' own lists.** openstates/people had not touched FL,
IN, TN, SC, AL, DE, HI or OK since October, so 167 seats sat past their
handover with the outgoing member still active. The official-roster step
confirmed 127 of them the day it shipped (FL, IN, TN, SC, DE); turnover-swap
retired those members and added 127 newcomers (19 with the address the chamber
prints, the rest fill in when openstates/people catches up). Alabama followed
on 2026-11-28: its member pages are built from the legislature's own public
GraphQL API, which answers a plain GET, so that is the seed. 22 seats swapped,
including HD 65 (John Knapp), whose result had never been recorded. Three
winners were respelled to the chamber's list (Wikipedia had "GiGi Harris" for
GiGi Hayes). Still held: OK (the Senate site's bot check refuses us), HI (its
site answers 403), and DE 3, FL 1, IN 2, SC 2 whose winners those chambers do
not list yet. The same day the reader learned Pennsylvania's table
(one candidate per row, a bare "Reelected"): 212 first readings, and the
re-check caught PA Senate 36, called for James Malone off a stale box, which
Tom Jones won.
**2026-12-22: why officials were stale, and the exceptions.** 109 letters to
New Hampshire hit 11 dead addresses. The causes, all fixed that day: races with
no stored winner blocked a whole chamber's 85% test; people who changed chamber
were never re-added (11 empty Maine seats); re-elected members kept last term's
end date (2,573 rolled forward); a hidden "Y" beside Wikipedia's winners hid 38
West Virginia results; and an executive's office vanished from openstates on
the day the term ended, so Alaska's old governor stayed. The state executives
job now reads the office's own website for any office the roster has dropped and
runs nightly while anyone is past their end date. One it can't read is recorded
by hand with `--holder`, which refuses unless two pages on different sites give
that person the title. Seats three days past their handover with no list to
read are settled when the state's own count and Wikipedia name the same winner.
Backup of every row before the change: `private/backups/officials-2026-12-22/`.
**2026-11-30: Idaho's, West Virginia's and North Dakota's own results files
(#1232)** are read before Wikipedia, as Florida's and Minnesota's are: Idaho's
results API, West Virginia's Clarity `sum.json` (its election id is set per
cycle in `WV_CLARITY`) and North Dakota's results API. Only complete counts are
read, and nothing under half a point. North Dakota's House elects two members
per district. An unopposed race counts only where the file is the certified
canvass (ID, ND). First readings that day: ID 69, ND 43, WV 38. WV's other 59
seats already had a same-day Wikipedia reading, which the file agreed with.
They confirm on 12-01, the day all three states seat their legislators. The
North Dakota file called Senate 43 for Mary K Adams over Jeff Barta, whom
Wikipedia had re-elected, so that seat is back in review. ND House 41 stays
unread: second and third place are 0.3 points apart.
**Statewide executives follow openstates/people, and each office's own
website breaks ties (2026-11-28).** The roster still listed Dave Yost as Ohio
AG after his June 2026 resignation, and every weekly sync put him back. The sync
now reads each office's homepage (`scripts/lib/office-site.mjs`). When it names
someone else after the title (only a given name some real official carries
counts) and never mentions the roster's holder, that person holds the seat and
the seat's pending election points at them. More than 5 such seats in one run
means a page broke, and none apply. First run: 122 of 164 sites read, one
change (Andy Wilson for Yost); OH AG then called for John Kulewicz (Faber
conceded). Puerto Rico's governor never inserts (no `states` row for PR).

**Contacts were never refreshed until 2026-11-11.** Every state legislator row
was last written by the one-off API seed on 2026-05-04 (7,294 of 7,337 active
rows), so letters bounced off typos openstates/people had already fixed
(MI Reps. DeBoyer and Neyer, PJ 11-11). The first nationwide pass ran 11-11
with the owner's yes: 389 rows changed (116 emails, 199 phones, 196 addresses,
most of them filling empty fields), 6,946 confirmed unchanged, 0 failed. Only
MO Sen. Travis Fitzwater is still unmatched: his openstates id is not in the
current roster. openstates/people can be wrong too: MI Rep.
Fairbairn's `parker.fairbairn@` is not on house.mi.gov's own roster
(`ParkerFairbairn@`), and only that page caught it.

First run (10-23): 6,616 seats flagged on the Nov 3 ballot. Active officials
with a term end went from 1,170 to 6,675 of 13,112.

**Who won, and how much of it we can read (measured 2026-10-27).** Legislative
winners come from each chamber's Wikipedia election article; statewide
offices come from the single-race article's infobox ("Elected Governor"). On
the 2022 pages the reader found 20/20 governors, 18/18 attorneys general and
14/14 secretaries of state. Most 2026 chamber pages carry an "Elected" column
the reader parses. Some have no table it can read yet: the IL, IN, ME, MO, SD
and VT houses, the ME/SD/UT/NH/NV senates, and the PA chambers' per-candidate
layout. Seats there get no reading. Their profiles stop saying "Results pending"
on the handover day, and the daily roster diffs retire whoever left, once
openstates/people shows it. Several states' terms begin on or right after
Election Day: FL, TN and HI on Nov 3; AL, IN, NV and DE on Nov 4; SC on Nov 9.

Known gaps, surfaced on `/admin/local-rep-requests`, never guessed:
- Seat lists unverified: the CO, HI, IN and NV senates, and DC's council.
- No proven handover day: CO, the IA senate, ME, the MN house, WI.
- Local results: there is no machine-readable source. Local rosters rely on
  `refresh-local-rosters.mjs` re-queuing a locality after a term end passes.

**Match people with `samePerson`, never surname alone.** congress-legislators
lists Sen. Darline Graham Nordone as "Darline Graham", and a surname match
"confirmed" her as Lindsey Graham, the senator she replaced.

---

## Groups (coalitions), built 2026-10-21 → 10-25

Groups are how a local community organizes. Module `src/modules/coalitions`,
pages under `/coalitions/[slug]`, migrations 0153, 0273, 0274,
0283_coalition_events and 0284.
The first real community is "Rein In Chaos Coalition" (MI, private).

- **Join:** one reusable group link + QR per group (single-use links stalled the
  first group: 6 made, 0 used). Public groups also take "Ask to join".
- **Home:** a cover theme (preset gradients, no uploads), member faces, a one-tap
  Invite through the phone's share sheet, and Home / Events / Members / About tabs.
- **Act together:** "this week's group action" with a members-acted bar, and a
  "wins" card (`coalition_wins()`). Both show counts only, never who.
- **Events and call-in days** (`coalition_events`, `coalition_event_rsvps`):
  organizers post them, and members RSVP and add them to a calendar (private
  `.ics` or a Google link). Reminders go to RSVPs the day before and again
  within 2 h. The hourly `fire-waves` route inserts notification rows, and
  `fanoutPushNotifications` delivers them.
- **Welcome checklist:** derived from what people actually did. Members: join,
  introduce yourself, take the action, invite one. Organizers: share the link,
  pin a welcome post, pick the action, plan an event.
- **Board:** private threads + replies, with one organizer-pinned post; a trigger
  stops anyone else from pinning.

Privacy, everywhere: `@handle` only. A private group 404s for outsiders. RSVPs
are own-row-only, and everyone else sees counts.

Images: a group post carries up to six (0372), rows in `coalition_post_images`
over `member_photos` of kind `group`, stored on R2. `get_media_object` serves one
only to members of the group whose post holds it, and only while that post stands
and the picture is `active`. The author must own the photo, so nobody can attach
another member's image to read it. Pictures from accounts under three days old
start as `held`, and an admin clears them on `/admin/forum`. Organizers can't see
that queue. Posts from before 0372 keep their single `photo_id` picture and
render as before. Each member gets 300. Nothing screens the picture itself.

Replies can answer a reply (`coalition_posts.parent_post_id`), one level deep: an
answer to an answer hangs off the same first reply.

"Officials the group wrote to" counts letters sent after a member joined
(`coalition_top_legislators`). A member who just joined and has a batch still
draining will see those letters land in the group's count, which is right.

Members report group content with the shared report button. A site moderator
outside the group gets a read-only view, and Handled in
`/admin/moderation/reports` takes down a group post, thread or event
(`groupRemoval()`). Chat lines and resources have no soft delete, so organizers
remove those.

**Group notifications (checked end to end 2026-11-17).** Every notice is an
ordinary `notifications` row, so push (the fan-out cron, by each member's
cadence and quiet hours) and the email digest follow the inbox. The digest's
"Your groups" section is built but **OFF** until the 12-05 build ships the
setting that mutes it: `GROUPS_IN_DIGEST` in `scripts/lib/digest-sections.mjs`,
flipped to `true` by the trunk in that build's merge window.

| Event | Who gets it | Kind | Muted by "Your groups"? |
|---|---|---|---|
| New discussion | every other member | `coalition_discussion` | yes |
| Reply | the thread's earlier posters | `coalition_discussion` | yes |
| New event, reminders | members; RSVPs for reminders | `coalition_event` | yes |
| Group action picked | members | `coalition_action` | yes |
| @name in chat or a post | the named member, if in the group | `mention` | no |
| @group/slug | every member, once a day per sender | `coalition_tag` | yes |
| Owner's @everyone, @leaders, @admins inside a group | that group's members only | `coalition_tag` | yes |
| Join request, approval | organizers; the requester | `coalition_join_request` | no |

The toggle is `notification_preferences.notify_groups` (0327), enforced by the
SQL before-insert gate, so a muted member gets no row, no push and no email.
`tests/group-notifications.test.ts` scans the code for every group kind and fails
if one skips the digest or the toggle.

**Fewer clicks.** Start a group from the name box on `/coalitions`, then land on
it. The header's ✍ Post opens the board composer with the cursor in it, and the
title is optional (`threadTitle()`: the first line stands in).

Not built yet: editing an event's time (cancel and re-post), and a real cover
photo. Ideas, ranked: `private/SOCIAL_IDEAS.md`.

---

## Forum bot, letter subjects, Media Persuasion (2026-11-06)

A member's report in November led to four changes.

- **One bot thread per state.** `forum_threads.is_state_digest` marks it, and
  federal bills go in state `US`. `scripts/auto-post-bills-to-forum.mjs` adds a
  comment when `bills.forum_update_key` (status plus last-action date) changes,
  25 per run. Old per-bill bot threads stay in the table, and the state page
  lists one only if someone replied to it.
- **Bill statuses.** A LegiScan code counts only through `legiscanSessionFits`,
  because reused ids can point at another session's bill. `dead` never overrides
  a terminal status. `backfill-bill-status.mjs --actions-only` runs nightly; the
  `--legiscan` pass spends API quota, so it runs by hand.
- **Session ended.** A bill whose session adjourned while it was still open reads
  "Session ended" on its page, on `/bills` and on state hubs, through
  `billDisplayStatus()`. A terminal status always beats the label.
  `sessionFlag()` (`scripts/lib/review-dates.mjs`) decides `session_sine_die`, and
  `review-lapsed-items.mjs` applies it nightly to every open bill, in both
  directions. Three things it refuses on purpose: city and county rows have no
  session; a bill waiting on the governor hasn't lapsed; and a last action outside
  the matched session means the row carries another bill's data. LegiScan calls
  Illinois's General Assembly adjourned in spring, but it sits until January, so
  Illinois is held open until its term ends.
- **Subjects.** `memberSubject()` (`src/lib/letter-subject.ts`) picks a short
  subject from a hash of member and campaign, so one office doesn't get a hundred
  identical lines. A stored subject of 40 characters or fewer joins the rotation.
- **Media Persuasion.** `/media`, plus reply buttons on `/news/[id]` and
  `/research/[id]`, let a member answer a writer or researcher from their own
  mailbox through the shared composer. `scripts/find-press-contacts.mjs` fills
  `press_contacts` nightly with printed addresses only, never guessed ones.
  That table has no member policy: `getPressContact` is the only way to an
  address, at 10 a day, so the list can't be read out in bulk. Don't aim a
  campaign or wave at it.

---

## Reused bill numbers (2026-11-08)

Every session reuses bill numbers, and LegiScan search matches the number
alone. So a row from an old session could pick up a newer, unrelated bill's
actions, sponsors, votes and text. NE LB 972 (108th, indefinitely postponed in
2024) read as an enacted kratom ban using a 2026 motor-vehicle bill, and Nebraska's
derived 7-OH status said "banned" because of it.

- **The sync's guard** is `sessionMismatch()` in `scripts/lib/bill-session.mjs`.
  It reads a session label three ways: as a LegiScan session id, as an assembly
  number ("101st", "89R", "136"), or as years. The old guard read years only,
  so a third of the labels had no reading and passed, and it let the next
  biennium through. A one-year label may still be a year off: Oklahoma's
  OpenStates labels use the end year, and Virginia relabels continued bills.
  `sync-bills-via-legiscan.mjs` saves a searched LegiScan id only once the
  guard accepts it.
- **The repair** is `audit-bill-session-drift.mjs --restore <ids> [--apply]`.
  It reads each row's own bill from the session its label names, holds any row
  it can't confirm, and clears the text and AI summaries built from the other
  bill. `active` is only changed for a live row whose own bill died with its
  session. The OpenStates sweep (`sync-bills.mjs`) also rewrites an old row's
  status and last action from its own session, so another bill can survive
  only in the LegiScan id, actions or sponsors. The restore counts those as
  evidence too. It keeps the row's own last action when that is newer than
  LegiScan's, and keeps a terminal status the row already has unless a
  stronger one is proven.
- **Done 2026-11-10 (owner's yes):** 23 rows, read back clean. They were 12
  Illinois rows, GA SR 832, SR 783, HR 1159 and HR 1160, ID H 168 and H 567,
  LA HB 14, MD HB 1229, MN SF 2578, NE LB 972 and TN HB 861. NE LB 972 and
  TN HB 861 now read dead; MD HB 1229 and MN SF 2578 now read enacted.
  ID H 168, ID H 567, IL HB 622 and TN HB 861 have no LegiScan id, because
  a twin row of the same bill holds it.
- **Still to check:** 20 inactive rows whose label doesn't fit their last action
  (FL, IN, KS, LA, ME, MI, MN, MS and GA HB 181, which may just be an effective
  date). Several read "enacted". Also merge the four twin pairs.
- **Twin rows, one bill in one session (PJ round 6, 2026-12-11).** LegiScan
  labels a session by its own id ("2250" is NJ 2026-27) and the OpenStates
  sweep by assembly or years ("222", "2025-2026"). The bills key includes
  `session_id`, so one bill under both labels became two rows (279 pairs), and
  members saw whichever stalled: NJ "CJ's Law" S 2271 left committee on Dec 10
  while its twin read "in committee". `scripts/lib/bill-twins.mjs` decides
  twins (same state, number and `matchSession` session). The safe merge needs
  one LegiScan row, one OpenStates row, the same title, and no disagreement
  about a final outcome. `scripts/merge-bill-twins.mjs [--apply]` backs both
  rows and everything pointing at them up to JSON, then calls
  `merge_bill_twin(keep, drop)` (migration 0350), one transaction per pair.
  Campaigns, news and alerts follow the bill. Actions, sponsors and roll calls
  move only where the kept row lacks them, because the two sources word them
  differently and moving both would double every step and vote. The sweep
  now lends newer progress to the existing row instead of inserting a twin.
  `check-data-invariants.mjs` counts the pairs left (`bill_twin_pairs`); the
  held ones need a person. Run 2026-12-12 (owner's yes): 208 pairs merged (NJ
  S 2271 and A 1203, then 206 more), 71 held: 30 titles differ, 34 both
  LegiScan, 7 final status in dispute. Backups in `private/bill-twin-backups/`.
  All 78 pairs left were checked against LegiScan on 2026-12-19: one row is
  always its record, the row whose label is the session's own LegiScan id. So
  that row is kept, and copies that last moved on the same day merge however
  each source words the title. When the other copy holds a LegiScan id too, the
  id is some other bill's, and its votes, actions and text are thrown away.
- **Session years on bills (2026-12-19).** `bills.session_id` is the syncs'
  matching key and stays as each source wrote it: a year, an assembly number
  ("119") or LegiScan's own session number, which can look like a year ("2055"
  is Oklahoma's 2024 session). Never print it. `scripts/lib/session-label.mjs`
  turns it into "2024 session" through `legislative_sessions`, and
  `src/lib/bill-sessions.ts` caches those rows for a day.
- **One bill's votes on another bill (2026-12-19).** Bill numbers start over
  every session. The LegiScan syncs let a one-year label be a year off, so 59
  rows took the next or previous year's bill (MS HB 1121, a 2025 kratom ban, got
  the 2024 HB 1121's). 115 roll calls on 38 bills came from unrelated bills; 24
  of those are pro or anti, so the votes sat on 1,001 officials' records. `isOwnLegiscanBill` (`scripts/lib/bill-session.mjs`) now asks for
  the same session, or a nearby one AND the same title, before any sync copies
  anything. `check-data-invariants.mjs` counts what is left
  (`vote_outside_session`). The repair is `audit-bill-session-drift.mjs
  --restore <ids>`, which rebuilds a row from its own LegiScan record.
- **The dataset import (`sync-legiscan-datasets.mjs`, manual, 2026-12-14).**
  It claims a bill the sweep filed under another label or spelling (the same
  twin lookup) and only moves a status forward. It had not run since `yauzl`
  left `node_modules`; `scripts/lib/zip-entries.mjs` reads the zip with
  `node:zlib` now. LegiScan suspends dataset access for re-downloading an
  unchanged dataset (same session and `dataset_hash`), and repeats lengthen it
  to permanent: a few test runs on 2026-12-14 cost a one-day suspension. So a
  session whose hash matches `legislative_sessions.dataset_hash` (migration
  0355) is never downloaded, every download is kept in the OS temp folder so a
  dry run and the real run share it, and a suspension notice stops the run.
- **LegiScan code 1 is not "introduced" (2026-12-11).** The code stays 1 until a
  bill passes a chamber, so S 2271 read "introduced" after clearing one
  committee and going to the next. While the code says 1, an action that
  `deriveStatusFromAction` reads as committee makes the status "committee".

---

## Tagging, the Message button and forum cards (2026-12-24, migration 0372)

Tags work the same in the Lounge, group chat, forum posts and group posts. One
piece of code serves all of them, in `src/modules/tags`:

- **The box:** `useTagBox()` plus `<TagAssist>`. Each text box keeps its own layout
  and Send button, spreads `tags.input` on its textarea and awaits
  `tags.confirm(text)` before posting. A new box needs nothing else.
- **The words:** `src/lib/mentions.ts` parses them, on the device and on the server.
  `<TagText>` and `<TaggedMarkdown>` draw them.
- **The alerts:** `notifyTags()` in `notify.ts` is the only place a tag alerts
  anyone. It writes `notifications` rows and pushes through the shared fan-out.
- **The gate:** every post action calls `tagProblem()` before it saves.

| Written as | Alerts | Notes |
|---|---|---|
| `@name` | that member | suggestions are names already on the page, or the group's own members |
| `@group/slug` | that group's members | once a day per member per group; someone outside it gets a plain link |
| `#title words`, or a pasted forum link | that post's author | shows as a small card |
| `@everyone` `@leaders` `@admins` | everyone, leaders, admins | site owner only, read from the database each time; plain words from anyone else; audit-logged as `crowd_tag` |

- **Before posting** the box asks only when something needs a look: a name nobody
  has (it offers the closest one), a group already tagged that day, or a crowd word
  (it shows how many people it reaches). "Post anyway" always works, except for a
  private group's tag outside that group, which would reveal it.
- **Limits:** 20 people an hour per sender, the same person once per 10 minutes,
  never across a block. Inside a group a tag reaches only its members.
- **Edits** alert only tags that weren't there before, and never someone already
  told about that post. A moderator's edit alerts nobody.
- **Reserved words:** nobody can take `everyone`, `leaders`, `admins` or `group` as a
  username (a CHECK on `profiles`), nor close cousins such as `all`
  (`is_reserved_username`).

**The Message button** beside a name comes from `message_targets(uuid[])`, one call
per page. It hides for yourself, a block either way, and anyone whose profile
setting leaves you out. It does show for someone who hasn't opened Messages yet;
the message page then offers to let them know.

**The Lounge title bar** has Groups and Forum buttons. It sizes to the window, not
the screen (container queries), because the floating window can be 288 px wide.

## Forum roles, spam limits and member posts (2026-11-06)

**Who can do what** lives in one place: `forumRights()` in
`src/lib/forum-permissions.ts`. Change it there, not in a page. Ranks are member,
leader, admin, owner.

- A member edits or deletes their own post. A removed post can't be edited, and
  neither can anything in a locked thread, though a member can still delete there.
- Anyone with `moderate_forum` can hide a post by someone below their rank. Leaders
  hide but never rewrite. Only an admin or the owner can change someone else's
  words, and the post then reads "edited by a moderator".
- Two admins can't act on each other. That goes to the owner.
- The bill bot counts as a leader, so only an admin or the owner can touch it.

**The database refuses forum body and title changes from anything but the service
role**, moderators included (migration 0317). Every edit goes through
`src/modules/forum/edit-actions.ts`, which writes the old text to `forum_edits`
first. A new write path must do the same, or it will fail silently as zero rows.

**Spam limits** (`postingBlock()` in `src/modules/forum/actions.ts`): under 72
hours old, 3 threads a day and 10 posts an hour. The same words within 10 minutes
are refused. Locked accounts can't post. 30 edits an hour. Author edits run the
same screens as a new post.

**Reports** always reach a moderator. A post hides only at three different
reporters who are a week old or staff. `/admin/forum` reads through the service
role, because the old RLS read showed leaders an empty queue, and it now lists
reported posts that are still visible, plus recent edits and old bill threads.

**Member posts come first.** `memberFeedItems()` drops bot posts, and the forum
home shows "New from members" and "New in your groups", the second one limited to
groups the viewer belongs to, because admins can read them all. The state page
puts the bot's thread in a card above member threads. A bill thread with no action
in 180 days (`isStaleBill`) gets a banner. Separately, `/admin/forum` lists bill
threads with member replies that have been quiet for 90 days. Nothing deletes
one automatically.

**The Lounge counter** clears through `useLoungeSeen`. It marks the chat as seen
while it's on screen, at most every 2 seconds, skips hidden tabs, and tells the
chat bubble through the `ikratom:lounge-seen` event.

**The floating Lounge** (`src/modules/chat/ChatPopup.tsx`, B8 phase 1, mig 0336)
holds a realtime socket only while it is open, the member is signed in and the
tab has been visible in the last minute. Closed, minimized or in a background
tab, it drops the channel, supabase-js closes the socket (free Supabase allows
200 at once), and the launcher's `/api/me` badge carries the news. Each reopen
reads the latest 25 messages straight from Supabase, not through a server
function. Settings ("keep open across pages", text size, easy-read font, high
contrast, 4 themes) live in `lounge_prefs` (self-only RLS) with a per-member
copy in localStorage. Window place and size are per device. Reactions are a
fixed list of 6 (`chat_reactions`, a CHECK that a test holds equal to
`src/lib/chat-reactions.ts`). Formatting is `**bold**` / `*italic*`, rendered
as React elements, never as HTML.

**January.** A campaign's targets come from the live roster, and sends cool down
after 7 days, so new officials show as not yet written with no reset needed.
`scripts/remind-new-officials.mjs --since YYYY-MM-DD` tells members about them. It
dry-runs by default, isn't on a schedule, and `--apply` is a mass notice that needs
the owner's yes.

## Roles, badges and leader invites (2026-11-17)

**What each role can do** is the catalog in `src/modules/admin/permissions.ts`.
`/roles` is the public explanation, and `/how-it-works/for-leaders` describes
the same powers. Change the catalog first, then both pages.

- **Leaders could not save a campaign from #847 (2026-07-26) until this fix.**
  The create action asked for `edit_campaigns`, which leaders don't hold. It now
  asks for `author_campaigns`. A leader edits and schedules waves only on their
  own campaigns (`canEditCampaign`, matching the 0204 RLS), and every campaign
  from a non-admin goes to review with the AI screen's verdict attached.
- **Leader invites** (migration 0324, `leader_invites`). When the owner promotes
  someone who isn't verified yet, `/admin/users` shows what's missing and offers
  "Invite to lead". The member gets a notice and a checklist at `/leader/invite`.
  The role turns on by itself at their next dashboard visit once
  `verifyUserForPromotion` passes (`applyLeaderInviteIfReady`, audit-logged):
  confirmed email, full name and address, 48 hours. 2FA is recommended, not
  required, for leaders (owner, 2026-11-17).
- **Public role tags** come from `publicRole()` beside `publicHandle()`, rendered
  by `src/components/RoleTag.tsx`, fed only by `get_public_profile(s)`. They show
  in the forum, the Lounge, group posts, chat and members, walls and profiles.
  The owner's tag reads Admin. The member feed and friend lists carry no role
  flags yet, so they show no tag.

---

## Search and the brand (2026-11-17)

Google indexes us and ranks ikratom.org first on a verbatim search, but rewrites
the query "ikratom" to "kratom". Crawl access is fine; the gap is brand signals.
The home page now states the name in WebSite + Organization JSON-LD
(`src/lib/seo.ts`), hubs carry canonicals, and private pages are noindex. The
evidence, the owner's Search Console / Bing steps and the weekly check are in
`docs/SEO_BRAND.md`.

The owner picked the "ik" mark on 2026-11-24: an i whose dot is a veined kratom
leaf, beside a k. It is one drawing, `public/brand/ik-mark.svg`, used in the header,
every icon, the push badge, link previews and email headers. `docs/BRAND.md` has
the usage rules and how to change it (`node scripts/brand-icons.mjs`).

---

## The crawl block is a staged switch (2026-11-24)

`robots.txt` has blocked bills, research, legislators and twelve more families
since 2026-09-01 to save Netlify credits, which also keeps them out of Google.
The block no longer lifts on a date. It is `site_config.crawl_stage` (0 to 3,
migration 0332), read hourly by `robots.ts` and `sitemap.ts`, so it changes with
no deploy. **Stage 0 is the default and anything unreadable is 0**: merging the
code opens nothing. Stage 1 opens bills and research, 2 adds legislators and
briefings, 3 adds library and topics. Member content, alerts, campaigns and intel
never open (`NEVER_LIFTED_PATHS` in `src/lib/crawl-policy.ts`).

Only a human raises it (`scripts/crawl-stage.mjs`, which refuses at 80% of
credits). The hourly `crawl_brake` job lowers it to 0 at 90% or on a spike, and
`private/scripts/cf-bot-brake.mjs` cuts verified search crawlers off at once,
because Googlebot and Bingbot skip every Cloudflare rule and cache robots.txt for
about a day. Check a family with `scripts/crawl-lift-check.mjs` before opening it.
**Do not raise it before the 12-05 credit reset.** The build carrying the signup
fix (#1174) went live on 2026-11-25. Runbook: `docs/RUNBOOK_crawl_lift.md`.

## The smart link box (2026-11-25)

One big box and a "Share it" button, under the homepage headline, as the top
card on the dashboard, and as the whole of `/alerts/submit`. The phone's share
sheet and the app icon's "Share a link" shortcut (manifest `shortcuts`) both
open that page. Code: `src/modules/link-box/`, pure rules in
`src/lib/link-box.ts` (tested in `tests/link-box.test.ts`).

- **Duplicate check first.** It looks for the link as given (no tracking
  parameters), the Google News link decoded, where its redirects end, and the
  page's canonical. It checks `news_items.url`/`resolved_url`, every
  `policy_alerts.source_url` (pending tips count), the bills' own pages, and
  the same headline within a year. Only a link that matches nothing creates
  anything.
- **New links** become a PENDING intel tip in the member's name. The free
  router (`link_classify`: Groq, then Gemini, 8 s cap) writes the summary, and
  its reading goes in `moderation_note`. `action_required` is always false, so
  the tip can't start a campaign by itself.
- **A campaign draft** is made only for a live state bill that restricts
  kratom and has no campaign yet (`draftWorthy`: not settled, session not
  ended, moved within 120 days). It is `pending_review`, inactive and
  `hold_for_person = true` (migration 0335). The grounded cron, "Auto-resolve
  all" and the hourly engine all skip held drafts, so only a person can publish
  one.
- **Limits:** 30 checks an hour per member, 60 a day per network, 6 new links
  an hour and 20 a day. The page fetch is SSRF-safe (`safeFetch`) and capped at
  300 KB.
- **No phone widget:** a real home-screen widget needs a native app, which is
  parked. The shortcut plus the share sheet is the free equivalent. Since v2,
  `/install/ios` and `/install/android` show the steps
  (`ShareFromPhone`): an Apple Shortcut "Share to iKratom" (share sheet, plus
  the Shortcuts widget on the home screen, reading the clipboard), and on
  Android the share sheet plus dragging the "Share a link" shortcut out.
- **Walkthrough for leaders and admins:** `/how-it-works/for-leaders/walkthrough`,
  three tick-as-you-go checklists (share a link, write a campaign, review the
  queues) with the box built in; ticks live in the browser only. A first-visit
  "New here?" box (`WalkthroughHint`) on `/admin/campaigns`, `/new`, `/pending`
  and `/admin/intel-queue` points there, then shrinks to a "Step-by-step help"
  link. Linked from the leader playbook, the leader tour and `/admin/checklist`.
  No Academy lesson: the Academy is the kratom science course with an exam, not
  a how-to-use-the-site guide.

### Share it v2 (2026-11-28, migration 0345)

The box added 0 links in its first three days and nothing could say whether
anyone tried. v2 makes it observable, and closes the loop with the member.

- **Campaign request + note.** A checkbox "Ask for a letter campaign about
  this" and an optional 280-character note to the moderator
  (`policy_alerts.campaign_requested`/`member_note`). The request never makes
  a campaign by itself; it shows in the intel queue, and requests on live
  alerts with no campaign are listed on `/admin/link-box`.
- **Co-sharers.** When a member shares a link that is already waiting for
  review, they join it (`link_box_sharers`) instead of being turned away: the
  queue shows how many shared it and who asked for a campaign.
- **Outcome notices.** Trigger `link_box_notify_decision`: when a pending
  intel tip is approved or rejected, the member who sent it and every
  co-sharer get one notification (`intel_tip_approved`/`_rejected`). Before
  v2 nobody was told.
- **Link report.** After any check, a "📋 Link report" card lists every part
  of the site the link touches (story, alert, bill, campaign, meeting or vote
  watch, who decides, discussion, state page) with We have it / Coming / Asked
  / Not yet, and the actions. Pure rules in `src/lib/link-breakdown.ts`; at
  most about five small reads (`src/modules/link-box/breakdown.ts`).
- **Counter, debug log, self-check.** Every answer bumps
  `link_box_daily` (one row per day per outcome, no member or link).
  Errors and slow AI readings also write `link_box_log` (host only, 300
  chars). `/admin/link-box` ("Share it health") shows both and the
  self-check. Daily job `scripts/check-link-box.mjs` (cron-daily, source
  `check_link_box`) runs `link_box_heal()` (sends missed notices, prunes the
  log to 14 days and 5,000 rows, counters to 400 days) and
  `link_box_health()`, and puts one notice in the owner's inbox when members
  can't send links, notices are off, a tip waits over 72 h, a quarter of
  answers are errors, or the box passes 20 MB.

## The video and podcast library (2026-11-28, migration 0346)

`/videos` mirrors the tracked YouTube channels (external_communities,
category youtube) through keyless RSS, and now also followed podcasts.
`scripts/sync-community-videos.mjs` (cron) does both; pure rules live in
`scripts/lib/video-library.mjs`, shared with the app.

- **Topics.** Every new video and episode gets one: Laws & hearings, News,
  Science, Stories, Conversations, Learn, More, or "promo" (channel filler such
  as AKA's repeated "Follow the AKA across all platforms.", kept out of the
  grid). Deterministic keyword rules, free, written against the 226 stored
  titles; `--retag` tagged the history once (196 of 226). An admin's own pick
  is never overwritten by the sync.
- **Page.** Live soon, Featured (admin picks), then the library: topic chips
  and search run in the browser over the 150 newest, so they never cost a
  render. `/videos?v=<id>` pins one video on top; that is the link Share it and
  the notices give. Podcasts play from the show's own host (`preload="none"`).
- **Podcasts.** `external_communities.feed_url`; the newest 30 episodes per
  show live in `podcast_episodes` and the sync prunes the rest. Seeded: Kratom
  Science (Apple Podcasts lookup). Apple's keyless search lists other kratom
  podcasts on `/admin/videos`, but they are search results with shop ads among
  them, so nothing is followed without an admin.
- **Share it routes media.** A YouTube link is checked against the library,
  not the news (`src/modules/link-box/media.ts`). New: YouTube oEmbed for the
  title and channel, the kratom check (keywords, then the free reader), then a
  pending `community_videos` row; one from a channel we already follow goes
  straight in. An Apple Podcasts or Spotify show link resolves its feed
  (Apple lookup; Spotify oEmbed name, then Apple search) and becomes a
  suggested show (inactive) until an admin follows it. Anything else, Rumble
  or a Spotify episode included, takes the normal link path.
- **Admin.** `/admin/videos`: members' suggestions (Approve, Approve + follow
  channel, Reject), Featured / topic / hide for the newest 40, and podcasts to
  follow in one click. Trigger `video_suggestion_notify` tells the member the
  outcome, like 0345's link notices.
- **Storage.** 226 videos were 312 kB; episodes are capped at 30 a show (96 kB
  for the first show); member suggestions are capped by the link box limits.

---

## Before the Vote (2026-11-28)

Local kratom bans keep passing before members can act. The scoreboard's first
reading: members had the vote DATE 3+ days ahead for 2 of 65 local bans since
May, and 0 of the last 10. They usually heard a vote was coming (news pushes),
but not when. Two causes, both measured on 2026-11-27:

- a third of recent local stories describe a vote still pending, and only 1 in
  22 states its date;
- the meeting finder does find dates on official agenda pages, but it holds a
  row at 0.75 when the page lists several items, and every one it held from
  September to November passed with nobody reviewing it (8 of 8).

What runs now:

| Piece | Where | What it does |
|---|---|---|
| Watcher | `scripts/watch-pending-votes.mjs`, hourly, before auto-approve | Reads each approved local alert once (`policy_alerts.vote_watch_checked_at`), asks the free router whether a vote is still pending, opens a `local_vote_watches` row (mig 0341). Reads SOURCE text only, never the classifier's summary. |
| Heads-up | same script | In-state members, kind `vote_watch` (category `meetings`, so the meeting mute applies), only when the story's own text proves the state (`state_pinned`, mig 0343), the story is ≤7 days old and at most 5 per run. |
| Date search | `discover-municipal-meetings.mjs` warm lane | Open watches without an upcoming meeting are searched first. A rejected or passed meeting does not count (`staleMeeting`, 2026-12-22): Whatcom County, WA stayed tied to its December 1 session and its January 12 hearing had to be added by hand. |
| Two sources | `lib/meeting-autoapprove.mjs` + `auto-approve-meetings.mjs` | A code-verified agenda row at 0.75 publishes when a pending watch has the same state and strict place (`placeKey` keeps "County"). Nothing under 0.75, nothing model-scored. Then the existing new-hearing notice and 7/3/1-day reminders fire. |
| Louder review | `alert-pending-meetings.mjs` | Within 5 days of a held meeting, every admin is paged, not only the owner. |
| Scoreboard | `scripts/score-before-the-vote.mjs`, daily | One `scraper_runs` row (`score_before_the_vote`) on /admin/automation: "had the date" and "heard it was coming", each 3+ days ahead. |

The shared rules and their tests: `scripts/lib/vote-watch.mjs`, `tests/vote-watch.test.ts`.

### Smaller places' own agendas, and start times (2026-12-21)

About 25 places had passed a ban since May and we read none of their agendas.
Legistar and Granicus cover big cities; the bans happen in smaller ones. Three
other systems publish agendas openly, with no key: CivicPlus Agenda Center,
CivicClerk and PrimeGov.

| Piece | Where | What it does |
|---|---|---|
| Readers | `scripts/lib/open-agendas.mjs` | One reader per system, same shape. Our own name on every request, 10 s between requests on CivicPlus sites (their robots.txt). A kratom item must be on the docket: old minutes, letters and attachments are only a "mention", filed at 0.6 for a person. |
| Place list | `agenda_sources` (mig 0365), `scripts/discover-agenda-sources.mjs` | Finds which system a place uses, places with a meeting or a watched vote first. The page title or the vendor address must name the same place: our website for Saratoga COUNTY was the city of Saratoga Springs. First pass: 97 of 697 places. `none` is asked again after 60 days. |
| Scan | `scripts/scan-open-agendas.mjs` (`open_agenda_scan`, verified) | Files kratom items 45 days out. `lib/meeting-file.mjs` completes the news row for the same day and body instead of adding a second meeting. |
| Start times | `scripts/check-meeting-times.mjs` | Every day until the meeting: fills in an hour still TBA, follows a changed hour, and takes a meeting the clerk called off off the calendar. |

The scan and the start times run in cron-daily's `open-agendas` job, the place
finder in `town-sites` (below). No AI anywhere.

### A wide net, then zoom in (2026-12-22)

Owner: "there are too many cities and towns and counties to peg down every single
one individually". There are about 25,700 local governments. What we measured
before building, against the 36 places with a recorded vote since May:

| Net | Result |
|---|---|
| News, searched by keyword nationwide (what we had) | The first story came 14+ days before the vote in 26 of 36 places, 3+ days before in 28. The widest net there is, so it stays the first alarm. |
| Neighbors | 42% of the 173 places that lit up since July had a neighbor within 25 miles light up in the 120 days before. |
| Any town's own website | First pass, 450 places: 295 had a website and no agenda system we know. 62 of those posted dated agendas a script may open, 120 did not, and 113 did not answer. |
| State-run notice sites (NV, UT, DE, RI) | Open and searchable, but none of the 36 votes was in those states. Not built. |
| Newspaper associations' public-notice sites | Closed to us: Washington's terms forbid any automated search, and alerts cost up to $145 a year per state. |
| CivicBand (1,243 places, full text) | Finds places, too late for a vote. Searched signed in on 2026-12-22: 19 places with kratom since August 24, 7 of them unknown to us, but nothing after October 19, though Whatcom County, which they cover, discussed kratom in December. The owner's account has a saved search that emails the owner new hits. The API takes one town at a time, and their server still refused our new key that day (`CIVICBAND_API_KEY`; their page says "last used: never"), so no script uses it yet. |

So: the news net rings, and the reading zooms in on that place and its neighbors.

| Piece | Where | What it does |
|---|---|---|
| Which places | `scripts/lib/hot-places.mjs`, `hot-places-db.mjs` | Places where kratom came up in 120 days (a pending vote, a meeting, a story, a sighting), then every government within 25 miles, nearest and newest first. Map: `lib/geo/us-governments.json` (Census, rebuilt with `build-governments.mjs`). |
| Any website | `scripts/lib/town-site.mjs` (vendor `website`, mig 0366) | Home page, the links that say agendas or notices, then files dated from 45 days back to 45 ahead. At most 12 pages and 8 files. Obeys robots.txt on every host, its crawl delay included; no answer from robots.txt counts as a no. CivicWeb portals (Everson, Sequim) are closed to every script, so those two are read by hand. |
| Daily read | `scan-open-agendas.mjs --sites` (`town_site_scan`, verified) | Every day where kratom has come up, once a week elsewhere. To be published without a person the file must name the place, print the day, say which body meets, read like an agenda, and list kratom on the docket (`agendaDoubt`). Anything less waits for review. |
| Old votes | `oldRecordStarts` in `open-agendas.mjs`, every reader | A packet carries the last meeting's minutes, and those repeat its agenda. On the first run Bannock County, ID looked like a vote that day; it had adopted the ban a week before. Kratom found only in such a record is noted, never filed. |
| New finds | `scripts/lib/new-finds.mjs`, both daily scans | Kratom in a document of a meeting that is over reaches no queue. If nothing on the site covers that town (no watch, meeting or approved alert), the owner gets one note per run with the quote and the link. Never filed as an alert: the queue can approve one on its own, and members would hear of a vote that is over. |
| Put off | `scripts/lib/put-off.mjs`, both daily scans, the big-city scan and the web search | Stoddard, NH listed "Kratom ban request – Table until next meeting" for December 28, 2026, and the scan published it. An item its own agenda puts off (tabled, continued, postponed to a LATER day, deferred at someone's request, withdrawn) is no longer filed, so no member is told to turn up. The owner gets one note with the words and the link. A meeting already on the calendar stays there and is marked `[put off]` in its notes: a person decides. "Postponed FROM December 14" is being heard, and words of the item next door don't count. Tested on 349 real agendas. The big-city scan and the web search only log it. |
| Sightings | `agenda_sources.last_kratom_on` | The newest dated document naming kratom, past ones included. It makes the place hot before any news story does. |

**A meeting's date and hour print where it is held** (`src/lib/meeting-time.ts`,
emails in `fmtMeetingTime`). Pages used the server's UTC clock, so Pocatello's
6 PM on November 5 read "November 6, 1:00 AM". `time_tba` = only the date is
known: `meeting_at` is then local noon, pages say "time TBA", calendars get an
all-day entry, and nothing says "live". Never print `meeting_at` any other way
(`tests/meeting-time.test.ts`).

A law's start date found in the news is not a meeting and is no longer filed as one.

## State bill moves and hearings (2026-12-11, PJ round 6)

On 2026-12-10 New Jersey's S2271 ("CJ's Law") passed the Senate Law and Public
Safety Committee and members heard nothing. LegiScan stored the action within a
day, but the bill-action trigger (0076/0196) knew none of NJ's words for it:
"Reported from Senate Committee", "Reported out of Assembly Committee",
"Approved P.L.". Migration 0351 added them.

| Piece | Where | What it does |
|---|---|---|
| NJ daily pull | `scripts/sync-nj-bill-history.mjs`, cron-daily after the LegiScan sweep (`sync_nj_bill_history`) | Reads NJ's keyless `billDetail/billHistory/<BILL>/<SESSION YEAR>` for every active NJ bill and writes new actions to `bill_actions` (source `nj_leg`). The trigger raises the alert; `push-critical-alerts.mjs` tells NJ members within the hour, through the fan-out. `last_action` and status follow a bill that moved in the last 21 days. |
| Forward-only status | `promoteStatus` in `scripts/lib/bill-status.mjs` | A sync only moves a bill forward on the ladder. LegiScan's code 1 says "introduced" for a bill NJ shows reported from committee, and a flip back pings subscribers. LegiScan's sync uses it too. |
| Hearing heads-up | `scripts/lib/bill-hearings.mjs`, table `bill_hearings` (0351) | NJ: committee agendas 21 days out (`calendarEvents` + `liveProceedings/billsOnAgenda`). All states: LegiScan `getBill`'s `calendar`, read by `sync-bills-via-legiscan.mjs` at no extra query cost. Key `<state>:<bill>:<date>`, so a hearing reported by both sources, or on both twin rows, alerts once. Alert: `bill_event`, severity `alert`, approved, `action_required` false (no auto-campaign), only on active anti/pro bills, only while the hearing is still ahead. |
| All-states agendas (2026-12-13) | `scripts/sync-openstates-hearings.mjs`, cron-daily job `openstates-hearings` (`sync_openstates_hearings`), mig 0353 | LegiScan's calendar is only read when a bill's change_hash moves, so it can see a hearing late. This reads OpenStates `GET /events?jurisdiction=<st>&after=<today ET>&before=<+21 d>&require_bills=true&include=agenda` for each state that is in session (`legislative_sessions` not sine die) and has a bill that can still be heard (active anti/pro, not finished, `session_sine_die` false). NJ goes last because its own agendas cover it. Agenda bills match by number, and S/SB, H/HB and A/AB count as one ("S 59" in OpenStates is NC's "SB 59"). A number from another session (OpenStates' session label, or a date outside the row's session years) is skipped. Matches go through the same `recordHearings` with source `openstates`. Budget: its share of the shared key is 50 calls, least recently read states first, and it stops at the first daily-limit answer (see "The OpenStates key budget"). It runs first; the other OpenStates jobs wait for it. Notes carry `openstates_calls=`. |

Tests: `tests/bill-hearings.test.ts` (fixtures are NJ's and LegiScan's real
answers for S2271 on 2026-12-11), `tests/openstates-hearings.test.ts` (the
12-10 NJ meeting as OpenStates listed it), `tests/bill-status.test.ts`.

Traps found building it:
- `resolveLocality`'s no-evidence fallback returns `corroborated: true` with
  confidence "low". Pin on confidence "high" only.
- An alert summary once said "Jackson County, Kansas" about a Missouri story, and
  the same story was saved twice under KS and MO. A likely (unpinned) state can be
  wrong, which is why it never messages members.
- `local_vote_outcomes` has duplicate and late vote dates (Naperville 09-03 and
  10-09; Rensselaer 09-22 and 10-21; "Hannibal, HI"). The scoreboard counts them
  as they are.

## The OpenStates key budget (2026-12-14)

The key allows 250 calls per UTC day, and refused calls count. On 2026-12-13
the daily jobs asked it for about 340 ("exceeded limit of 250/day: 339"). The
sponsor sync re-read all ~150 tracked bills every day, the journey enricher
retried the same 30 never-found bills, and the jobs ran side by side into the
key's limit of about 10 calls a minute. The sweep and the vote sync read those
per-minute refusals as "today's quota is gone": the sweep reached 1-3 of 51
states a day, and the vote sync was refused every day from at least 12-10.

| Job (order in cron-daily) | Share | What it visits first |
|---|---|---|
| `openstates-hearings` | 50 | in-session states with a hearable bill, the least recently read first |
| bill sweep (`legiscan-wide-pass`) | 60 | one combined query per state (`SWEEP_QUERY`), only bills updated since that state's last sweep minus 2 days: all 51 states in ~51 calls |
| vote sync (`legiscan-wide-pass`) | 25 | state bills with a bill number and no votes; a no-vote bill again after 7 days or as soon as it moves |
| `sync-bill-sponsors-all` | 30 | never read, moved since, read 14+ days ago, or missed 7+ days ago |
| `enrich-bill-journey` | 20 | bills with no journey, never read first; not found again after 14 days |

Together 185 of 250; the rest is the reserve for manual runs and the admin
buttons. Every call goes through `createOpenStatesClient`
(`scripts/lib/openstates-budget.mjs`): 7 s apart, at most the job's share, the
first daily-limit answer ends the job, a per-minute answer waits 65 s once.
Each job records its visits in `openstates_checks` (migration 0354) and its
spend in its `scraper_runs` notes (`openstates_calls=N refused=M`). Local
ordinances and administrative actions are skipped (`isLegislativeIdentifier`):
OpenStates does not carry them. A job rerun the same day finds nothing due.

Traps found:
- OpenStates' `q` takes web-search syntax: `kratom OR mitragynine` is one call
  (NY 12-14: 39 bills, vs 36 + 12 for the two words apart). `updated_since`
  works on `/bills` (NY since 11-15: 7 of 39).
- A comma-joined `include` is a 422. The bill page sent one on every
  cache-miss render, so it never showed OpenStates data and still spent a call
  each time. The lookup is gone; its actions, sponsors and versions come from
  the database.
- openstates/people (keyless) already supplies people and committees. What the
  daily jobs still ask the key for (searches, sponsorships, roll calls,
  agendas, versions) is bill data, which that repository does not carry. Plural
  Policy's bulk session files have it, but now need a signed-in account.

Tests: `tests/openstates-budget.test.ts` (shares fit the key, the workflow
passes each share and runs the jobs in order, every scheduled caller uses the
client, no page calls OpenStates, refusal handling, rotation).

## Letters: rounds, address reports, setup pop-up (2026-12-11, PJ round 5, #1251)

**Writing again.** One rule decides "already sent" everywhere (one-off sends,
one-click batches, the badges): `lockedTargets()` in
`src/modules/campaigns/resend-cooldown.ts`. A letter locks that official for
that campaign until the official's email changes, 60 days pass, the bill
records a new action (once the send is a week old), or a campaign admin or
leader presses **Start a new round** on `/admin/campaigns/<id>/edit`
(`campaigns.round_started_at`, migration 0347). Locks are per campaign, so a
new campaign is never blocked by letters sent on an older one. Why: the
"already sent" entry in `docs/DECISIONS.md`.

**Wrong address.** An official's page asks "Did their auto-reply ask you to
write to another address?" under the contact list. The report goes to
`/admin/address-reports` (`official_address_corrections`, reporters shown only
as a count). Nothing changes until an admin with `edit_legislators` presses
Apply. Apply sets the new email and appends an "Email corrected" line to
`verified_sources_md`; `rejectedEmails()` reads that line, so later syncs and
the roster checker never put the old address back. The email change also
reopens the lock above for that official.

**Letter wording.** Personalize and the send-time checker refuse a line that
counts 7-OH concentrates, pseudoindoxyl or synthetic analogues as kratom
(`src/lib/kratom-conflation.ts`). In banned states, Personalize writes plain
past tense ("I used kratom for four years") and strips "before the ban"
phrasing (`dropBanTiming()` in `src/lib/use-admission.ts`).

**Nothing made up about the member.** Personalize and the alert response letter
(`rebuttal-actions.ts`) go through `inventsInLetter()` in
`src/modules/compose/letter-facts.ts` (2026-12-21). It compares the AI's lines
with the member's own story, stakes, years and advocate type, and refuses kratom
use, a length of time, a health reason, family, a job or military service they
never mentioned, plus any bill number or statistic nobody gave it. The campaign's
own wording never counts against a draft. A sentence it refuses is swapped for the
member's own words (`letter-repair.ts`, next paragraph). With no story, years or telling advocate type, the alert
page doesn't ask the AI at all. Why code and not only the prompt: told "never
fabricate", the model still turned "advocate type: veteran" into twelve years in
the Army and chronic pain.

**Repaired, not thrown away.** When a draft breaks a rule, `letter-repair.ts` takes
out the sentence that did it and puts one or two sentences from the member's own
story in its place (2026-12-22, owner; `docs/DECISIONS.md`). If the rest doesn't
hold up, Personalize leaves the letter as it was, and the other two give the plain
letter with those same words in it. The note above the letter says which one it is
(`draft-note.ts`). Borrowed sentences never carry health claims or private troubles.

**Banned states.** The AI letter to one official, a council or a committee and the
alert response letter follow safe mode through `src/modules/compose/letter-safety.ts`
(2026-12-22; rules in `docs/DECISIONS.md`). The AI reads the story with the unsafe
parts already out (`tellable()`). Then each sentence is reworded, checked that it is
safe to sign, and checked for made-up facts, both as written and as reworded. The
shared wording list (`src/lib/use-admission.ts`) also covers "I take plain leaf
kratom", "I drink kratom tea" and selling. Tested on the site's model with made-up Louisiana members: told not to, it
still wrote "I take plain leaf kratom in the mornings" and named their city to a
Mississippi senator, so the code decides and the prompt only helps.

**Setup pop-up.** `SetupRefresher` (in the root layout) shows members who
aren't set up, or who come back after 7+ days, a three-step card: connect your
email, how Personalize works, proofread. At most weekly, with "Don't show
again"; state is in localStorage (`src/lib/setup-refresher.ts`). The dashboard
tutorial list can reopen it. The campaign letter box now opens expanded.

Tests: `tests/letter-wording-round5.test.ts`,
`tests/letter-rounds-round5.test.ts`.


---

# History: merge-window notes

## Recent wins (2026-12-12, PJ round 6)

A compact strip on the home page (under the hero) and on /campaigns shows the
three newest wins; `/wins` lists the last 12 months by local votes, state ban
bills and new state laws. Every line links its source, and bills also link our
own page. What counts is in `docs/DECISIONS.md` ("What counts as a recent
win"); the rules are `src/lib/recent-wins.ts`, read through
`src/lib/recent-wins-data.ts` (anon client, R2 snapshot `recent-wins/v2` 1 h,
`unstable_cache` 15 min), so no page reads cookies for it.

Local wins need `local_vote_outcomes.measure_kind` and `instead_of_ban`
(migration 0352). The extractor sets `measure_kind` from the headline;
`instead_of_ban` is set by hand from sources. The first such row is Dawson
County, GA: a ban was proposed for a Dec 3 hearing, and the board adopted
counsel's revised ordinance 3-0 (age and display rules, license penalties).

Why the pipeline missed Dawson: Google News had both Dawson County News
stories, but no query matched them. The state queries need the state's name in
the text and a paywalled lead never says "Georgia"; the national local queries
need "city council", "ordinance" or "county commission"; and the broad local
phrasings hit Google's 100-item cap over a year. `sync-news-rss.mjs` now also
asks `"kratom" county` and `"kratom" city` over the last 7 days in the FED
scope. The extractor also reads "tightens" and "commissioners" headlines.

## Bill reading, letter wording and saved wording (2026-12-19, PJ)

- **A long bill is read whole.** `scripts/lib/bill-text-reading.mjs` gives the AI
  the opening plus every passage that names kratom or its alkaloids. Readers used
  to stop at 4,000 to 14,000 characters, so KS HB 2765 (7-OH added at character
  19,056) read as "never mentions it".
- **One reading wins.** `classify-bill-substance.mjs` owns `substance_targeting`.
  `enrich-bill-journey.mjs` no longer overwrites it; new text hands the bill back.
  A reading tagged `editorial` was checked by a person and is never redone.
- **Not about kratom.** A bill tagged pro or anti goes neutral when the whole text
  we hold never names kratom. Active bills go through it daily;
  `npm run classify:substance -- --untag [--dry-run]` covers ended ones too.
- **Recent wins uses the reading, not the tag.** "Ban bill did not pass" needs a
  reading that says the leaf or mitragynine is banned or scheduled. A bill that
  only limits sales is not called a ban.
- **The which-products paragraph** in auto-written letters lives in
  `scripts/lib/letter-scope.mjs` and in the `campaign_templates` rows (migration
  0362). Change both; `tests/letter-scope.test.ts` holds them together.
- **My saved wording** (`/account/email-presets`, once "Email tone presets"): the
  "Use my saved wording" button sits above the letter in the campaign editor and
  both compose windows. It fills in the member's details, leaves their home out in
  safe mode, and has Undo. The tone and default settings never did anything.
- **The draft for one official, a council or a committee** (`default-letter.ts`,
  2026-12-21) is neutral and uses the same which-products paragraph as the
  campaign letters. It takes a side on products only when the member's own
  profile does: `profiles.kratom_focus` (leaf, extract, seven_oh; migration 0364)
  and `profiles.seven_oh_stance`, turned into a sentence or two by
  `product-position.ts`. It says what they want, never what they use. "Draft with
  AI" gets the same position, and may also follow what their own story says.
  With nothing personal on the profile it returns the plain letter without
  calling the AI, and `draft-check.ts` refuses a sentence that claims use or years
  the member never told us about (the site's model made both up).
- **Every other letter follows the same rule** (2026-12-22): the alert response
  letter (it used to open with "Opposition:" on every alert and argue for the leaf
  and against 7-OH for everyone), the five ready-made letters, where
  `{{my_position}}` is the member's own position and stays empty without one, the
  starter text for a group's template, and the lines a briefing suggests saying to
  an official. Both AI drafters share one rule, `PRODUCT_RULE` in
  `product-position.ts`. `tests/neutral-alert-letter.test.ts` holds them to it.

## Live hearings on our own pages (2026-12-15, migration 0356)

Owner, 2026-12-15: every kratom hearing should play live on iKratom as it happens. The Senate Judiciary hearing that day had no page, no video and no notice; this is the fix.

- **One row, one page.** `live_events` (flat, RLS public read of active rows, admin write) drives `/live/<slug>`: the official video player, the officials to call, a call script, the one-click campaign, and the write-up (`body_md`). A new hearing, or the recap of one, is a row edit, never a build. `/live` lists them all.
- **The player is allowlisted twice.** `safeEmbedUrl()` in `src/lib/live-events.ts` only lets the Senate player (`www.senate.gov/isvp`), YouTube embeds and Vimeo into the iframe, and the CSP `frame-src` lists the same hosts. A test fails if the two drift. Senate committee hearing pages embed `senate.gov/isvp/?comm=<committee>&filename=<committee><mmddyy>`; the same URL plays live and then the replay.
- **The call list** reads `legislator_committees` by exact `committee_name` (plus `official_role`), so the roster is written by the same job that writes the event. A signed-in member's own state is picked from `/api/me` and their officials move to the top. Each card has the phone (tap to call), the email or contact form, and the intel brief.
- **The site-wide bar** (`LiveNowBar` in the root layout) reads through the cookieless anon client, cached 15 minutes (the same window as the emergency banner beside it, so pages stay static). The client half decides by the visitor's clock: "Coming up" from 24 hours before, "LIVE NOW" while it runs (4 hours when no end is posted), then the replay until `feature_until`.
- **Closing a bar** (PJ round 7; both this bar and the emergency banner). What is remembered is the notice, never the place: the key is made from what it says (`src/lib/closed-notices.ts`), so a new, edited or re-posted notice always shows. "Coming up", "Live now" and "Watch the replay" are three notices. The emergency banner is one reused row, so its key also holds `site_config.emergency_started_at`, stamped by a trigger when it is switched on (0369). Closes are kept in `localStorage` for everyone and in `hidden_items` for members, read back through `/api/me`. An inline script hides a closed banner before the first paint, so pages stay static.
- **Adding one:** write `scripts/live-events/<date>-<name>.json` and run `node --env-file=.env.local scripts/live-event-upsert.mjs <file>` (dry run), then `--apply`. Every roster member must match exactly one active official by last name and state, or nothing is written.
- **Found automatically (every 2 h, `scripts/discover-live-hearings.mjs`, source `discover_live_hearings`):** 14 days ahead, three keyless sources, parsers in `scripts/lib/live-hearing-sources.mjs`:
  - **Senate:** `senate.gov/general/committee_schedules/hearings.xml`. A kratom title (`KRATOM_RE`: kratom, 7-OH, mitragynine and the like) gets a page with the Senate's own player embedded, plus the full committee roster from senate.gov's membership page written to `legislator_committees`, so the call list fills itself.
  - **House:** `docs.house.gov` day calendar and meeting page. The calendar has no player, but each committee schedules its YouTube stream days ahead under the hearing's title, and the channel's keyless feed lists it. `HOUSE_CHANNELS` maps each committee to the channel its own site links (read 2026-12-15); `matchHearingVideo` takes the earliest video in the 30 days before the hearing whose title is the same, or shares nearly all the content words of the shorter title (at least four). Generic titles like "Full Committee Markup" only match exactly. No match yet means the page links the notice; a later run adds the player, and a player once found is never taken away. Science's channel looked stale on 12-15, and Ethics, Intelligence and the China select committee have none.
  - **States:** our `bill_hearings` rows with a known time (NJ agenda, LegiScan calendar, OpenStates events): one page per committee meeting, with that state's committee members if we have them.
  - It inserts new pages and lets the source move a known page's time, player and links. It never touches a page a person made (`source = 'manual'`) and matches one by body and start time, so a hand-made page is never doubled. A Senate meeting that is dropped or postponed is set inactive.
  - Each new page sends the owner and admins one notice and clears Cloudflare's copy of `/`, `/news` and `/live`. **Members are never messaged from here:** announcing a hearing is a mass send and waits for the owner.
  - `--dry-run` reads and prints. `--match "<regex>"` tries the whole pipeline on any title and is always a dry run.
- **Watch-party chat (#1295, migration 0357).** Owner, 2026-12-15: watch together with a chat beside the video, like YouTube's live chat. `live_event_messages` is one flat table on the group-chat pattern (`LiveChat.tsx`, `LiveChatLine.tsx`, actions in `src/modules/live/chat-actions.ts`). It sits beside the player on a wide screen and under it on a phone.
  - **Who sees what.** Anyone reads the chat of an active page. Signed-in members post from a day before the start until `feature_until` (a week after the start when that is unset; `live_chat_open()` in SQL, `chatWindow()` in TS, and a test pins them together). After that the chat stays as the record. Live updates and the "N members here now" count run over realtime for members only, so visitors never take one of the free tier's realtime connections.
  - **Replay stamps.** A line posted in the first 12 hours after the start shows how far in it came (`1:02:33`, `chatOffset()`), so the chat reads against the replay.
  - **Safety.** `@handle` only. No selling (`sellingIssue`), no links in a member's first day, 10 lines a minute and 300 a day, no repeats within a minute. The author or an admin deletes; there is no edit. Every line but your own is reportable (`live_chat_message` on the one report system); `/live/go/<id>` opens a reported line for moderators.
  - **Proof.** `tests/sql/live-chat.sql` (`npm run test:db`) proves the RLS live and rolls back: anon reads but never posts, members can't post as someone else or after the close, inactive pages are hidden, admins remove lines, reports land.

## Tutorials and the guided tour (2026-12-19)

- **The tour** (`src/modules/tutorials/`): one tour for everyone, with an extra
  step for shops, health professionals, leaders and admins. It starts by itself
  on `/dashboard` once per member for each version. `SITE_TOUR` in
  `tour-steps.ts` is the version, stored in `profiles.tour_seen`. **To make
  everyone see it again, change that key.** Nothing is written in bulk.
- **Reset all tutorials** (dashboard, Settings, `/tutorials`) empties
  `tour_seen` and clears the per-device tips listed in `reset-device.ts`. A new
  first-time tip that remembers itself on the device goes on that list.
- **The guides** are `/tutorials`, `/tutorials/[slug]` and
  `/tutorials/pictures` (every picture to save, every guide's words to copy).
  The words are in `guides.ts`. The saved pictures and copied words carry no web
  address, because Reddit blocks posts that mention it.
- **The pictures** are never edited by hand. `scripts/tutorial-shots/shots.mjs`
  names each screen and what each number points at. To retake them after a
  screen changes: start `serve.mjs` (a local copy of the site with a made-up
  member, which can't write to the real database), then run `shoot.mjs`. The
  circles and arrows are drawn on the page (framer-motion), so a clean picture
  and a marked one come out of the same run. `tour-sheet.mjs` puts every step
  of the tour on two pictures (phone and computer) for someone to review.
- **Google's sign-in screens are drawn** (`scripts/tutorial-shots/drawn.mjs`),
  since a real photo shows a real address. They keep Google's button words, say
  "A drawing of Google's screen", and put iKratom where Google shows our web
  address. Parts 1 to 3 use phone pictures, because that is what members use.
- `tests/tutorials.test.ts` fails on a dead link, a missing picture, a mark
  outside its picture, or a reset key nothing uses.
- **Light mode** now swaps the pale and dark ends of every color (`globals.css`).
  Before, red, amber and blue text was unreadable on white.

## The Help tab (2026-12-19)

- **What it is** (`src/modules/help/`): a Help tab on every page. A member asks
  in plain words and gets a short answer, a button to the right page, and the
  picture guide for it. Colors, phone alerts and reminders can be done right in
  the panel. "Ask a person" sends the question to `/feedback`.
- **The facts live in `topics.ts`**, one short note per thing the site does.
  **When you change or add a feature, change its note.** The AI may only answer
  from these notes, so a wrong note is a wrong answer.
  `tests/help-assistant.test.ts` checks that every link and guide exists, and
  that real questions find the right note.
- **The AI is a bonus, not a need.** `match.ts` finds the notes without it, and
  that is the whole answer for visitors and whenever the AI is out of turns.
  Members get the AI: Groq only, its own model (router tier `help`), 20
  questions a day each and 95 for the site. Nothing asked is stored.
- **Reminders are read by code, not by AI** (`when.ts`). The AI got "Monday"
  wrong in testing. Nothing is saved until the member presses the button.
- **"Set up next"** (`next-steps.ts`) shows up to three things the member hasn't
  done, from their own account. "Not for me" hides one on that device.
- **Two reminder bugs fixed with it:** a reminder for a letter linked to the
  letter's id, which is "not found" (`scripts/lib/reminder-link.mjs`; old links
  now redirect), and the button promised an exact time when the job runs every
  two hours.

## The 2026-11-25 merge window

One production build (18:42 UTC, `cbb0ef7b`) carried everything merged since
11-17 except #1166. That included the ik mark, the media Top 5, link sharing,
the signup queue, roles, and the group and DM fixes. Patch note:
`/whats-new/2026-11-25-update`, published from the database with its ledger. The
older daily drafts (11-18 to 11-24) are superseded, so don't publish them.

- **The digest switches are on** (#1201): `GROUPS_IN_DIGEST` and
  `CADENCE_LINKS_LIVE` waited for that build.
- **Retired AI providers are skipped** (#1199, `scripts/lib/ai-retired.mjs`):
  Cerebras, Mistral and GitHub Models. Name one in `AI_PROVIDER_ORDER` to bring
  it back. Cloudflare answers again with `enable_thinking: false`.
- **Local news:** the federal news queries now include city council, ordinance
  and county commission searches, because local papers often never name their
  state.
- **A quiet run is still a run:** a job with nothing to do must still write
  `scraper_runs`, or the staleness check calls it silent. That happened to
  `classify_bop_findings_ai`, fixed in #1200.

## The 2026-11-26 merge windows

Two production builds, both fired by the trunk through the Netlify API:

- **20:11 UTC (`4b2168bd`):** the Share it box (#1208, migration 0335), the
  leader walkthrough (#1209), the Coming-next box on ledger notes (#1210), the
  election re-checks (#1207), and the error-report scrub (#1212): Sentry events
  no longer carry cookies, IP addresses or query strings. The 2026-11-25 note
  was updated and its alert went to every member.
- **22:12 UTC (`37c21b58`):** the Lounge controls, B8 phase 1 (#1213, migration
  0336). A closed or backgrounded Lounge drops its realtime socket, because the
  free Supabase plan allows 200 at once.

What the day taught:

- **A ledger note shows only its ledger and its "Coming next" section.** Body
  text outside that section never renders (#1210), so member-facing lines go in
  `patch_note_items`.
- **`tests/rls.test.ts` is opt-in** (#1214, `RLS_TEST_DB=1`). Run against
  production, it left 10 fake "User A / User B, Sandbox, OK" members behind,
  because deleting a user times out there. Use `scripts/rls-pentest.mjs`.
- **Deleting an account times out** at the 10-second statement limit: 67 foreign
  keys to users and profiles have no index. The index fix waits for the owner.
- **Name `anon` when you revoke a function** (#1215, migration 0337). Supabase
  grants EXECUTE on new functions to `anon` by name, so `from public` leaves
  them callable signed-out. The advisor baseline is now 129, and
  `tests/migration-anon-execute.test.ts` fails a migration that repeats it.
- **Members' details go to Groq only** (#1211, merged, owner decision 11-26).
  The scheduled jobs follow it from merge. The site and the rewritten
  `/privacy` follow at the next build, which waits for the 12-05 credit reset
  (85% spent after these two builds).

