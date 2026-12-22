// cron-pager-registry.mjs — THE canonical source list for the self-pager
// (check-cron-staleness.mjs). Extracted from an inline block on 2026-07-16 so
// tests/cron-pager-registry.test.ts can statically assert that EVERY source
// registered here is actually written by some script/route (and flag phantom
// entries that fake coverage). The hand-maintained inline mirror is exactly
// how the verify_news_body cadence bug + three phantom weekly sources crept in.
//
// Format: { source, interval_hours, system, cadence }. `source` must match the
// EXACT string the producing script writes to scraper_runs.source — NOT the
// workflow step name. A source past 3× interval_hours pages the owner.
export const REGISTRY = [
  // hourly-class (cron-hourly.yml; cadence widened to 2h during the 2026-07
  // egress diet — 4h registered interval → 12h silent threshold still fits)
  ...["sync_news_rss","classify_news_policy","push_critical_alerts","push_state_news",
      "scrape_protectkratom_org","correlate_news_to_bills","auto_campaign_from_alert",
      "promote_alert_to_bill","extract_local_meta","seed_bill_officials",
      "auto_post_bills_to_forum","post_bill_alerts_to_discord",
      "push_bill_actions_to_actors","resolve_news_urls",
      // fire_waves = /api/cron/fire-waves — the SOLE push/email delivery path.
      "fire_waves",
      "fanout_bill_reminders",
      // The durable send queue's worker. If this goes silent, users' queued
      // campaign email stops leaving and NOTHING else notices — the batches
      // just sit at "sending" forever. interval 4h against a 2h cadence.
      "drain_send_batches",
      "dedupe_news_by_title",
      "extract_news_officials",
      "extract_news_events",
      "auto_approve_meetings",
      // Before the Vote (0341): reads new local alerts for pending votes and
      // gives in-state members the heads-up. Silent = bans pass unannounced again.
      "watch_pending_votes",
      // Live hearings (owner 12-15): finds kratom hearings 14 days ahead and
      // makes their /live pages. Silent = a hearing streams without us again.
      "discover_live_hearings",
      "auto_approve_campaigns",
      // Registered 2026-07-16 (audit): user-facing hourly automations that
      // previously wrote no telemetry — a silent death was undetectable.
      "fire_custom_reminders",
      "extract_bills_from_alerts",
      // Registered 2026-07-22: the HOSTING failsafe. check-egress-usage watched
      // Supabase bandwidth and reported "healthy" while Vercel's CPU meter sat
      // at 301% and the site served 402 for ~18h. This one checks the live URL
      // itself, so it catches causes we haven't instrumented — including the
      // next unknown one. Hourly because an outage found a day later is an
      // outage nobody caught.
      "vercel_watchdog",
     ].map((source) => ({ source, interval_hours: 4, system: "gh-hourly", cadence: "every-2h" })),

  // LegiScan in-session pass: on the 2-hourly cron but self-gated to every 6h
  // (--min-gap-hours 6) to fit the real 10k/month cap (2026-10-28).
  { source: "sync_bills_legiscan_priority", interval_hours: 8, system: "gh-hourly", cadence: "every-6h" },

  // daily
  // verify_bill_status_ai RETIRED 2026-06-11 (de-Gemini/free-tier policy).
  ...["auto_resolve_sync_discrepancies","sync_legislator_donors",
      "sync_bill_sponsors","sync_bills_legiscan_all","sync_lda_kratom",
      // NJ straight from the legislature (PJ round 6): bill moves the same day
      // and committee agendas ahead of the vote. Silent = CJ's Law moves unannounced again.
      "sync_nj_bill_history",
      // OpenStates committee agendas, every in-session state: "hearing set"
      // heads-ups ahead of the vote. Silent = hearings go unannounced outside NJ.
      "sync_openstates_hearings",
      "usaspending","regulations.gov","courtlistener",
      "senate_stock_watcher","house_stock_watcher",
      "generate_state_briefing",
      "sync_committees_openstates","draft_legislator_stance",
      "discover_municipal_meetings","fire_meeting_reminders","fire_voting_reminders",
      // Keeps "who decides" true after elections (ended terms, stale checks).
      "refresh_local_rosters",
      "scan_legistar_tenants","scan_granicus_tenants","sync_research_pubmed",
      // Smaller cities' own agendas, and the daily look for start times still TBA.
      "scan_open_agendas","scan_town_sites","check_meeting_times","discover_agenda_sources",
      "align_bills_to_research",
      "openstates","detect_bill_clusters",
      "classify_bill_substance",
      "derive_state_status",
      "sync_legistar_officials",
      "discover_legistar_tenants",
      "fire_daily_brief_push",
      "render_daily_brief_audio",
      "extract_news_content",
      "summarize_news",
      "generate_news_digest",
      "feed_news_from_alerts",
      // Runs DAILY (was mis-registered hourly → daily cry-wolf; fixed #817).
      "verify_news_body",
      "queue_due_state_flips",
      "daily_stale_campaign_cleanup",
      "cleanup_pending_campaigns",
      "reject_wrongstate_pending_alerts",
      "dedupe_pending_alerts",
      "expire_rotating_campaigns",
      "locality_state_audit",
      "review_lapsed_items",
      "find_press_contacts",
      "backfill_bill_status",
      // /videos (mig 0260): orgs' + creators' YouTube uploads and upcoming lives.
      "sync_community_videos",
      // Fact-integrity watchdog (added after the 2026-08-28 false-ban incident):
      // cross-checks published federal scheduling claims against the Federal
      // Register. Silent = nothing is checking our facts but our readers.
      "audit_federal_claims",
      // Moved off the owner's PC to GitHub Actions 2026-09-05 — it is a cloud
      // daily now, not a local-box source. Was silent 53 days.
      "translate_content",
      // Repairs alert source_url from resolved news URLs; the auto-approver's
      // require_source gate depends on it (2026-09-05).
      "backfill_alert_source_urls",
      // Registered 2026-07-16 (audit): the OpenStates bill sweep is the ONLY
      // last_action refresher for non-LegiScan bills (all NY bills) but wrote
      // no telemetry of its own — the shared "openstates" label stayed fresh
      // via sibling scripts, masking a dead sweep.
      "openstates_bill_sweep",
      // Bill journeys (version text via OpenStates, then the AI router). Wrote
      // no telemetry until 2026-12-14, when it joined the key's budget.
      "enrich_bill_journey",
      // Playwright BoP subset (KS/NH/MA/AR) — no independent signal before.
      "bop_browser_scrape",
      // Every other BoP source (2026-10-21). Was walked only by the dropped
      // /api/cron/daily-sync route, so it died silently for 3 months.
      "bop_html_scrape",
      // Officials-turnover engine (2026-10-21): daily roster diffs that retire
      // departed legislators and add new ones. Silence here means stale rosters.
      "state_roster_diff",
      "congress_roster_diff",
      // Contact fields of sitting state legislators (2026-11-11). Silent =
      // emails go stale again and letters bounce.
      "state_legislator_contacts",
      // BoP pipeline layers + intel scrapers given writers 2026-07-16 (were
      // cron-registry phantoms writing nothing).
      "parse_bop_pdfs",
      "classify_bop_findings_ai",
      "classify_donor_industries",
      "scrape_utah_lobbyist_registry",
      // The never-restricted-again failsafe: daily egress budget check that
      // pages the owner at 50/75/90% of the free-tier 5GB (2026-07-16 incident).
      "egress_watchdog",
      // Read-only count of contradictions in production data (2026-12-12):
      // pages when one rises. Silent = accuracy debt grows unseen again.
      "check_data_invariants",
     ].map((source) => ({ source, interval_hours: 36, system: "gh-daily", cadence: "daily" })),

  // weekly
  // The weekly committee-sync + stance jobs write the SAME sources as their
  // daily counterparts (monitored above). The old weekly-only phantom names
  // were removed 2026-07-16 — no script ever wrote them.
  // broadcast_whats_new left on 2026-11-05 and must not come back: the push now
  // runs only when the owner approves one, so silence there is normal.
  ...["sync_nonprofit_990s","official_portraits_sync",
      "state_portraits_bulk","bill_topics_classify",
      // Federal term start/end from unitedstates/congress-legislators (keyless).
      // Added 2026-09-06 — coverage was 0% before it.
      "backfill_term_dates",
      // State term starts from the openstates/people roster (keyless). Added
      // 2026-09-07 — term_start_date was 0% at every tier before these two.
      "backfill_state_term_dates",
      // Whole-state county boards from official directories (deterministic,
      // keyless). Added 2026-10-09 with North Dakota: 7 -> 53 counties.
      "seed_county_directories",
      // Wayback portrait recovery (portrait-sync.yml) — was unregistered.
      "portraits_wayback",
      // weekly_self_review UNREGISTERED 2026-12-04: the job is PAUSED (if: false
      // in cron-weekly.yml since 2026-11-06, at the owner's request: its report
      // would be public), so its silence is expected and paged for nothing on
      // 11-28. Register it again when it gets a private destination and runs.
     ].map((source) => ({ source, interval_hours: 216, system: "gh-weekly", cadence: "weekly" })),

  // vercel (different system, but still monitorable)
  // Re-homed 2026-07-26 (Vercel → Netlify migration): declared in vercel.json
  // "crons", which only Vercel ran. Now an HTTP step in cron-daily.yml. The
  // source string is unchanged (the route writes it); only the system label
  // moved — mislabelling would send a future debugger to the wrong platform.
  { source: "reverify_local_officials", interval_hours: 36, system: "gh-daily", cadence: "daily" },
  // `vercel_daily_sync` REMOVED 2026-07-26 — deliberately no longer invoked.
  // /api/cron/daily-sync can't finish inside Netlify's 30s function budget
  // (verified: 502), and its work is already done by sync-news-rss.mjs +
  // sync-bills*.mjs as node scripts. Keeping it registered would make the
  // self-pager cry wolf forever about a source nothing writes — exactly the
  // "phantom source" class this registry + its CI guard exist to prevent.

  // Long-tail officials drain (GHA q6h + owner-box nightly fallback).
  { source: "auto_fulfill_local_reps", interval_hours: 12, system: "github-actions", cadence: "daily" },
  // Grounded queue work — MOVED OFF THE BOX 2026-09-07 to
  // .github/workflows/cron-grounded-queues.yml (in-job SearXNG container,
  // twice daily). They only ever needed the PC because SearXNG lived there,
  // and the box had not run them in 55-66 days. 24h threshold now that they
  // fire 2x/day: a cloud job that misses a full day is a real failure, not a
  // sleeping laptop.
  { source: "verify_local_bans", interval_hours: 24, system: "github-actions", cadence: "daily" },
  { source: "sweep_locality_intel", interval_hours: 24, system: "github-actions", cadence: "daily" },
  { source: "clear_review_queues", interval_hours: 24, system: "github-actions", cadence: "daily" },
  // MOVED OFF THE BOX 2026-09-17 into topic-bills-sync.yml. The old comment
  // here said LegiScan's query API refuses GitHub Actions datacenter IPs
  // (6/6 connect timeouts) and so this could never move. Re-measured from a
  // runner with the real key (scripts/diagnose-cloud-gaps.mjs, run 35267836232):
  // getSearch answered 3/3 in ~100-126ms, 50 rows each, alongside the
  // getDatasetList control. Whatever blocked it in July is gone. If it ever
  // comes back the probe is the thing to re-dispatch before re-theorising.
  // Self-gated to every 6 days since 2026-10-28 (was nightly: ~1,500 LegiScan
  // queries a month against a 10,000 cap).
  { source: "sync_legislative_sessions", interval_hours: 216, system: "github-actions", cadence: "weekly" },
  // Federal kratom bills: nightly, 3 LegiScan calls (sync-federal-bills.mjs).
  { source: "sync_federal_bills", interval_hours: 36, system: "github-actions", cadence: "daily" },
  { source: "topic_bill_discovery", interval_hours: 216, system: "github-actions", cadence: "weekly" },
  { source: "ban_directory_leads", interval_hours: 216, system: "github-actions", cadence: "weekly" },
  // Roll calls for every pro/anti state bill still missing them, dead bills
  // included (owner 2026-12-08: an accurate vote record for every official).
  { source: "sync_bill_votes_backfill", interval_hours: 216, system: "github-actions", cadence: "weekly" },
  { source: "policy_orgs_watch", interval_hours: 216, system: "github-actions", cadence: "weekly" },
  // Weekly REINDEX CONCURRENTLY of bloated indexes (db-reindex.mjs, 2026-11-18).
  { source: "db_reindex", interval_hours: 216, system: "github-actions", cadence: "weekly" },
  // Free-AI research agents — MOVED OFF THE BOX 2026-09-07 into
  // cron-nightly-cloud.yml as their own jobs. They drive lib/tool-chat.mjs,
  // which runs the same tool-calling loop on local Ollama OR any free
  // OpenAI-compatible provider, so they no longer need the PC.
  { source: "auto_brief_campaigns", interval_hours: 48, system: "github-actions", cadence: "daily" },
  { source: "dossier_research", interval_hours: 48, system: "github-actions", cadence: "daily" },
  // Bill session-drift self-heal, the nightly job's LegiScan-verified step.
  // Writes a row every run (2026-10-31), so it is metered and watched.
  { source: "audit_bill_session_drift", interval_hours: 48, system: "github-actions", cadence: "daily" },
  // Still genuinely box-only: nomic-embed-text runs in local Ollama, and
  // session_prep writes into the owner's working checkout by design.
  { source: "session_prep", interval_hours: 72, system: "local-box", cadence: "daily" },

  // Moved to the cloud 2026-10-21 (bill-embeddings.yml, daily, Cloudflare bge-base).
  { source: "bill_embeddings", interval_hours: 36, system: "github-actions", cadence: "daily" },
  // Playbook-match alerts (intel step 2, 2026-10-23): the next step in the same
  // job. Writes a row every run, even when no bill moved.
  { source: "playbook_match_alerts", interval_hours: 36, system: "github-actions", cadence: "daily" },
  // Officials turnover (2026-10-23): which seats are on the next ballot and
  // when each changes hands. In cron-daily's roster-diff job, self-gated to
  // every 3 days, so 72h here pages after 9 silent days.
  { source: "seat_watch", interval_hours: 72, system: "github-actions", cadence: "daily" },
  // Its two daily siblings in the same job; both write a row every run, even
  // when nothing is due (before Election Day, or no handover today).
  { source: "election_results", interval_hours: 36, system: "github-actions", cadence: "daily" },
  { source: "official_rosters", interval_hours: 36, system: "github-actions", cadence: "daily" },
  { source: "turnover_swap", interval_hours: 36, system: "github-actions", cadence: "daily" },
  // Addresses for members the swap added without one (official pages only).
  { source: "newcomer_emails", interval_hours: 36, system: "github-actions", cadence: "daily" },
  // Settles every official whose check date has come (migration 0371). Last in
  // the same job; if it stops, nobody new becomes "not confirmed" either.
  { source: "settle_officials", interval_hours: 36, system: "github-actions", cadence: "daily" },
  // Nightly cloud chassis (cron-nightly-cloud.yml @ 08:30 UTC).
  { source: "state_executives_sync", interval_hours: 216, system: "github-actions", cadence: "weekly" },
  { source: "fetch_bill_texts", interval_hours: 72, system: "github-actions", cadence: "daily" },
  { source: "verify_stub_bills", interval_hours: 72, system: "github-actions", cadence: "daily" },
  { source: "check_legislator_email_domains", interval_hours: 216, system: "github-actions", cadence: "weekly" },
  // State legislators' emails vs each chamber's own roster page (2026-11-16).
  // Silent = an address the chamber spells differently keeps bouncing letters.
  { source: "check_legislator_rosters", interval_hours: 216, system: "github-actions", cadence: "weekly" },
  // Security sweep 10-30: rolled-back attacks on the row rules. Silent = a
  // regression could ship unnoticed.
  { source: "rls_pentest", interval_hours: 216, system: "github-actions", cadence: "weekly" },
  // Silent = a migration could add a security finding and nobody would compare it.
  { source: "check_security_advisors", interval_hours: 216, system: "github-actions", cadence: "weekly" },
  { source: "sync_elections", interval_hours: 216, system: "github-actions", cadence: "weekly" },
  { source: "extract_local_vote_outcomes", interval_hours: 72, system: "github-actions", cadence: "daily" },
  // Retention (B20, 2026-10-28). Silent = the database cap starts filling again.
  { source: "prune_retention", interval_hours: 72, system: "github-actions", cadence: "daily" },

  // ── The monitors themselves (registered 2026-09-16) ────────────────────────
  // Found by the reverse guard in tests/cron-pager-registry.test.ts: the layer
  // that watches everything else was the layer nothing watched. The guard flags
  // any scheduled script that writes scraper_runs and is not registered, which
  // is the right question to ask — but "writes scraper_runs" is not the same as
  // "writes it on every run", and one of the two it found writes only on the
  // exception path. See the egress_gate note below.
  //
  // egress_gate is DELIBERATELY NOT REGISTERED (was, 2026-09-16 → 2026-09-17).
  // It was registered on the belief that it "writes a row each time a gated
  // workflow starts". It does not: scripts/egress-gate.mjs inserts scraper_runs
  // ONLY on the DEFER path, and says so in its own comment — recording every
  // pass would add a row every two hours to the table this pager reads. So a
  // healthy fleet, which is the normal state, writes nothing at all, the pager
  // read that silence as death, and it paged the owner continuously for a gate
  // that was working perfectly. A monitor that fires when nothing is wrong
  // trains the owner to ignore the channel the real alerts arrive on, so it is
  // worse than no monitor.
  //
  // The failure it was MEANT to catch — the gate step being dropped from the
  // workflows, so nothing sheds load any more — is a static property of the
  // workflow files, not a runtime one, so it is now asserted at CI time by
  // tests/egress-gate-wiring.test.ts. That guard is strictly better here: it
  // catches the removal in the PR that does it, instead of 12h after the fact.
  //
  // Do not re-add this entry. If the gate is ever changed to write telemetry on
  // the pass path too, registering it becomes valid again — and at that point
  // the exemption in tests/cron-pager-registry.test.ts must come out with it.

  // check_cron_staleness is the pager. Registering it is PARTIALLY circular and
  // worth being honest about: if it stops running entirely it cannot page for
  // its own silence. What this entry does catch is a GAP — when it runs today
  // and finds its own last row is 9h old, it reports the hours nobody was
  // watching. That is the common failure (a workflow timing out, a few runs
  // cancelled), not total death. Total death still needs a human at
  // /admin/automation, which is the documented limitation in that script's
  // header — this narrows the window, it does not close it.
  { source: "check_cron_staleness", interval_hours: 4, system: "github-actions", cadence: "every-2h" },

  // flood_alarm — the bot-flood alarm (scripts/flood-alarm.mjs, its own job in
  // cron-hourly.yml, 2026-11-11). Writes a row EVERY run: quiet, FLOOD or
  // BLIND. It rescans any gap itself, so silence here means the job stopped,
  // and nothing else would notice the next flood until the credit meter did.
  { source: "flood_alarm", interval_hours: 4, system: "gh-hourly", cadence: "every-2h" },

  // crawl_brake — the tripwire for the staged crawl lift (scripts/crawl-brake.mjs,
  // its own job in cron-hourly.yml, 2026-11-24). Writes a row EVERY run, idle or
  // not: at stage 0 it only says so. Silence here means the job stopped, and
  // with a stage open that is the one thing between a runaway crawl and the
  // credit cap.
  { source: "crawl_brake", interval_hours: 4, system: "gh-hourly", cadence: "every-2h" },

  // patch_note_draft — the changelog drafts, written into `patch_notes` by
  // generate-patch-note.mjs --db: auto-patch-notes.yml on weekdays and
  // auto-weekly-update.yml on Sundays. A 36h interval pages at 108h, which
  // clears a weekend if the Sunday run is missed (Friday 11:00 → Monday 11:00
  // = 72h) and still catches either job's row going quiet for good: a dead
  // daily job pages by Thursday. Registered from birth: the silent failure of
  // its PR-based predecessor (nobody merges, nothing complains) is exactly
  // what this entry exists to prevent recurring in the new shape.
  { source: "patch_note_draft", interval_hours: 36, system: "github-actions", cadence: "daily" },

  // netlify_credit_watchdog — the Netlify half of the "free tier must not stop
  // serving the site" failsafe, running in the same ungated daily job as
  // egress_watchdog. Registered from birth rather than retrofitted, which is
  // the entire point of the reverse guard that found the two above.
  { source: "netlify_credit_watchdog", interval_hours: 24, system: "github-actions", cadence: "daily" },

  // push_national_news_digest — the country-wide counterpart to push_state_news
  // (which only ever reaches in-state users). Daily; 48h interval so one missed
  // run is not a page, but two days of silence is.
  { source: "push_national_news_digest", interval_hours: 48, system: "github-actions", cadence: "daily" },

  // alert_pending_meetings — the human half of the provenance gate. Discovery
  // deliberately holds a meeting it cannot fully prove, so a real ban hearing
  // sits in pending_review; without this nothing says so and the hearing passes.
  // Silence here is the failure mode, which is exactly what makes it worth paging on.
  { source: "alert_pending_meetings", interval_hours: 48, system: "github-actions", cadence: "daily" },

  // check_link_box — Share it v2 (0345). The box added 0 links in its first
  // three days and nothing could say why; this job is how that never happens
  // quietly again. Same job as alert_pending_meetings.
  { source: "check_link_box", interval_hours: 48, system: "github-actions", cadence: "daily" },

  // resolve_pending_meetings — clears the review queue by rule (superseded by a
  // verified row, a law's effective date, not kratom-related) so the owner is
  // paged only about real candidates. Replaced recheck_watchlist_meetings on
  // 2026-10-03, which searched only through Gemini grounding and duplicated the
  // discovery job's SearXNG warm lane.
  { source: "resolve_pending_meetings", interval_hours: 48, system: "github-actions", cadence: "daily" },

  // score_before_the_vote — the Before the Vote scoreboard (members had the
  // vote date 3+ days ahead). Read-only; same job as alert_pending_meetings.
  { source: "score_before_the_vote", interval_hours: 48, system: "github-actions", cadence: "daily" },
  // seed_hotzone_officials — files council/county roster requests for every
  // meeting town with no officials on file (2026-10-03: all recent ones had 0).
  // Runs in the budget-gated discovery job, so 72h tolerates one skipped day.
  { source: "seed_hotzone_officials", interval_hours: 72, system: "github-actions", cadence: "daily" },

  // enrich_news — replaces sync-news-rss's ai_relevance_score 0.5 placeholder
  // with a real score. Registered the day it was first automated: it had run
  // ONLY on the owner's PC, wrote no telemetry, and its absence silently gated
  // every news notification to zero. 6h interval against an hourly cadence.
  { source: "enrich_news", interval_hours: 6, system: "gh-hourly", cadence: "hourly" },

  // The email channel (2026-10-03). Until then the platform sent ZERO
  // notification emails, and push reaches ~15% of members, so silence here means
  // most members hear nothing at all. Both write telemetry on every run, even
  // when there is nothing to send, so a dead job reads as stale, not quiet.
  { source: "email_digest", interval_hours: 48, system: "github-actions", cadence: "daily" },
  { source: "email_meeting_alerts", interval_hours: 12, system: "gh-hourly", cadence: "hourly" },
  // Queued signup links (2026-11-17): signups the auth email cap turned away.
  // Writes telemetry on every run, so silence means the job died.
  { source: "signup_link_queue", interval_hours: 12, system: "gh-hourly", cadence: "hourly" },
  // Push delivery from Actions, independent of Netlify (2026-10-03). Before
  // this, a disabled site meant zero push and nothing paged about it.
  { source: "push_fanout_actions", interval_hours: 12, system: "gh-hourly", cadence: "hourly" },
  // Database backups (2026-10-03). Supabase Free keeps none, so a silent
  // backup job is a silent loss of every account the day the project goes.
  { source: "db_backup_core", interval_hours: 48, system: "github-actions", cadence: "daily" },
  { source: "db_backup_full", interval_hours: 192, system: "github-actions", cadence: "weekly" },
  // Password-free snapshot (Management API) — works before SUPABASE_DB_URL exists.
  { source: "db_snapshot_api", interval_hours: 48, system: "github-actions", cadence: "daily" },
  // The database clock (migration 0263): each pg_cron dispatch reports the
  // previous one's HTTP result. Silent = the clock is down and GitHub's late
  // schedule has quietly taken over again.
  { source: "dispatch_clock", interval_hours: 4, system: "supabase-pg-cron", cadence: "2h" },
];

// Sources that write scraper_runs but must NEVER be registered above, each with
// the reason. The weekly self-review (scripts/lib/self-review.mjs) skips these
// in its "not in the pager registry" list, which otherwise flagged them every
// week (2026-11-01) for something that is correct by design.
//
// The manual ones run only when someone starts them, so they have no cadence to be
// late against: registering one would page the owner the first quiet week.
// egress_gate writes only when it defers work (see the note in REGISTRY).
export const UNPAGED_SOURCES = {
  egress_gate: "writes only on the defer path; wiring is asserted by tests/egress-gate-wiring.test.ts",
  email_announcement: "manual: send-email-notifications.mjs --mode announce, run by hand per announcement",
  send_service_notice: "manual: send-service-notice.mjs, run by hand for a service notice",
  local_reps_from_roster: "manual: fulfill-local-reps-from-roster.mjs, in no workflow",
  backfill_legiscan_people: "manual: backfill-legiscan-people.mjs, run by hand to name and link roll-call votes",
};
