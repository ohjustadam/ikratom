/**
 * article-content.mjs — extract a fair-use excerpt + embedded media from
 * a fetched publisher article HTML.
 *
 * Copyright posture: we do NOT store or render the full article body.
 * We keep a LEAD excerpt (first few paragraphs, capped) for in-app
 * reading + always link out to the source for the full piece — the
 * standard news-aggregator fair-use pattern. Embedded media (YouTube /
 * Vimeo video, SoundCloud / Spotify / Apple Podcasts audio, article images)
 * are surfaced via the publishers' OWN embed URLs / CDN links, which is how
 * publishers intend them to be shared — not rehosted.
 *
 * Output is plain text + validated URLs only. No publisher HTML is
 * passed through, so the rendering side never needs dangerouslySetInnerHTML.
 *
 * Extraction strategy (2026-06-07): PRIMARY = Mozilla Readability (the
 * Firefox Reader-View algorithm) over a linkedom DOM — far more reliable at
 * isolating the real article body than hand-rolled regex, across the long tail
 * of publisher layouts. FALLBACK = the original regex region scan, used when
 * Readability returns nothing (rare layouts, fragment HTML). We still keep only
 * the lead paragraphs from whichever path wins, preserving the fair-use posture.
 */
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";

const PARAGRAPH_CAP = 10;        // lead paragraphs to keep (fair-use excerpt)
const EXCERPT_CHAR_CAP = 2500;   // hard cumulative cap — a LEAD, never the full body, even for long ¶s
const PARA_MIN_CHARS = 40;       // drop nav-y/cruft one-liners
export const MEDIA_CAP = 8;
const VIDEO_CANDIDATES = 24;    // players listed per page, before story-videos.mjs picks

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&rsquo;|&#8217;/g, "’")
    .replace(/&lsquo;|&#8216;/g, "‘")
    .replace(/&ldquo;|&#8220;/g, "“")
    .replace(/&rdquo;|&#8221;/g, "”")
    .replace(/&mdash;|&#8212;/g, "—")
    .replace(/&ndash;|&#8211;/g, "–")
    .replace(/&hellip;|&#8230;/g, "…");
}

function stripTags(s) {
  return decodeEntities(s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")).trim();
}

/** Reduce the HTML to the main article region (regex fallback path). */
function articleRegion(html) {
  let h = html;
  h = h.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ");
  h = h.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ");
  h = h.replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ");
  h = h.replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi, " ");
  h = h.replace(/<aside\b[^>]*>[\s\S]*?<\/aside>/gi, " ");
  h = h.replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/gi, " ");
  h = h.replace(/<header\b[^>]*>[\s\S]*?<\/header>/gi, " ");
  const FP = /\b(related|recommend|more-stories|popular|sidebar|promo|outbrain|taboola|recirc|trending|read-more|you-may-like|next-up|elsewhere|teaser|widget|newsletter|subscribe|comment)\b/i;
  for (const tag of ["div", "section", "ul", "figure"]) {
    const re = new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)<\\/${tag}>`, "gi");
    h = h.replace(re, (match, attrs) => (FP.test(attrs) ? " " : match));
  }
  const article = h.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  const main = h.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  return article?.[1] || main?.[1] || h;
}

function extractParagraphs(regionHtml) {
  const paras = [];
  const re = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  let m;
  while ((m = re.exec(regionHtml)) !== null) {
    const text = stripTags(m[1]);
    if (text.length >= PARA_MIN_CHARS) paras.push(text);
    if (paras.length >= PARAGRAPH_CAP * 3) break; // scan cap
  }
  // De-dupe consecutive repeats, keep the lead. Bounded by BOTH a paragraph
  // count and a cumulative char cap so the excerpt stays a lead (never the full
  // body) regardless of how long individual paragraphs run.
  const seen = new Set();
  const out = [];
  let chars = 0;
  for (const p of paras) {
    const k = p.slice(0, 80).toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(p);
    chars += p.length;
    if (out.length >= PARAGRAPH_CAP || chars >= EXCERPT_CHAR_CAP) break;
  }
  return out;
}

function abs(url, base) {
  // An "&amp;" left in an address is a 400 at many picture servers (1,409
  // broken pictures, 2026-12-21). Some sites escape theirs twice.
  try { return new URL(String(url).replace(/&(?:amp;)+/g, "&"), base).href; } catch { return null; }
}

const IMG_SKIP = /\b(sprite|spacer|pixel|tracking|1x1|avatar|logo|icon|favicon|ad[-_]|doubleclick|gravatar|emoji)\b/i;

// Direct, browser-playable progressive video files. HLS (.m3u8) is excluded:
// a native <video> only plays it in Safari, so emitting it would render a
// broken player in Chrome — worse than linking out.
const VIDEO_EXT_RE = /\.(mp4|m4v|webm|ogv|mov)$/i;
// Signed links stop working within hours and leave a dead player behind.
const EXPIRING_HOST_RE = /(?:^|\.)(?:gvt1\.com|googlevideo\.com)$|^fastly-signed/i;
function isPlayableVideoFile(u) {
  try {
    const p = new URL(u);
    return p.protocol === "https:" && VIDEO_EXT_RE.test(p.pathname) && !EXPIRING_HOST_RE.test(p.hostname);
  } catch { return false; }
}

/** Walk a parsed JSON-LD value, collecting every schema.org VideoObject's
 *  contentUrl (+ poster). Handles arrays, @graph nesting, and @type-as-array.
 *  Depth-capped: a malicious publisher can't blow the stack with deeply-nested
 *  JSON-LD (schema.org graphs are never legitimately deep) and crash the cron. */
function collectVideoObjects(node, out, depth = 0) {
  if (!node || typeof node !== "object" || depth > 64) return;
  if (Array.isArray(node)) { for (const n of node) collectVideoObjects(n, out, depth + 1); return; }
  const t = node["@type"];
  const isVideo = t === "VideoObject" || (Array.isArray(t) && t.includes("VideoObject"));
  if (isVideo && typeof node.contentUrl === "string") {
    const thumb = Array.isArray(node.thumbnailUrl) ? node.thumbnailUrl[0] : node.thumbnailUrl;
    out.push({ url: node.contentUrl, poster: typeof thumb === "string" ? thumb : null, name: decodeEntities(String(node.name ?? node.headline ?? "")).trim() || null });
  }
  for (const k of Object.keys(node)) {
    if (k === "contentUrl" || k === "thumbnailUrl") continue;
    collectVideoObjects(node[k], out, depth + 1);
  }
}

export const youtubeItem = (id) => ({ type: "youtube", video_id: id, embed_url: `https://www.youtube-nocookie.com/embed/${id}`, url: `https://www.youtube.com/watch?v=${id}` });

// A story whose own link is a YouTube video: youtube.com/watch, /shorts, /live
// or youtu.be, on any host form, with or without tracking parameters.
const YT_PAGE_RE = /^https?:\/\/(?:(?:www|m)\.)?(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/i;

/** The video id when `url` is a YouTube video page, else null. */
export function youtubePageVideoId(url) {
  return typeof url === "string" ? url.match(YT_PAGE_RE)?.[1] ?? null : null;
}

/**
 * The page's images, and every video or audio player that MIGHT belong to the
 * story. `via` says how the page carries it: "own" (the page is that video),
 * "embed" (a player), "link" (a link in the story), "data" (page data, with the
 * clip's `name` when given), "inline" (a <video> in the story); `at` is the
 * text that names it in the raw page. None of them is shown until
 * lib/story-videos.mjs keeps it.
 */
function extractMedia(html, regionHtml, base) {
  // A YouTube page is about one video, and it lists dozens of suggested ones
  // around it. Scanning it saved seven strangers' videos (and would save their
  // thumbnails) on every story that links straight to YouTube: the leaf-ratio
  // article showed eight videos on 2026-12-21. Its media is that video alone.
  const own = youtubePageVideoId(base);
  if (own) return { images: [], videos: [{ ...youtubeItem(own), via: "own" }] };

  let media = [];
  const push = (item) => {
    if (!item.url) return;
    if (media.some((x) => x.url === item.url || (item.embed_url && x.embed_url === item.embed_url))) return;
    media.push(item);
  };
  // Players are listed from anywhere in the page (iframes and JSON-LD embedUrl
  // sit outside the article node), plain links only from the article body.
  const scan = (re, text, toItem, via) => {
    let m;
    while ((m = re.exec(text ?? "")) !== null) {
      const item = toItem(m);
      if (item) push({ ...item, via, at: m[0] });
      if (media.length >= VIDEO_CANDIDATES) break;
    }
  };

  // YouTube. "videoseries" is a playlist player, not an 11-character video id.
  const yt = (m) => (m[1] === "videoseries" ? null : youtubeItem(m[1]));
  scan(/youtube(?:-nocookie)?\.com\/(?:embed\/|v\/)([A-Za-z0-9_-]{11})/g, html, yt, "embed");
  scan(/(?:youtube\.com\/(?:watch\?v=|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/g, regionHtml, yt, "link");

  // Vimeo
  const vimeo = (m) => ({ type: "vimeo", video_id: m[1], embed_url: `https://player.vimeo.com/video/${m[1]}`, url: `https://vimeo.com/${m[1]}` });
  scan(/player\.vimeo\.com\/video\/(\d+)/g, html, vimeo, "embed");
  scan(/(?<!player\.)vimeo\.com\/(\d+)/g, regionHtml, vimeo, "link");

  // ── Audio embeds (podcasts / clips) ──────────────────────────────
  // Scanned from the FULL html (Readability strips <iframe> from the cleaned
  // article region, same reason YouTube/Vimeo above scan `html`). We match ONLY
  // the publisher's own embed-iframe forms (/embed/, /player/) — NOT bare
  // profile/follow links (open.spotify.com/show/… in a footer), which would
  // falsely attach a station's whole show to an unrelated story. Publisher-
  // served embed, shared as intended — no rehosting.

  // SoundCloud — the player widget iframe (w.soundcloud.com/player/?url=…).
  const scRe = /https?:\/\/w\.soundcloud\.com\/player\/\?url=[^"'\s<>]+/gi;
  let sc;
  while ((sc = scRe.exec(html)) !== null) {
    const embed = sc[0].replace(/&amp;/g, "&");
    push({ via: "embed", at: sc[0], type: "soundcloud", embed_url: embed, url: embed });
    if (media.length >= VIDEO_CANDIDATES) break;
  }

  // Spotify — embed iframe only (open.spotify.com/embed/{kind}/{id}).
  const spRe = /open\.spotify\.com\/embed\/(episode|track|show|playlist)\/([A-Za-z0-9]+)/gi;
  let sp;
  while ((sp = spRe.exec(html)) !== null) {
    const kind = sp[1].toLowerCase(), sid = sp[2];
    push({ via: "embed", at: sp[0], type: "spotify", embed_url: `https://open.spotify.com/embed/${kind}/${sid}`, url: `https://open.spotify.com/${kind}/${sid}` });
    if (media.length >= VIDEO_CANDIDATES) break;
  }

  // Apple Podcasts — embed iframe only (embed.podcasts.apple.com/…).
  const apRe = /https?:\/\/embed\.podcasts\.apple\.com\/[^\s"'<>\\]+/gi;
  let ap;
  while ((ap = apRe.exec(html)) !== null) {
    const embed = ap[0].replace(/&amp;/g, "&");
    push({ via: "embed", at: ap[0], type: "apple_podcast", embed_url: embed, url: embed.replace(/^https:\/\/embed\.podcasts\.apple\.com/i, "https://podcasts.apple.com") });
    if (media.length >= VIDEO_CANDIDATES) break;
  }

  // ── Self-hosted publisher video (JSON-LD VideoObject / og:video) ─────
  // Local-news CMSs (Gray TV's Arc "Powa" player, many WordPress sites) don't
  // embed a YouTube/Vimeo iframe — they expose the clip as a direct MP4 via a
  // schema.org VideoObject.contentUrl or an og:video:* meta. These are the same
  // publisher-populated fields Google/Facebook use to surface the video, so we
  // play them in-app via a native <video> pointed at the publisher's OWN CDN
  // file (poster from thumbnailUrl/og:image) — shared as intended, not rehosted.
  const videoCandidates = [];
  const ldRe = /<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi;
  let ld;
  while ((ld = ldRe.exec(html)) !== null) {
    let parsed;
    try { parsed = JSON.parse(ld[1].trim()); } catch { continue; }
    collectVideoObjects(parsed, videoCandidates);
  }
  // og:video / og:video:url / og:video:secure_url — both meta attribute orders.
  const ogVidRe = /<meta[^>]+(?:property|name)=["']og:video(?::(?:secure_)?url)?["'][^>]+content=["']([^"']+)["']|<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']og:video(?::(?:secure_)?url)?["']/gi;
  let ov;
  while ((ov = ogVidRe.exec(html)) !== null) {
    videoCandidates.push({ url: decodeEntities(ov[1] || ov[2]), poster: null, name: null });
  }
  for (const cand of videoCandidates) {
    const u = abs(cand.url, base);
    // Only direct, browser-playable progressive files. Candidates that point at
    // a YouTube/Vimeo embed are handled by the iframe scans above. Candidates
    // that point at a player IFRAME (Brightcove/JW Player) or an HLS .m3u8
    // master (Anvato/Lura on Nexstar etc.) are INTENTIONALLY DROPPED here — not
    // yet handled. v2: add Brightcove/JW to the iframe-embed path (+ CSP
    // frame-src) and gate HLS behind hls.js. Do not mistake this for "handled".
    if (!u || !isPlayableVideoFile(u)) continue;
    const item = { via: "data", type: "video_file", url: u };
    if (cand.name) item.name = cand.name;
    const poster = cand.poster ? abs(cand.poster, base) : null;
    if (poster && /^https/.test(poster)) item.poster = poster;
    push(item);
    if (media.length >= VIDEO_CANDIDATES) break;
  }

  // Fox stations' own player: <div contentUrlMp4="…mp4"> where the clip goes.
  // Its <video> tag only exists once their script has run.
  scan(/\bcontentUrlMp4=["']([^"']+\.mp4[^"']*)["']/gi, html, (m) => {
    const u = abs(decodeEntities(m[1]), base);
    return u && isPlayableVideoFile(u) ? { type: "video_file", url: u } : null;
  }, "embed");

  // Inline self-hosted <video> in the article body — the canonical WordPress /
  // Gutenberg core/video block (<figure class="wp-block-video"><video controls
  // src="…mp4">) and hand-rolled Arc embeds, which often DON'T duplicate the
  // clip into JSON-LD / og:video. Scanned from the CLEAN article region (same
  // source + gate + dedup as the inline <img> scan below), so player chrome in
  // nav/footer is excluded. Readability keeps <video>/<source> (it strips only
  // scripts/iframes), so the clean region is the right place to look.
  const videoTagRe = /<video\b([^>]*)>([\s\S]*?)<\/video>|<video\b([^>]*?)\/?>/gi;
  let vt;
  while ((vt = videoTagRe.exec(regionHtml)) !== null) {
    const openAttrs = vt[1] ?? vt[3] ?? "";
    const inner = vt[2] ?? "";
    const posterM = openAttrs.match(/\bposter=["']([^"']+)["']/i);
    const poster = posterM ? abs(decodeEntities(posterM[1]), base) : null;
    const srcs = [];
    const vsrc = openAttrs.match(/\bsrc=["']([^"']+)["']/i);
    if (vsrc) srcs.push(vsrc[1]);
    const srcRe = /<source\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
    let s;
    while ((s = srcRe.exec(inner)) !== null) srcs.push(s[1]);
    for (const raw of srcs) {
      const u = abs(decodeEntities(raw), base);
      if (!u || !isPlayableVideoFile(u)) continue;
      const item = { via: "inline", type: "video_file", url: u };
      if (poster && /^https/.test(poster)) item.poster = poster;
      push(item);
      break; // one source per <video> — don't add mp4+webm variants of one clip
    }
    if (media.length >= VIDEO_CANDIDATES) break;
  }

  const videos = media;
  media = [];

  // Lead image from og:image (most reliable hero).
  const og = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
    || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
  if (og) {
    const u = abs(og[1], base);
    if (u && /^https/.test(u)) push({ type: "image", url: u, lead: true });
  }

  // Inline article images.
  const imgRe = /<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
  let im;
  while ((im = imgRe.exec(regionHtml)) !== null) {
    const raw = im[1];
    if (/^data:/.test(raw) || IMG_SKIP.test(raw) || IMG_SKIP.test(im[0])) continue;
    const u = abs(raw, base);
    if (u && /^https/.test(u)) push({ type: "image", url: u });
    if (media.length >= MEDIA_CAP) break;
  }

  return { images: media.slice(0, MEDIA_CAP), videos };
}

/**
 * PRIMARY path: Mozilla Readability over a linkedom DOM. Returns the lead
 * fair-use paragraphs + media derived from the CLEAN article body (so article
 * images are kept and nav/ad/related images are dropped). Returns null when
 * Readability can't find an article (caller falls back to the regex scan).
 */
function readabilityExtract(html, baseUrl) {
  try {
    const { document } = parseHTML(html);
    // Readability mutates the document; we parse a fresh one each call.
    const article = new Readability(document, { charThreshold: 200 }).parse();
    if (!article || !article.content) return null;
    const paragraphs = extractParagraphs(article.content);
    if (paragraphs.length === 0) return null;
    // og:image + video embeds come from the FULL html (often in <head> / players
    // outside the article node); inline images from the clean article body.
    const { images, videos } = extractMedia(html, article.content, baseUrl);
    return { paragraphs, media: images, videos, text: article.textContent ?? "" };
  } catch {
    return null; // any DOM/parse error → fall back to the regex path
  }
}

// Akamai's edge "Access Denied" page: what TEGNA's local TV sites (KING5,
// WWLTV, WKYC…), HHS.gov and GlobeNewswire serve our fetch AND headless
// Chromium. Its "Reference #18.<hex>.<ts>.<hex>" line and errors.edgesuite.net
// link both clear PARA_MIN_CHARS, so the error page was saved as the story
// (166 rows by 2026-10-29). Narrow on purpose: the <title> must be exactly
// "Access Denied" AND the Akamai reference must be on the page, so a real
// article that merely says "access denied" is never rejected.
const AKAMAI_REF_RE = /Reference #\d+(?:\.[0-9a-f]+){2,}|errors\.edgesuite\.net\//i;
// The shape those pages were stored in: every paragraph is one of the two lines.
const AKAMAI_LINE_RE = /^(?:Reference #\d+(?:\.[0-9a-f]+){2,}|https?:\/\/errors\.edgesuite\.net\/\S*)$/i;

// The raw 403 body entity-encodes everything ("Reference&#32;&#35;18&#46;…").
function decodeNumericEntities(s) {
  return s.replace(/&#(x[0-9a-f]+|\d+);/gi, (m, n) => {
    const cp = /^x/i.test(n) ? parseInt(n.slice(1), 16) : parseInt(n, 10);
    return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
  });
}

/** True when the HTML is Akamai's "Access Denied" block page, not an article. */
export function isAkamaiBlockPage(html) {
  if (!html) return false;
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  if (!title || decodeNumericEntities(title).trim().toLowerCase() !== "access denied") return false;
  return AKAMAI_REF_RE.test(decodeNumericEntities(html));
}

/** True when stored paragraphs are a block page saved before the check existed. */
export function isAkamaiBlockExcerpt(paragraphs) {
  return Array.isArray(paragraphs) && paragraphs.length > 0
    && paragraphs.every((p) => typeof p === "string" && AKAMAI_LINE_RE.test(p.trim()));
}

// A publisher that still won't answer a day after we found the story is a
// lasting failure (NYT's 403, McClatchy's timeouts), not a blip. The first day
// stays free so an outage can't burn retries, and so a story stamped with no
// body lands outside push-state-news's 12h window: nobody is pushed to a page
// with nothing to read.
const FETCH_GRACE_MS = 24 * 3600_000;

/** True once a failed fetch should count toward the extractor's retry cap. */
export function isLastingFetchFailure(scrapedAt, now = Date.now()) {
  return now - Date.parse(scrapedAt) > FETCH_GRACE_MS;
}

/**
 * `media` holds images only. `videos` are candidates: pass them through
 * storyVideos() (lib/story-videos.mjs) before saving any.
 * @returns {{ paragraphs: string[], media: Array<{type,url,lead?}>, videos: Array<{type,url,via,name?,embed_url?,video_id?,poster?}>, text: string }}
 */
export function extractArticleContent(html, baseUrl) {
  if (!html || isAkamaiBlockPage(html)) return { paragraphs: [], media: [], videos: [], text: "" };
  const primary = readabilityExtract(html, baseUrl);
  if (primary && primary.paragraphs.length > 0) return primary;
  // Fallback: original regex region scan.
  const region = articleRegion(html);
  const paragraphs = extractParagraphs(region);
  const { images, videos } = extractMedia(html, region, baseUrl);
  return { paragraphs, media: images, videos, text: paragraphs.join("\n") };
}
