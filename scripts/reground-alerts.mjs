#!/usr/bin/env node
/**
 * Re-check published news alerts against the article they came from.
 *
 * Alerts made before 2026-12-24 were written from the headline alone (see
 * scripts/lib/alert-writer.mjs). This asks the same question again with the
 * article text and reports what changes. It never hides or rejects an alert:
 * one whose article reports no official act is listed for a person to decide.
 *
 *   node --env-file=.env.local scripts/reground-alerts.mjs --days 21              # dry run
 *   node --env-file=.env.local scripts/reground-alerts.mjs --days 21 --limit 40 --provider mistral --apply
 *   node --env-file=.env.local scripts/reground-alerts.mjs --restore private/backups/<file>.json
 *
 * --apply rewrites the text and place only, after saving the old rows to
 * private/backups/. A corrected alert carries a moderation_note and is skipped
 * next time.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { aiRouter } from "./lib/ai-router.mjs";
import { getFederalSchedulingFacts, groundingBlock, findFalseClaims } from "./lib/federal-scheduling.mjs";
import { reconcileLocality } from "./lib/geo-resolver.mjs";
import { datelineState } from "./lib/news-state.mjs";
import { ALERT_SYSTEM, alertPrompt, articleText, placeText, groundedSummary, groundedAdvice, groundPlace, alertBody } from "./lib/alert-writer.mjs";

const args = process.argv.slice(2);
const arg = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };
const DAYS = Number(arg("--days") ?? 21);
const LIMIT = Number(arg("--limit") ?? 200);
const APPLY = args.includes("--apply");
const PROVIDER = arg("--provider");
const NOTE = "Text rewritten from the full article";

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

if (arg("--restore")) {
  const rows = JSON.parse(readFileSync(arg("--restore"), "utf8"));
  let n = 0;
  for (const r of rows) {
    const { data, error } = await sb.from("policy_alerts")
      .update({ body: r.body, locality: r.locality, specific_locality: r.specific_locality, moderation_note: r.moderation_note })
      .eq("id", r.id).select("id");
    if (error) console.error(r.id, error.message); else n += data.length;
  }
  console.log(`restored ${n} of ${rows.length}`);
  process.exit(n === rows.length ? 0 : 1);
}

const since = new Date(Date.now() - DAYS * 86_400_000).toISOString();
const { data: alerts, error } = await sb.from("policy_alerts")
  .select("id, kind, title, body, locality, specific_locality, moderation_note, created_at")
  .like("dedupe_key", "news:%").eq("moderation_status", "approved").gte("created_at", since)
  .order("created_at", { ascending: false }).limit(1000);
if (error) { console.error(error.message); process.exit(1); }
const todo = alerts.filter((a) => !/corrected from the full article|rewritten from/i.test(a.moderation_note ?? "")).slice(0, LIMIT);

const facts = await getFederalSchedulingFacts();
const SYSTEM = facts.ok ? `${ALERT_SYSTEM}\n\n${groundingBlock(facts)}` : ALERT_SYSTEM;

const tally = { rewritten: 0, notAnEvent: 0, unread: 0, unsupported: 0, failed: 0 };
const changes = [];
async function checkOne(a) {
  const { data: stories } = await sb.from("news_items")
    .select("title, source_name, state, published_at, summary, body_paragraphs")
    .eq("policy_alert_id", a.id).not("body_paragraphs", "is", null).limit(8);
  // The alert's own story first (same headline), else the longest one linked to it.
  const story = (stories ?? []).filter((s) => articleText(s.body_paragraphs))
    .sort((x, y) => (y.title === a.title) - (x.title === a.title) || articleText(y.body_paragraphs).length - articleText(x.body_paragraphs).length)[0];
  if (!story) { tally.unread++; return; }
  const article = articleText(story.body_paragraphs);
  const item = { ...story, title: a.title };
  const ask = async (userPrompt) => (await aiRouter({ systemPrompt: SYSTEM, userPrompt, maxTokens: 800, providerOverride: PROVIDER })).parsed;
  let r;
  try {
    r = await ask(alertPrompt(item, article));
  } catch (e) { tally.failed++; console.log(`✗ ${a.title.slice(0, 70)}: ${String(e.message).slice(0, 90)}`); return; }
  if (!r?.is_policy_event) {
    tally.notAnEvent++;
    console.log(`\n? NOT AN EVENT per its article · ${a.id}\n  ${a.title}\n  now: ${a.body?.split("\n")[0]}`);
    return;
  }
  const summary = await groundedSummary({ result: r, item, article, ask });
  if (!summary || findFalseClaims(`${a.title}\n${summary}`, facts).length) { tally.unsupported++; console.log(`\n! nothing usable · ${a.id} · ${a.title}`); return; }
  const place = groundPlace({ place: r.specific_locality, title: a.title, article });
  const dateline = datelineState(story.body_paragraphs);
  const said = dateline && (!r.locality || r.locality === "ALL") ? dateline : r.locality;
  const loc = reconcileLocality({ aiLocality: said, scopeState: story.state, text: `${a.title} ${placeText(story.body_paragraphs)}` });
  // A national action stays national, and a state only replaces "nowhere".
  const locality = a.locality === "ALL" && loc.corroborated && /^[A-Z]{2}$/.test(loc.locality) ? loc.locality : a.locality;
  const advice = groundedAdvice({ advice: r.advocate_action, item, article });
  const body = alertBody({ summary, advocateAction: advice, place, source: story.source_name });
  tally.rewritten++;
  changes.push({ id: a.id, before: a, after: { body, locality, specific_locality: place ?? a.specific_locality, moderation_note: `${NOTE} ${new Date().toISOString().slice(0, 10)}.` } });
  console.log(`\n· ${a.title}\n  was [${a.locality}] ${a.body?.split("\n")[0]}\n  now [${locality}] ${summary}`);
}
const queue = [...todo];
await Promise.all(Array.from({ length: 3 }, async () => { for (let a; (a = queue.shift()); ) await checkOne(a); }));
console.log(`\n${todo.length} checked: ${JSON.stringify(tally)}`);

if (APPLY && changes.length) {
  mkdirSync("private/backups", { recursive: true });
  const file = `private/backups/alerts-reground-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.json`;
  writeFileSync(file, JSON.stringify(changes.map((c) => c.before), null, 1), { flag: "wx" });
  let ok = 0;
  for (const c of changes) {
    const { data, error: e } = await sb.from("policy_alerts").update(c.after).eq("id", c.id).select("id");
    if (e || !data?.length) console.error(`FAILED ${c.id}: ${e?.message ?? "no row"}`); else ok++;
  }
  console.log(`saved ${ok} of ${changes.length}; undo with --restore ${file}`);
} else if (!APPLY) console.log("DRY RUN: nothing saved.");
