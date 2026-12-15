#!/usr/bin/env node
/**
 * News → policy_alert auto-classifier.
 *
 * Reads unclassified rows from news_items and uses the AI router (Groq
 * → Gemini → Cerebras → Ollama, same multi-provider rotation as the
 * bill-journey enrichment) to determine:
 *   - Is this article describing a real, recent kratom policy event?
 *     (or just talking about kratom in general, or a national-news
 *     piece without a specific actor/event)
 *   - What kind of event? (city ordinance, state bill, BoP action,
 *     AG enforcement, court ruling, FDA/DEA action)
 *   - What location? (state, locality if local)
 *   - What severity? (critical = upcoming vote/hearing in <7d;
 *     alert = recent decision/announcement; watch = ongoing context)
 *   - Should an alert auto-fire?
 *
 * Confidence ≥ 0.7 + has_actionable_event=true → creates policy_alert
 * with moderation_status='approved' (auto-published). Lower confidence
 * creates with moderation_status='pending' for human review.
 *
 * Run:
 *   node --env-file=.env.local scripts/classify-news-policy.mjs --limit 50
 *   node --env-file=.env.local scripts/classify-news-policy.mjs --since 2026-05-01
 *   node --env-file=.env.local scripts/classify-news-policy.mjs --refresh  # re-classify already-done
 */
import { createClient } from "@supabase/supabase-js";
import { kratomRelevance } from "./lib/kratom-keywords.mjs";
import { reconcileLocality } from "./lib/geo-resolver.mjs";
import { bestSourceUrl } from "./lib/source-url.mjs";
import { STALE_NEWS_DAYS, freshNewsFloor, isStaleNews } from "./lib/news-freshness.mjs";
import { sameStoryHeadline } from "./lib/story-dedupe.mjs";
import { SAME_EVENT_SYSTEM, sameEventCandidates, buildSameEventPrompt, pickSameEvent } from "./lib/same-event.mjs";

const args = process.argv.slice(2);
const arg = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
const LIMIT = parseInt(arg("--limit") ?? "50");
const SINCE = arg("--since"); // YYYY-MM-DD
const REFRESH = args.includes("--refresh");
const PROVIDER_OVERRIDE = arg("--provider");
// Stop taking new items after this many minutes, so the run ends and logs
// before the job's timeout kills it. A dry AI pool once stretched 20 items past
// 14 minutes and the hourly news-intake job was cancelled (2026-11-03), which
// skipped the enrich and action jobs behind it. 0 = no cap.
const MAX_MINUTES = Number(arg("--max-minutes") ?? 0);
const DEADLINE = MAX_MINUTES > 0 ? Date.now() + MAX_MINUTES * 60_000 : 0;

const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
// (No per-provider keys here.) This script read four provider keys of its own
// before it moved onto the shared router, and the dead consts outlived the code
// that used them — which is misleading in exactly the wrong place: it reads as
// though this script's provider pool were those four, when the router's pool is
// the real one. Provider config lives in scripts/lib/ai-router.mjs only.

if (!SB_URL || !SB_KEY) { console.error("Missing Supabase env"); process.exit(1); }

const sb = createClient(SB_URL, SB_KEY, { auth: { persistSession: false } });

