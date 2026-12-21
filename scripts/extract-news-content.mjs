#!/usr/bin/env node
/**
 * extract-news-content.mjs — in-app news reading.
 *
 * Fetches the resolved publisher article for each classified kratom news
 * item and extracts a FAIR-USE lead excerpt (first few paragraphs) plus
 * embedded media (YouTube/Vimeo players, article images). Stores them on
 * news_items so /news/[id] can render the story in-app — letting users
 * read the lead + watch the video without leaving iKratom, with a clear
 * link out to the source for the full article.
 *
 * Copyright: we keep only a capped lead excerpt, never the full body,
 * and always attribute + link to the source. Media uses the publishers'
 * own embed URLs (shared as intended, not rehosted).
 *
 * Requires news_items.resolved_url (the real publisher URL after the
 * Playwright Google-News resolver runs). Items without it are skipped
 * until resolve-news-urls.mjs populates one.
 *
 * Cost: $0 — plain HTTP fetch + regex extraction, no AI.
 *
 * Run:
 *   node --env-file=.env.local scripts/extract-news-content.mjs
 *   node --env-file=.env.local scripts/extract-news-content.mjs --limit 40 --days 14
 *   node --env-file=.env.local scripts/extract-news-content.mjs --dry-run
 *   node --env-file=.env.local scripts/extract-news-content.mjs --refresh
 *   node --env-file=.env.local scripts/extract-news-content.mjs --id <news uuid>   # one story, any state
 *   node --env-file=.env.local scripts/extract-news-content.mjs --id <uuid>,<uuid> --media-only
 *       re-read those stories' videos and pictures and change nothing else (no
 *       text, no summary, no stamps): the repair for media saved by an older rule.
 *
 * A publisher whose bot wall refuses us (hhs.gov's Akamai page) is read from
 * the Internet Archive's existing copy instead (lib/wayback.mjs).
 */
import { createClient } from "@supabase/supabase-js";
import { extractArticleContent, isAkamaiBlockPage, isLastingFetchFailure, MEDIA_CAP, youtubeItem, youtubePageVideoId } from "./lib/article-content.mjs";
import { linkedVideoIds, relatedVideoIds } from "./lib/related-videos.mjs";
import { renderPage, closeHeadless } from "./lib/headless-render.mjs";
import { fetchMsnArticleHtml } from "./lib/msn-content.mjs";
import { newsStateFromBody, newsStatesMentioned } from "./lib/news-state.mjs";
import { fetchSnapshotHtml } from "./lib/wayback.mjs";

const args = process.argv.slice(2);
const arg = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
const DRY = args.includes("--dry-run");
const REFRESH = args.includes("--refresh");
const LIMIT = parseInt(arg("--limit") ?? "40", 10);
const DAYS = parseInt(arg("--days") ?? "21", 10);
// --id re-reads the stories named, whatever their state (owner "fix this now"
// cases): outside the window, past the retry cap, already stamped.
const IDS = (arg("--id") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
if (args.includes("--id") && (IDS.length === 0 || IDS.length > 100 || !IDS.every((id) => /^[0-9a-f-]{36}$/i.test(id)))) { console.error("--id needs full news uuids, comma-separated (at most 100)"); process.exit(1); }
const MEDIA_ONLY = args.includes("--media-only");
if (MEDIA_ONLY && !IDS.length) { console.error("--media-only needs --id"); process.exit(1); }
// Bounded retry for pages that fetch OK but yield zero paragraphs (JS shells,
// robots walls). Below the cap we leave body_extracted_at unstamped so a later
// run — when headless render or the source itself recovers — can try again; at
// the cap we give up and stamp, so a permanently-broken source stops retrying.
const RETRY_CAP = 4;

const sb = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } },
);

async function fetchHtml(url) {
  const res = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(20_000),
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; iKratom-reader/1.0; +https://www.ikratom.org)",
      "Accept": "text/html,application/xhtml+xml",
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const ct = res.headers.get("content-type") ?? "";
  if (!/text\/html|xhtml/i.test(ct)) throw new Error(`non-HTML (${ct.slice(0, 40)})`);
  // Cap body read — articles are well under 2MB; avoids pathological pages.
  const text = await res.text();
  return text.slice(0, 2_000_000);
}

const t0 = Date.now();
console.log(`Extract-news-content${DRY ? " [DRY]" : ""}${REFRESH ? " [REFRESH]" : ""} — last ${DAYS}d, limit ${LIMIT}`);

