#!/usr/bin/env node
/**
 * Re-check published news alerts against the article they came from.
 *
 * Alerts made before 2026-12-24 were written from the headline alone (see
 * scripts/lib/alert-writer.mjs). This asks the same question again with the
 * article text and reports what changes. It never hides or rejects an alert:
 * one whose article reports no official act is listed for a person to decide.
 *
 * Three steps, so a person can read the new texts before members do:
 *
 *   node --env-file=.env.local scripts/reground-alerts.mjs --days 21 --out private/drafts.json
 *   node --env-file=.env.local scripts/reground-alerts.mjs --from private/drafts.json --apply
 *   node --env-file=.env.local scripts/reground-alerts.mjs --restore private/backups/<file>.json
 *
 * Drafting changes nothing. A second model then checks each draft against the
 * article; one it can't confirm is marked "doubtful" and never saved. --apply
 * saves the drafts marked "ready" (text and place only) after backing up the old
 * rows to private/backups/. A corrected alert carries a moderation_note and is
 * skipped next time. Groq is left out: members' letters share its daily limit.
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
const OUT = arg("--out");
const WRITER = arg("--provider") ?? "mistral";
const POOL = ["mistral", "gemini", "nvidia", "cloudflare", "openrouter"];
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

if (arg("--from")) {
  const ready = JSON.parse(readFileSync(arg("--from"), "utf8")).filter((d) => d.status === "ready");
  console.log(`${ready.length} drafts ready`);
  if (!APPLY) { console.log("Nothing saved: add --apply."); process.exit(0); }
  // Only an alert that still reads as it did when the draft was made.
  const live = [];
  for (const d of ready) {
    const { data } = await sb.from("policy_alerts").select("id, body, locality, specific_locality, moderation_note, moderation_status").eq("id", d.id).maybeSingle();
    if (data?.moderation_status === "approved" && data.body === d.before.body) live.push({ d, before: data });
    else console.log(`changed since the draft, left alone: ${d.id}`);
  }
  mkdirSync("private/backups", { recursive: true });
  const file = `private/backups/alerts-reground-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.json`;
  writeFileSync(file, JSON.stringify(live.map((x) => x.before), null, 1), { flag: "wx" });
  let ok = 0;
  for (const { d } of live) {
    const { data, error: e } = await sb.from("policy_alerts").update(d.after).eq("id", d.id).select("id");
    if (e || !data?.length) console.error(`FAILED ${d.id}: ${e?.message ?? "no row"}`); else ok++;
  }
  console.log(`saved ${ok} of ${live.length}; undo with --restore ${file}`);
  process.exit(ok === live.length ? 0 : 1);
}

const CHECKER = `You check a short news summary against the article it was written from. Return strict JSON:
{"wrong": ["<each claim in the summary that the article does not say or contradicts, quoted from the summary>"]}
Compare who did what, whether it was adopted, proposed or only discussed, the place, dates, numbers, and what is covered or exempt. Rewording, a shorter form and left-out details are fine. A sentence that cites the Federal Register is ours: skip it. Return {"wrong": []} when everything is supported. No markdown fences.`;

const since = new Date(Date.now() - DAYS * 86_400_000).toISOString();
const { data: alerts, error } = await sb.from("policy_alerts")
  .select("id, kind, title, body, locality, specific_locality, moderation_note, created_at")
  .like("dedupe_key", "news:%").eq("moderation_status", "approved").gte("created_at", since)
  .order("created_at", { ascending: false }).limit(1000);
if (error) { console.error(error.message); process.exit(1); }
// A note means a person already worked on it; only the queue's own auto-approval notes don't count.
const todo = alerts.filter((a) => !a.moderation_note || (/^Auto-approved/.test(a.moderation_note) && !a.moderation_note.includes(NOTE))).slice(0, LIMIT);

const facts = await getFederalSchedulingFacts();
const SYSTEM = facts.ok ? `${ALERT_SYSTEM}\n\n${groundingBlock(facts)}` : ALERT_SYSTEM;

const drafts = [];
const save = () => { if (OUT) writeFileSync(OUT, JSON.stringify(drafts, null, 1)); };
function keep(a, status, extra = {}) {
  drafts.push({ id: a.id, status, title: a.title, created_at: a.created_at, before: { body: a.body, locality: a.locality, specific_locality: a.specific_locality }, ...extra });
  console.log(`${String(drafts.length).padStart(3)} ${status.padEnd(9)} ${a.title.slice(0, 90)}`);
  save();
}

async function checkOne(a) {
  const { data: stories } = await sb.from("news_items")
    .select("title, source_name, state, published_at, summary, body_paragraphs")
    .eq("policy_alert_id", a.id).not("body_paragraphs", "is", null).limit(8);
  // The alert's own story first (same headline), else the longest one linked to it.
  const story = (stories ?? []).filter((s) => articleText(s.body_paragraphs))
    .sort((x, y) => (y.title === a.title) - (x.title === a.title) || articleText(y.body_paragraphs).length - articleText(x.body_paragraphs).length)[0];
  if (!story) return keep(a, "unread");
  const article = articleText(story.body_paragraphs);
  const item = { ...story, title: a.title };
  const ai = async (systemPrompt, userPrompt, first) => (await aiRouter({ systemPrompt, userPrompt, maxTokens: 800, providerOverride: first, only: POOL, verbose: false })).parsed;
  const ask = (userPrompt) => ai(SYSTEM, userPrompt, WRITER);
  try {
    const r = await ask(alertPrompt(item, article));
    if (!r?.is_policy_event) return keep(a, "not-event", { article });
    const summary = await groundedSummary({ result: r, item, article, facts, ask });
    if (!summary || findFalseClaims(`${a.title}\n${summary}`, facts).length) return keep(a, "unsupported", { article });
    const place = groundPlace({ place: r.specific_locality, title: a.title, article });
    const dateline = datelineState(story.body_paragraphs);
    const said = dateline && (!r.locality || r.locality === "ALL") ? dateline : r.locality;
    const loc = reconcileLocality({ aiLocality: said, scopeState: story.state, text: `${a.title} ${placeText(story.body_paragraphs)}` });
    // A national action stays national, and a state only replaces "nowhere".
    const locality = a.locality === "ALL" && loc.corroborated && /^[A-Z]{2}$/.test(loc.locality) ? loc.locality : a.locality;
    const advice = groundedAdvice({ advice: r.advocate_action, item, article });
    const after = {
      body: alertBody({ summary, advocateAction: advice, place, source: story.source_name }),
      locality, specific_locality: place ?? a.specific_locality,
      moderation_note: [a.moderation_note, `${NOTE} ${new Date().toISOString().slice(0, 10)}.`].filter(Boolean).join(" "),
    };
    const second = POOL.find((p) => p !== WRITER);
    const wrong = (await ai(CHECKER, `Headline: ${a.title}\nSummary: ${summary}\n\nArticle:\n${article}`, second))?.wrong;
    keep(a, Array.isArray(wrong) && !wrong.length ? "ready" : "doubtful", { summary, wrong: wrong ?? "no answer", after, article });
  } catch (e) { keep(a, "failed", { error: String(e.message).slice(0, 200) }); }
}
const queue = [...todo];
await Promise.all(Array.from({ length: 5 }, async () => { for (let a; (a = queue.shift()); ) await checkOne(a); }));
const tally = {};
for (const d of drafts) tally[d.status] = (tally[d.status] ?? 0) + 1;
console.log(`\n${todo.length} checked: ${JSON.stringify(tally)}. Nothing saved to the site${OUT ? `; drafts in ${OUT}` : ""}.`);