// ---------- prompt ----------
const SYSTEM_BASE = `You are a kratom-policy news analyst. Classify ONE news article and return strict JSON.

CRITICAL — REFUSE TO SPECULATE:
The article MUST be about kratom, mitragynine, 7-OH, "gas station drugs/heroin/opioids",
or tianeptine (commonly bundled with kratom in ordinances) DIRECTLY. If the title
and summary make no mention of these substances:
  - Set is_policy_event: false
  - Set confidence: 0.00
  - Do NOT invent kratom angles like "could potentially impact kratom vendors"
    or "may affect kratom retailers"
  - Do NOT write speculative summaries projecting kratom relevance onto
    unrelated topics (tobacco licensing, abortion rulings, drone regulations,
    real-estate news, etc.)
This is a CATCH-ALL refusal — if you can't quote a kratom-related phrase from
the article inputs, return is_policy_event: false.

You're looking for ACTIONABLE policy events advocates need to know about NOW:
  - city/county/town ordinances (introduced, voted, passed)
  - state legislation moving (committee, floor, signed/vetoed)
  - state Board of Pharmacy scheduling proposals
  - state Attorney General enforcement actions / cease-and-desist
  - federal FDA/DEA actions on kratom or 7-OH
  - court rulings on kratom-related cases
  - significant industry self-regulation announcements

NOT actionable (return is_policy_event: false):
  - General "kratom is dangerous" public-health editorials with no event
  - Product recalls of single brands (unless they trigger broader action)
  - Personal-injury lawsuits without policy implications
  - Articles about kratom culture / use trends with no policy hook
  - Reposts of news older than 14 days
  - Articles that don't directly mention kratom or its relatives by name
  - Articles where the kratom connection would require speculation to construct

Return JSON with EXACT fields:

{
  "is_policy_event": boolean,
  "confidence": 0.00 to 1.00,
  "kind": "city_ordinance" | "state_bill" | "bop_action" | "ag_enforcement" | "court_ruling" | "fda_action" | "dea_action" | "industry_news" | "other",
  "severity": "critical" | "alert" | "watch" | "routine",
  "locality": "FED" | "ALL" | "<two-letter state code> — use a state code ONLY if the article EXPLICITLY names that state. If the state is not stated in the article text, use \"ALL\". NEVER infer a state from a city or town name.",
  "specific_locality": "string (city/county) or null",
  "summary": "2-3 sentences in plain English. ALWAYS distinguish natural leaf kratom from 7-OH-enriched/synthetic products when relevant. Never use 'kratom' as a blanket term for synthetics.",
  "advocate_action": "1 sentence — what should advocates do? null if no action.",
  "occurs_at": "YYYY-MM-DD if there's a future hearing/vote date, otherwise null"
}

severity guide:
  - "critical": vote or hearing in next 7 days where comment/attendance still possible
  - "alert": recent decision (last 14 days) or upcoming event > 7 days out
  - "watch": ongoing context, monitoring-worthy but no specific action
  - "routine": general news, no urgency

Return ONLY the JSON. No prose, no markdown fences.`;

// AI routing now flows through the shared scripts/lib/ai-router.mjs
// (cooldown-aware + JSON repair).
import { aiRouter, listAvailableProviders, logProviderSummary, providerNote } from "./lib/ai-router.mjs";
import { makeFailGuard } from "./lib/batch-guard.mjs";
import { getFederalSchedulingFacts, groundingBlock, findFalseClaims } from "./lib/federal-scheduling.mjs";

// Federal scheduling ground truth. This is the surface that PUSHES, so a wrong
// scheduling claim here reaches phones — on 2026-07-24 this engine announced
// that the DEA had placed mitragynine under emergency Schedule I and that it
// "applies to all forms of natural leaf kratom", a sentence that appears in no
// source, and pushed it to 42 people as CRITICAL. Ground it in the real
// Federal Register record. Degrades to the ungrounded prompt if lookup fails.
const federalFacts = await getFederalSchedulingFacts();
if (!federalFacts.ok) console.log(`⚠ federal grounding unavailable: ${federalFacts.error}`);
const federalGrounding = groundingBlock(federalFacts);
const SYSTEM = federalGrounding
  ? `${SYSTEM_BASE}

${federalGrounding}

NEVER state that a substance is federally scheduled unless the verified list above says it is. If the article claims otherwise, set severity no higher than "watch" and say in the summary that the article's scheduling claim does not match the Federal Register. Never widen a scheduling action to substances it does not name — in particular, never describe a federal action as covering natural leaf kratom.`
  : SYSTEM_BASE;

// Circuit breaker: stop early (and record why) when the free-tier AI
// providers are exhausted, instead of failing every remaining item with
// an empty error_message.
const guard = makeFailGuard();

function avail() { return listAvailableProviders(); }

async function classifyOnce(_unused, sys, user) {
  const r = await aiRouter({
    systemPrompt: sys,
    userPrompt: user,
    maxTokens: 800,
    providerOverride: PROVIDER_OVERRIDE,
    verbose: true,
  });
  return { provider: r.provider, result: r.parsed };
}

