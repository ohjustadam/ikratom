/**
 * Which videos on a news page belong to its story.
 *
 * Owner rule, 2026-12-21: a story never shows a stranger's video, and never
 * loses its own. Pages are full of other clips: suggested videos, sidebars,
 * "Today's Video Headlines" players, the evening newscast. article-content.mjs
 * only lists candidates (`videos`); nothing is shown until storyVideos() keeps
 * it, so code that skips this check shows no video at all.
 *
 * A video is kept when:
 *   1. its own title fits the story: it is about kratom, it shares two telling
 *      words with the headline, or most of its words are in the story's text; or
 *   2. the publisher put the player inside the story itself, and its title has
 *      at least one telling word in common with the story (or can't be read).
 * A video that is deleted or private is dropped (it would be a dead box), and
 * so is a newscast or station promo that doesn't fit the story.
 *
 * Checked 2026-12-21 on about 900 saved pages, every one with a video.
 */
import { MEDIA_CAP, youtubeItem } from "./article-content.mjs";

const LINK_RE = /(?:youtube\.com\/(?:watch\?(?:[^"'\s<>#]*&(?:amp;)?)?v=|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/g;
const Q = String.raw`(?:\\*["']|&quot;)`;
const DATA_RE = new RegExp(`(?:yt_id|videoId)${Q}\\s*:\\s*${Q}([A-Za-z0-9_-]{11})${Q}`, "g");

const TOPIC_RE = /kratom|mitragyn|\b7[-\s]?oh\b|7-hydroxy|gas[-\s]station (?:heroin|drug)/i;
const PROMO_RE = /\bheadlines?\b|\bnews ?cast\b|\bnews update\b|\btop (?:news|stories)\b|\bnews at (?:noon|\d)|\bapp promo\b|\bwatch live\b|\blive ?stream\b|\bforecast\b|\bgeneric\b/i;
// A recorded public meeting is evidence for the story that links to it.
const MEETING_RE = /\b(?:council|commission(?:ers)?|trustees|committee|legislature|board|hearing|work session)\b/i;
const COMMON = new Set("about after again also another back been before being could every first from have here into just keep know like live make more most much need needs news now only other over people rise rises says some state states than that their them then there these they this those today video watch week were what when where which while will with would year years your".split(" "));

const MAX_LOOKUPS = 24;
const MAX_LINKED = 2;
// How far, in page characters, a player may sit from the story's own text and
// still be part of it. A station's page data puts ~10,000 between paragraphs.
const NEAR = 12_000;
const JUST_AFTER = 3_000;
const MAX_ANCHORS = 80;

/** YouTube ids the page links to or names in its data, minus those already listed. */
export function linkedVideoIds(html, videos = []) {
  if (!html) return [];
  const have = new Set(videos.map((m) => m.video_id).filter(Boolean));
  const ids = new Set();
  for (const re of [DATA_RE, LINK_RE]) for (const m of html.matchAll(re)) if (!have.has(m[1])) ids.add(m[1]);
  return [...ids];
}

// "drugs" counts as "drug"; a year or a date says nothing about the subject.
const words = (s) => new Set(
  String(s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").split(" ")
    .filter((w) => w.length > 3 && !COMMON.has(w) && !/^\d+$/.test(w))
    .map((w) => (w.length > 4 && /[^s]s$/.test(w) ? w.slice(0, -1) : w)),
);

/**
 * How well a video's title fits a story: 0 = unrelated. The outlet's own name
 * is left out, or every "Hindustan Times" promo would match its stories. With
 * `text`, a title whose words are mostly in the story also fits.
 */
export function videoTitleScore(videoTitle, storyTitle, outlet = "", text = "") {
  if (!videoTitle || !storyTitle) return 0;
  const topic = TOPIC_RE.test(videoTitle);
  const skip = words(outlet);
  const own = [...words(videoTitle)].filter((w) => !skip.has(w));
  const story = words(storyTitle);
  const shared = own.filter((w) => story.has(w)).length;
  if (topic || shared >= 2) return shared + (topic ? 1 : 0);
  if (!text || PROMO_RE.test(videoTitle)) return 0;
  const body = words(text);
  const inBody = own.filter((w) => body.has(w)).length;
  if (MEETING_RE.test(videoTitle)) return inBody >= 1 ? 1 : 0;
  return inBody >= 3 && inBody >= own.length * 0.6 ? 1 : 0;
}

const sharesAWord = (a, b) => { const set = words(b); return [...words(a)].some((w) => set.has(w)); };

/** Where the story's own sentences sit in the raw page, in page data included. */
function storyAnchors(html, text) {
  const at = [];
  // Some pages come back as one long line, so sample the whole text, not lines.
  const runs = String(text ?? "").split(/[^A-Za-z0-9 ,]+/).map((s) => s.trim()).filter((s) => s.length >= 30);
  const step = Math.max(1, Math.ceil(runs.length / MAX_ANCHORS));
  for (let r = 0; r < runs.length; r += step) {
    const key = runs[r].slice(0, 60);
    for (let i = html.indexOf(key), n = 0; i >= 0 && n < 6; i = html.indexOf(key, i + 1), n++) at.push(i);
  }
  return at.sort((a, b) => a - b);
}

/** Is this player among the story's own text, above its first line, or right after its last? */
export function isInsideStory(html, key, text) {
  if (!html || !key) return false;
  const every = (hay) => { const at = []; for (let p = hay.indexOf(key); p >= 0; p = hay.indexOf(key, p + 1)) at.push(p); return at; };
  // What the reader sees: scripts blanked out, so positions still line up.
  const seen = html.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, (m) => " ".repeat(m.length));
  const visible = storyAnchors(seen, text);
  if (visible.length) {
    const h1 = seen.search(/<h1\b/i);
    const start = h1 >= 0 ? Math.min(h1, visible[0]) : visible[0];
    if (every(seen).some((p) => p >= start && p <= visible.at(-1) + JUST_AFTER)) return true;
  }
  // The story as page data (Gray and Sinclair stations): between its sentences.
  const at = storyAnchors(html, text);
  return every(html).some((p) => {
    const next = at.find((a) => a > p), prev = at.findLast((a) => a < p);
    return prev !== undefined && next !== undefined && p - prev <= NEAR && next - p <= NEAR;
  });
}

/**
 * { title } when readable, { gone: true } when deleted or private, {} when unknown.
 * A 403 on a file is "unknown": some stations refuse servers, not visitors.
 * @param {any} item
 * @returns {Promise<{ title?: string | null, gone?: boolean }>}
 */
export async function lookupVideo(item) {
  if (item.type === "video_file") {
    try {
      const r = await fetch(item.url, { headers: { range: "bytes=0-1" }, signal: AbortSignal.timeout(10_000) });
      await r.body?.cancel();
      return r.status === 404 || r.status === 410 ? { gone: true } : {};
    } catch {
      return {};
    }
  }
  const url = item.type === "youtube"
    ? `https://www.youtube.com/oembed?format=json&url=https://www.youtube.com/watch?v=${item.video_id}`
    : item.type === "vimeo" ? `https://vimeo.com/api/oembed.json?url=https://vimeo.com/${item.video_id}` : null;
  if (!url) return {};
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (r.ok) return { title: (await r.json()).title ?? null };
    return item.type === "youtube" && (r.status === 404 || r.status === 403) ? { gone: true } : {};
  } catch {
    return {};
  }
}

/**
 * The videos that belong to the story, best title match first.
 * @param {{ html: string, text: string, videos: Array<object> }} page from extractArticleContent
 * @param {{ title: string, outlet?: string }} story
 */
export async function storyVideos({ html, text, videos }, { title, outlet }, lookup = lookupVideo) {
  const linked = videos.some((v) => v.via === "own") ? [] : linkedVideoIds(html, videos).map((id) => ({ ...youtubeItem(id), via: "page" }));
  const judged = await Promise.all([...videos, ...linked].slice(0, MAX_LOOKUPS).map(async ({ via, name, at, ...item }) => {
    if (via === "own") return { item, via, score: Infinity };
    const info = await lookup(item);
    if (info.gone) return null;
    const label = name || info.title;
    // A link outside the story has only its title to speak for it, so the
    // story's text doesn't count there: long articles would match anything.
    const score = videoTitleScore(label, title, outlet, via === "page" ? "" : text);
    if (score > 0) return { item, via, score };
    if (label && PROMO_RE.test(label)) return null;
    if (label && !sharesAWord(label, `${title} ${text}`)) return null;
    const placed = via === "inline" || (via === "embed" && isInsideStory(html, at ?? item.url, text));
    return placed ? { item, via, score: 0 } : null;
  }));
  const kept = judged.filter(Boolean).sort((a, b) => b.score - a.score);
  let extra = 0;
  return kept.filter((v) => v.via !== "page" || ++extra <= MAX_LINKED).map((v) => v.item).slice(0, MEDIA_CAP);
}