const since = new Date(Date.now() - DAYS * 86400_000).toISOString();
let q = sb
  .from("news_items")
  .select("id, title, state, resolved_url, url, source_name, scraped_at, body_extract_attempts")
  .not("policy_classified_at", "is", null)
  .not("resolved_url", "is", null)
  .is("duplicate_of", null)
  .eq("active", true)
  .not("body_has_kratom_keyword", "is", false)
  .gte("scraped_at", since)
  .order("published_at", { ascending: false, nullsFirst: false })
  .limit(LIMIT);
// Re-pick not just unprocessed items (body_extracted_at IS NULL) but also ones
// we fetched before yet got zero paragraphs from — bounded by RETRY_CAP so a
// permanently-unextractable source eventually stops retrying.
if (IDS.length) {
  q = sb.from("news_items")
    .select("id, title, state, resolved_url, url, source_name, scraped_at, body_extract_attempts")
    .in("id", IDS);
} else if (!REFRESH) {
  // The retry branch is for stories THIS script read and found empty
  // (attempts > 0). A story stamped with no attempts was finished by hand, like
  // our own write-ups: re-reading the leaf-ratio article on 2026-12-19 swapped
  // its text for the YouTube description and its one video for eight.
  q = q.or(`body_extracted_at.is.null,and(body_paragraphs.is.null,body_extract_attempts.gt.0,body_extract_attempts.lt.${RETRY_CAP})`);
}
const { data: items, error } = await q;
if (error) { console.error("query failed:", error.message); process.exit(1); }
console.log(`  ${items.length} article(s) to extract`);

let processed = 0, withBody = 0, withMedia = 0, failed = 0;