// ---------- main ----------
console.log(`Providers: ${avail().join(", ")}`);

// False-positive defense: pull body_has_kratom_keyword so we can refuse
// to auto-publish items whose article body proved kratom-free. NULL
// passes through (verifier hasn't run yet — don't blackout fresh news).
let q = sb.from("news_items")
  .select("id, title, url, resolved_url, source_name, state, published_at, summary, body_has_kratom_keyword, body_extract_excerpt")
  .eq("active", true)
  // A copy of a story we already have is never classified on its own: each
  // one minted its own policy alert (2,012 extra alerts, dedupe dry run
  // 2026-11-24). The original carries the story.
  .is("duplicate_of", null)
  .not("body_has_kratom_keyword", "is", false)
  .limit(LIMIT);
if (!REFRESH) q = q.is("policy_classified_at", null);
// Default window: the last STALE_NEWS_DAYS, plus undated items. Without it the
// hourly run walked back into the archive once fresh news ran out (see
// scripts/lib/news-freshness.mjs). --since opts into a backfill, which still
// mints no alert for a stale story (the gate in the loop).
if (SINCE) q = q.gte("published_at", SINCE);
else q = q.or(`published_at.gte.${freshNewsFloor()},published_at.is.null`);
q = q.order("published_at", { ascending: false });

const { data: items, error } = await q;
if (error) { console.error(error.message); process.exit(1); }
if (!items || items.length === 0) { console.log("Nothing to classify."); process.exit(0); }

console.log(`Classifying ${items.length} news item(s)...\n`);

// One story, one alert. The database refuses a second approved alert only when
// headline AND state match, and the state follows the outlet, so a wire story
// carried by TV stations in seven states became seven alerts (2026-12-07..12).
// Recent alerts are loaded once; a new article that reports one of them links
// to it instead of minting another (sameStoryHeadline, scripts/lib/story-dedupe.mjs).
const SAME_STORY_DAYS = 14;
const NEWS_ALERT_KINDS = ["news_break", "bill_event", "fda_action", "dea_action"];
/** The AI kinds that are federal agency actions, so national whatever the outlet. */
const FEDERAL_KINDS = new Set(["fda_action", "dea_action"]);

/** Published and waiting alerts from the last SAME_STORY_DAYS, for the same-story check. */
async function loadRecentAlerts() {
  const since = new Date(Date.now() - SAME_STORY_DAYS * 86_400_000).toISOString();
  const { data, error } = await sb.from("policy_alerts")
    .select("id, title, locality, moderation_status")
    .in("moderation_status", ["approved", "pending"])
    .in("kind", NEWS_ALERT_KINDS)
    .gte("created_at", since)
    .order("created_at", { ascending: true })
    .limit(1000);
  if (error) {
    // Without the list the run still classifies; the database's own
    // headline+state key remains as the backstop.
    console.log(`⚠ same-story check off this run: ${error.message}`);
    return [];
  }
  return data ?? [];
}

/** The recent alert that reports the same story as this headline, if any. */
function findSameStory(alerts, title) {
  if (!title) return null;
  return alerts.find((a) => sameStoryHeadline(title, a.title)) ?? null;
}

/**
 * The recent alert that reports the same EVENT in other words (one DEA order
 * became ~40 items under rewritten headlines, 2026-12-07..14). Asked of the
 * free AI pool only when the item would otherwise become a new alert; any
 * failure returns null and the item is published as before.
 */
async function findSameEvent(alerts, item, result) {
  if (!item.title) return null;
  const candidates = sameEventCandidates(alerts, `${item.title} ${result?.summary ?? ""}`);
  if (!candidates.length) return null;
  try {
    const r = await aiRouter({
      systemPrompt: SAME_EVENT_SYSTEM,
      userPrompt: buildSameEventPrompt(item, result, candidates),
      maxTokens: 400,
      reasoningEffort: "low",
      providerOverride: PROVIDER_OVERRIDE,
      verbose: false,
    });
    const hit = pickSameEvent(r.parsed, candidates, item.title);
    if (hit) console.log(`\n  ≈ ${r.provider}: same event as ${hit.id.slice(0, 8)}: ${String(r.parsed?.why ?? "").slice(0, 100)}`);
    return hit;
  } catch (e) {
    console.log(`\n  ⚠ same-event check skipped: ${e?.message ?? e}`);
    return null;
  }
}

