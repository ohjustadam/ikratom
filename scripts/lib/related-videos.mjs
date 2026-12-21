/**
 * Videos a news page links to OUTSIDE the article body.
 *
 * article-content.mjs takes embedded players and in-story links only, because
 * sidebars link to unrelated clips (music videos, forecasts, ads). But some
 * sites publish the story's OWN clip the same way: Graham Media stations name
 * it in page data ("yt_id"), The Conversation in a React attribute, WordPress
 * players in a <source> link. Checked 2026-12-21 on 459 stories: about 28 lost
 * a video that belonged to them.
 *
 * What tells the two apart is the video's own title, which YouTube gives out
 * without a key (oEmbed). No title, or an unrelated one, means no video.
 */
const LINK_RE = /(?:youtube\.com\/(?:watch\?(?:[^"'\s<>#]*&(?:amp;)?)?v=|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/g;
const Q = String.raw`(?:\\*["']|&quot;)`;
const DATA_RE = new RegExp(`(?:yt_id|videoId)${Q}\\s*:\\s*${Q}([A-Za-z0-9_-]{11})${Q}`, "g");

const TOPIC_RE = /kratom|mitragyn|\b7[-\s]?oh\b|7-hydroxy|gas[-\s]station heroin/i;
const COMMON = new Set("about after again also another back been before being could every first from have here into just know like live make more most much news now only other over people says some state states than that their them then there these they this those today video watch week were what when where which while will with would year years your".split(" "));

const MAX_LOOKUPS = 24;
const MAX_KEPT = 2;

/** YouTube ids the page links to or names in its data, minus those already kept. */
export function linkedVideoIds(html, media = []) {
  if (!html) return [];
  const have = new Set(media.map((m) => m.video_id).filter(Boolean));
  const ids = new Set();
  for (const re of [DATA_RE, LINK_RE]) for (const m of html.matchAll(re)) if (!have.has(m[1])) ids.add(m[1]);
  return [...ids];
}

const words = (s) => new Set(
  String(s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").split(" ").filter((w) => w.length > 3 && !COMMON.has(w)),
);

/**
 * How well a video's title fits a story: 0 = unrelated. The outlet's own name
 * is left out, or every "Hindustan Times" promo would match its stories.
 */
export function videoTitleScore(videoTitle, storyTitle, outlet = "") {
  if (!videoTitle || !storyTitle) return 0;
  const skip = words(outlet);
  const story = words(storyTitle);
  const shared = [...words(videoTitle)].filter((w) => story.has(w) && !skip.has(w)).length;
  const topic = TOPIC_RE.test(videoTitle);
  return topic || shared >= 2 ? shared + (topic ? 1 : 0) : 0;
}

async function youtubeTitle(id) {
  try {
    const r = await fetch(`https://www.youtube.com/oembed?format=json&url=https://www.youtube.com/watch?v=${id}`, { signal: AbortSignal.timeout(10_000) });
    return r.ok ? (await r.json()).title ?? null : null;
  } catch {
    return null; // unknown title: leave the video out
  }
}

/** The linked videos whose titles fit the story, best first (at most two). */
export async function relatedVideoIds(ids, { title, outlet }, getTitle = youtubeTitle) {
  const scored = await Promise.all(ids.slice(0, MAX_LOOKUPS).map(async (id) => ({ id, score: videoTitleScore(await getTitle(id), title, outlet) })));
  return scored.filter((v) => v.score > 0).sort((a, b) => b.score - a.score).slice(0, MAX_KEPT).map((v) => v.id);
}