for (const item of items) {
  const target = item.resolved_url || item.url;
  let html = null;
  let fetchErr = null;
  // MSN pages defeat fetch AND headless render, but their content API is
  // public + keyless (lib/msn-content.mjs) — try it first for msn.com URLs.
  html = await fetchMsnArticleHtml(target);
  if (!html) {
    try {
      html = await fetchHtml(target);
    } catch (e) {
      fetchErr = e;
    }
  }

  let page = html; // the copy of the page the article was read from
  let { paragraphs, media } = html ? extractArticleContent(html, target) : { paragraphs: [], media: [] };

  // Headless fallback (PR-B): MSN-class pages serve a JS shell to plain
  // fetch — zero paragraphs. Real Chromium renders the article; degrades to
  // null where Chromium isn't available.
  let rendered = false;
  // An Akamai block page (plain fetch gets a 403, Chromium gets the page) is a
  // definite empty answer, not a transient fetch failure: count it toward
  // RETRY_CAP so a blocked source stops retrying instead of looping forever.
  let blocked = isAkamaiBlockPage(html);
  if (paragraphs.length === 0) {
    const r = await renderPage(target);
    if (r?.html) {
      ({ paragraphs, media } = extractArticleContent(r.html, target));
      rendered = paragraphs.length > 0;
      if (rendered) page = r.html;
      blocked ||= isAkamaiBlockPage(r.html);
    }
  }

  // The publisher refused us or gave nothing readable: read the Internet
  // Archive's existing copy, if it has one. Never a disguised reader.
  let archived = false;
  if (paragraphs.length === 0 && (blocked || !html || fetchErr)) {
    const snap = await fetchSnapshotHtml(target);
    if (snap?.html && !isAkamaiBlockPage(snap.html)) {
      const got = extractArticleContent(snap.html, target);
      if (got.paragraphs.length > 0) {
        ({ paragraphs, media } = got);
        archived = true;
        page = snap.html;
        blocked = false;
        html = html ?? snap.html;
      }
    }
  }

  // Every feed lists only stamped rows, so a story that never fetches must
  // still reach RETRY_CAP or it stays hidden for good (until 2026-11-05 a 403
  // or timeout never counted: Reuters and NYT stories sat at 0 attempts until
  // they aged out of the query window).
  const fetchFailed = !html && !rendered && !blocked && !archived;
  if (fetchFailed && !isLastingFetchFailure(item.scraped_at)) {
    console.log(`  ✗ ${item.id.slice(0, 8)} fetch failed (${fetchErr?.message?.slice(0, 50)}) — retry next run`);
    failed++;
    continue; // don't stamp — transient; retry
  }
  // A clip linked outside the article body is the story's own on some sites and a
  // stranger's on others; its title decides (lib/related-videos.mjs). A YouTube
  // story already has its one video.
  if (paragraphs.length > 0 && youtubePageVideoId(target) === null) {
    const ids = await relatedVideoIds(linkedVideoIds(page, media), { title: item.title, outlet: item.source_name });
    if (ids.length) media = [...ids.map(youtubeItem), ...media].slice(0, MEDIA_CAP);
  }
  const nVideos = media.filter((m) => m.type !== "image").length;
  const nImages = media.filter((m) => m.type === "image").length;
  if (paragraphs.length > 0) withBody++;
  if (media.length > 0) withMedia++;
  console.log(`  ${item.id.slice(0, 8)} "${(item.title ?? "").slice(0, 48)}" → ${paragraphs.length}¶ · ${nVideos} video · ${nImages} img${rendered ? " · ⚙ rendered" : ""}${archived ? " · 🏛 archive copy" : ""}${blocked ? " · ⛔ access denied" : ""}${fetchFailed ? ` · ✗ ${fetchErr?.message?.slice(0, 40)}` : ""}`);

  // A headline that names no state was filed under whichever state's news
  // query found it; the body can say it belongs elsewhere. This runs before
  // body_extracted_at is stamped, and push-state-news waits for that stamp, so
  // members are pushed under the corrected state.
  const state = paragraphs.length > 0
    ? newsStateFromBody({ title: item.title ?? "", paragraphs, source: item.source_name, scope: item.state })
    : item.state;
  if (state !== item.state) console.log(`     ↪ state ${item.state} → ${state}`);

  if (MEDIA_ONLY) {
    // Only a page that gave us the article (or a YouTube link, which needs no
    // reading) may replace the list, even with an empty one: every video on it
    // was a stray link. A bot wall or an empty shell keeps what is stored.
    const read = paragraphs.length > 0 || youtubePageVideoId(target) !== null;
    console.log(`     media: ${read ? media.filter((m) => m.type !== "image").map((m) => m.video_id ?? m.type).join(" ") || "no video" : "page not readable, list kept"}`);
    if (read && !DRY) {
      const { error: mErr } = await sb.from("news_items").update({ media_urls: media }).eq("id", item.id);
      if (mErr) { console.log(`     ✗ media update failed: ${mErr.message}`); failed++; continue; }
    }
    processed++;
    continue;
  }

  if (DRY) { processed++; continue; }

  // Stamp body_extracted_at when we got a body, OR once bounded retries are
  // exhausted (give up on a permanently-unextractable source). A fetched-but-
  // empty page below the cap is left unstamped so a later run can try again —
  // fixing the old trap where one empty fetch killed the article forever. Only
  // overwrite paragraphs/media when this run actually found some.
  const attempts = (item.body_extract_attempts ?? 0) + 1;
  const gotBody = paragraphs.length > 0;
  const update = { body_extract_attempts: attempts };
  // A fuller body invalidates any prior digest — clear digest_generated_at so
  // generate-news-digest re-queues it (also un-sticks items that were marked
  // digest-processed while still thin, once extraction finally yields a body).
  if (gotBody) { update.body_paragraphs = paragraphs; update.digest_generated_at = null; }
  if (state !== item.state) update.state = state;
  if (media.length > 0) update.media_urls = media;
  if (gotBody || attempts >= RETRY_CAP) update.body_extracted_at = new Date().toISOString();
  // The other states the story is about, set with the same stamp push-state-news
  // waits for, so their members are notified too (migration 0301).
  if (update.body_extracted_at) update.mentioned_states = newsStatesMentioned({ title: item.title ?? "", paragraphs, primary: state });

  const { error: upErr } = await sb.from("news_items").update(update).eq("id", item.id);
  if (upErr) { console.log(`     ⚠ update failed: ${upErr.message?.slice(0, 80)}`); failed++; continue; }
  // Still a failure in the run's telemetry, so a run where nothing fetched
  // reports "error" even though the attempts were recorded.
  if (fetchFailed) failed++; else processed++;

  // polite pacing between publisher fetches
  await new Promise((r) => setTimeout(r, 800));
}

await closeHeadless();
console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s — processed ${processed}, with-excerpt ${withBody}, with-media ${withMedia}, failed ${failed}.`);

if (!DRY) {
  try {
    await sb.from("scraper_runs").insert({
      source: "extract_news_content",
      started_at: new Date(t0).toISOString(),
      finished_at: new Date().toISOString(),
      status: failed > 0 && processed === 0 ? "error" : processed === 0 ? "empty" : "success",
      rows_updated: processed,
      notes: `processed ${processed} · excerpt ${withBody} · media ${withMedia} · failed ${failed}`,
    });
  } catch { /* best-effort */ }
}