const recentAlerts = await loadRecentAlerts();
console.log(`Same-story check: ${recentAlerts.length} alert(s) from the last ${SAME_STORY_DAYS} days.\n`);

let alertsCreated = 0, classified = 0, skipped = 0, failed = 0, sameStoryLinked = 0, sameEventLinked = 0;

for (const item of items) {
  if (DEADLINE && Date.now() > DEADLINE) {
    console.log(`⏱ Reached the ${MAX_MINUTES}-min budget; the rest wait for the next run.`);
    break;
  }
  const tag = `[${item.state ?? "?"}] ${(item.title ?? "").slice(0, 80)}`;
  process.stdout.write(`  ${tag} `);
  try {
    const userPrompt =
      `Title: ${item.title ?? "(none)"}\n` +
      `Source: ${item.source_name ?? "(unknown)"}\n` +
      `State scope: ${item.state ?? "(unknown)"}\n` +
      `Published: ${item.published_at ?? "(unknown)"}\n` +
      (item.summary ? `Summary: ${item.summary}` : "");
    const start = null; // router picks internally
    const { provider, result } = await classifyOnce(start, SYSTEM, userPrompt);
    guard.ok(); // AI call succeeded — reset the failure streak

    let isEvent = !!result.is_policy_event;
    let conf = Number.isFinite(result.confidence) ? result.confidence : 0;
    let alertId = null;

    // Post-classify subject guard. The AI sometimes invents kratom angles
    // for unrelated articles ("could potentially impact kratom vendors"), or
    // fires on an article that merely mentions kratom in passing (an NBA
    // player's possession charge, a redistricting story with a kratom link in
    // its trending rail). We require kratom to be the actual SUBJECT — named
    // in the title/summary, in the lede, or discussed repeatedly in the body
    // excerpt — before allowing an alert. This subsumes the old title/summary
    // keyword check and adds the passing-mention defense.
    //
    // We DON'T second-guess severity when kratom IS the subject — that's a
    // legitimate judgment call we trust the AI to make.
    const rel = kratomRelevance({
      title: item.title ?? "",
      summary: item.summary ?? "",
      body: item.body_extract_excerpt ?? "",
    });
    if (isEvent && !rel.subject) {
      console.log(`\n  ⚠ subject-guard: AI said is_policy_event=true but kratom is not the subject (${rel.reason}) — forcing false`);
      isEvent = false;
      conf = 0;
    }

    // Old news is history, not intel: classify it, but never mint an alert
    // (an alert dated today would reach the ticker, the push and a campaign).
    if (isEvent && conf >= 0.6 && isStaleNews(item.published_at)) {
      console.log(`\n  · stale: published ${String(item.published_at).slice(0, 10)}, older than ${STALE_NEWS_DAYS} days → no alert`);
      isEvent = false;
    }

    if (isEvent && conf >= 0.6) {
      const sev = ["critical", "alert", "watch", "routine"].includes(result.severity) ? result.severity : "watch";
      // Corroborate the AI's claimed state against the SOURCE text + scrape
      // scope so we never publish a wrong-state alert (the model mislabeled an
      // Illinois town ordinance "Rhode Island"). An uncorroborated specific
      // state is routed to human review (pending), never auto-published.
      let { locality, corroborated: localityOk } = reconcileLocality({
        aiLocality: result.locality,
        scopeState: item.state,
        text: `${item.title ?? ""} ${item.summary ?? ""}`,
      });
      // A DEA or FDA action is national news wherever the outlet is. The DEA's
      // 7-OH order reached us through TV stations in seven states and went out
      // tagged MD, WA, NC, FL, CO, GA and IL ("NBC4 Washington" corroborated
      // WA), so members there read a federal order as local news (2026-12-08).
      if (FEDERAL_KINDS.has(result.kind) && locality !== "FED") {
        console.log(`\n  ⚑ federal: ${result.kind} is national, not ${locality} → locality=FED`);
        locality = "FED";
        localityOk = true;
      }
      // Auto-publish at high confidence; mark pending at moderate.
      let moderationStatus = conf >= 0.8 ? "approved" : "pending";
      if (!localityOk && locality !== "ALL") {
        moderationStatus = "pending";
        console.log(`\n  ⚠ locality-guard: AI said "${result.locality}" but the article doesn't corroborate it → locality=${locality}, holding for review`);
      }
      const kindMap = {
        city_ordinance: "bill_event",
        state_bill: "bill_event",
        bop_action: "bop_hearing",
        ag_enforcement: "fda_action",
        court_ruling: "news_break",
        fda_action: "fda_action",
        dea_action: "dea_action",
        industry_news: "news_break",
        other: "news_break",
      };
      const kind = kindMap[result.kind] ?? "news_break";

      // Publish gate — an alert is the only surface here that PUSHES, so a
      // false scheduling claim reaches phones before anyone reviews it. If the
      // classifier restated one (from a wrong source, or by embellishing —
      // both have happened), hold it for a human and strip the call to action
      // rather than auto-publishing and paging users about a ban that isn't
      // real. Never silently drop it: a human still sees it in the queue.
      const claimHits = findFalseClaims(`${item.title ?? ""}\n${result.summary ?? ""}`, federalFacts);
      let severityOut = sev;
      let actionRequired = !!(result.advocate_action && result.advocate_action.toLowerCase() !== "null");
      if (claimHits.length) {
        moderationStatus = "pending";
        severityOut = "watch";
        actionRequired = false;
        console.log(`\n  ⛔ federal-claim guard: "${claimHits[0].sentence.slice(0, 90)}…" contradicts the Federal Register → holding for review, severity=watch, no action`);
      }

      // One story, one alert: another outlet's copy of a story we already
      // carry links to that alert instead of minting a second one. The
      // headline test is free; the AI is asked only when it finds nothing.
      const sameHeadline = findSameStory(recentAlerts, item.title);
      const twin = sameHeadline ?? await findSameEvent(recentAlerts, item, result);
      if (twin) {
        alertId = twin.id;
        if (sameHeadline) sameStoryLinked++; else sameEventLinked++;
        console.log(`\n  ↪ same ${sameHeadline ? "story" : "event"} already published as ${twin.id.slice(0, 8)} (${twin.locality ?? "?"}, ${twin.moderation_status}) — linked, no new alert`);
      } else {
        const { data: alert, error: aerr } = await sb.from("policy_alerts").insert({
          kind,
          severity: severityOut,
          title: (item.title ?? "").slice(0, 240),
          body: result.summary
            ? `${result.summary}\n\n**Source:** ${item.source_name ?? "(unknown)"}${result.advocate_action ? `\n\n**Advocate action:** ${result.advocate_action}` : ""}${result.specific_locality ? `\n**Locality:** ${result.specific_locality}` : ""}`
            : null,
          locality,
          // Store a citation-safe publisher URL — NEVER the raw Google-News
          // redirect. resolved_url (if the daily resolver has run) wins; else the
          // raw url only if it's already a real publisher link; else null. The
          // alert page + campaign render both fall back to our own /alerts/<id>
          // when this is null, so a redirect can never reach a legislator letter.
          source_url: bestSourceUrl(item.resolved_url, item.url),
          action_required: actionRequired,
          occurs_at: result.occurs_at && /^\d{4}-\d{2}-\d{2}$/.test(result.occurs_at) ? `${result.occurs_at}T12:00:00Z` : null,
          moderation_status: moderationStatus,
        }).select("id").single();
  
        if (!aerr) {
          alertId = alert.id;
          alertsCreated++;
          recentAlerts.push({ id: alert.id, title: item.title ?? "", locality, moderation_status: moderationStatus });
        } else if (aerr.code === "23505" && aerr.message?.includes("ux_policy_alerts_dedupe_approved")) {
          // Dedup-key collision = another news article about the same
          // event already created the alert. Find the canonical row and
          // link the news_item to it so we don't lose the audit trail.
          const dedupeKey = aerr.details?.match(/Key \(dedupe_key\)=\(([^)]+)\)/)?.[1];
          if (dedupeKey) {
            const { data: canonical } = await sb.from("policy_alerts")
              .select("id")
              .eq("dedupe_key", dedupeKey)
              .eq("moderation_status", "approved")
              .limit(1).single();
            if (canonical) {
              alertId = canonical.id;
              console.log(`  ↪ dedup: news converged on existing alert ${canonical.id.slice(0, 8)} (key=${dedupeKey.slice(0, 40)})`);
            }
          }
        }
      }

      // Layer 3 — News-triggered hot-resync. If the article title /
      // body mentions a bill_number we track, force-stale the bill so
      // the next LegiScan priority sync pass picks it up within minutes
      // instead of waiting for the natural rotation. Catches the case
      // where news breaks the story before official feeds update.
      try {
        const billNumMatches = (item.title + " " + (item.snippet ?? "")).match(/\b([HS][BR]?\s?\d{1,4})\b/gi) ?? [];
        if (billNumMatches.length > 0 && locality !== "ALL" && /^[A-Z]{2}$/.test(locality)) {
          const compacted = billNumMatches.map((m) => m.replace(/\s+/g, "").toUpperCase());
          const spaced = billNumMatches.map((m) => m.replace(/\s+/g, " ").toUpperCase().trim());
          const allForms = [...new Set([...compacted, ...spaced])];
          // Match against bills.bill_number both with and without space
          for (const form of allForms) {
            const { data: matchedBills } = await sb.from("bills")
              .select("id, bill_number")
              .eq("state", locality)
              .or(`bill_number.eq.${form},bill_number.eq.${form.slice(0, 2)} ${form.slice(2)}`)
              .eq("active", true)
              .limit(2);
            for (const mb of (matchedBills ?? [])) {
              // Set last_synced_at to an old date so the LegiScan priority
              // sweep picks this bill up on the very next cron tick.
              await sb.from("bills").update({
                last_synced_at: new Date(0).toISOString(),
              }).eq("id", mb.id);
              console.log(`  ↻ hot-stale: ${locality} ${mb.bill_number} (matched in news → next sync within ~1h)`);
            }
          }
        }
      } catch (e) {
        // best-effort — don't block the classify loop
        if (process.env.DEBUG) console.log(`  ⚠ hot-resync trigger error: ${e.message?.slice(0, 100)}`);
      }
    } else {
      skipped++;
    }

    await sb.from("news_items").update({
      policy_classified_at: new Date().toISOString(),
      policy_event_score: conf,
      policy_event_kind: result.kind ?? null,
      policy_alert_id: alertId,
    }).eq("id", item.id);

    classified++;
    if (alertId) {
      console.log(`✓ ALERT ${alertId.slice(0, 8)} (${result.kind}, conf=${conf.toFixed(2)}, ${provider})`);
    } else {
      console.log(`✓ no-event (${result.kind ?? "?"}, conf=${conf.toFixed(2)}, ${provider})`);
    }
  } catch (e) {
    console.log(`✗ ${e.message?.slice(0, 80)}`);
    failed++;
    if (guard.fail(e)) {
      console.log(`⛔ ${guard.failures} consecutive failures — AI providers exhausted; stopping early to preserve quota.`);
      break;
    }
  }
  await new Promise((r) => setTimeout(r, 1500)); // polite delay
}

console.log(`\nDone. classified=${classified}, alerts=${alertsCreated}, same-story linked=${sameStoryLinked}, same-event linked=${sameEventLinked}, skipped=${skipped}, failed=${failed}`);

// Best-effort scraper_runs logging for /admin/intel-health.
logProviderSummary();

try {
  await sb.from("scraper_runs").insert({
    source: "classify_news_policy",
    started_at: new Date(Date.now() - classified * 2000).toISOString(),
    finished_at: new Date().toISOString(),
    status: guard.status(classified),
    rows_added: alertsCreated,
    rows_updated: classified,
    notes: `${alertsCreated} alerts, ${sameStoryLinked} same-story linked, ${sameEventLinked} same-event linked, ${skipped} not-event, ${failed} failed · ${providerNote()}`,
    error_message: guard.note(),
  });
} catch { /* best-effort */ }
