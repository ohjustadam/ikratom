/**
 * video-library.mjs — pure rules for the video and podcast library
 * (migration 0346). Shared by scripts/sync-community-videos.mjs and the app
 * (src/ imports it, like scripts/lib/bill-status.mjs). No I/O here.
 */

export const TOPICS = ["hearings", "news", "science", "stories", "interviews", "education", "other"];
export const TOPIC_LABELS = {
  hearings: "Laws & hearings",
  news: "News",
  science: "Science",
  stories: "Stories",
  interviews: "Conversations",
  education: "Learn",
  other: "More",
  promo: "Channel filler",
};

// Order matters: the first rule that matches wins. Rules were written against
// the 226 tracked-channel titles on 2026-11-28.
const RULES = [
  ["stories", /\b(my krat.{0,3}m stor(y|ies)?|[a-z]+'s story|my story|his story|her story|life back|years of (pure )?leaf|testimonials?|journey|recovery story)\b/i],
  ["hearings", /\b(hearings?|testif\w*|testimony|legislat\w*|lawmakers?|senat\w*|house bill|bills?|bans?|banned|banning|council|commission\w*|attorney general|governor|congress\w*|briefings?|judiciary|HHS|DEA|FDA|schedul\w*|court|lawsuit|filings?|votes?|voted|voting|KCPA|consumer protections?|regulat\w*|ordinances?|petition|public comment|showed up to speak|capitol|statehouse|laws?|passed)\b/i],
  ["science", /\b(stud(y|ies)|research\w*|scien\w*|NIH|clinical|trials?|alkaloids?|pharmacolog\w*|toxicolog\w*|mitragynine|blood work|doctors?|lab tests?|data)\b/i],
  ["interviews", /\b(joins|interviews?|conversations?|episode|ep\.? ?\d+|S\d+ ?E\d+|discusses|talks? with|sits down|webinar|livestream|live stream|watch (&|and) react)\b/i],
  ["education", /\b(how to|what is|is not|explain\w*|guide|101|faq|myths?|misconceptions?|facts|truth about|responsible|looks like|beginners?|learn\w*|basics|q ?& ?a|vs\.?|versus|empty stomach|with food)\b/i],
  ["news", /\b(news|update|press conference|announc\w*|breaking|recap|weekly|this week|report)\b/i],
];

const PROMO = /^(follow\b.*\b(platforms?|socials?)\b|subscribe\b)|\b(merch|giveaway|discount code|promo code|coupon)\b/i;

/** "promo" when the title is channel filler; otherwise the first matching topic, or "other". */
export function topicFor(title, description = "") {
  const t = String(title ?? "");
  if (PROMO.test(t.trim())) return "promo";
  for (const [topic, re] of RULES) if (re.test(t)) return topic;
  // The description only breaks a tie for an untagged title, and only for the
  // two topics whose words rarely appear by accident (2026-11-28 sample: the
  // other rules turned channel boilerplate into wrong tags).
  const d = String(description ?? "").slice(0, 400);
  for (const [topic, re] of RULES) if ((topic === "hearings" || topic === "science") && re.test(d)) return topic;
  return "other";
}

/** Normalized title for spotting a channel's repeated filler. */
export const titleKey = (t) => String(t ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The 11-character YouTube id in a watch, youtu.be, shorts, live or embed link. */
export function youtubeId(raw) {
  let u;
  try { u = new URL(String(raw)); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^(www\.|m\.|music\.)/, "");
  let id = null;
  if (host === "youtu.be") id = u.pathname.slice(1).split("/")[0];
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (u.pathname === "/watch") id = u.searchParams.get("v");
    else id = u.pathname.match(/^\/(shorts|live|embed|v)\/([^/?#]+)/)?.[2] ?? null;
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

/**
 * An Apple Podcasts show id, or a Spotify show id, from a share link.
 * @param {unknown} raw
 * @returns {{ host: "apple" | "spotify"; id: string } | null}
 */
export function podcastShow(raw) {
  let u;
  try { u = new URL(String(raw)); } catch { return null; }
  const host = u.hostname.toLowerCase();
  if (host === "podcasts.apple.com" || host === "itunes.apple.com") {
    const id = u.pathname.match(/\/id(\d{5,12})(?:$|[/?])/)?.[1];
    return id ? { host: "apple", id } : null;
  }
  if (host === "open.spotify.com") {
    const id = u.pathname.match(/^\/show\/([A-Za-z0-9]{22})/)?.[1];
    return id ? { host: "spotify", id } : null;
  }
  return null;
}

const decode = (s) => String(s ?? "")
  .replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&").trim();
const field = (xml, name) => decode(xml.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, "i"))?.[1] ?? "");

/** "1:02:03", "62:03" or "3723" -> seconds; null when unreadable. */
export function parseDuration(raw) {
  const s = String(raw ?? "").trim();
  if (/^\d+$/.test(s)) return Math.min(Number(s), 86400);
  const parts = s.split(":").map(Number);
  if (parts.length < 2 || parts.length > 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const secs = parts.reduce((acc, n) => acc * 60 + n, 0);
  return secs <= 86400 ? secs : null;
}

/** The newest `limit` episodes of a podcast RSS feed. Audio must be https. */
export function parsePodcastFeed(xml, limit = 30) {
  const out = [];
  for (const [, item] of String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const title = field(item, "title").slice(0, 300);
    const published = Date.parse(field(item, "pubDate"));
    const audio = item.match(/<enclosure\b[^>]*\burl="([^"]+)"/i)?.[1];
    const audioUrl = audio && /^https:\/\//.test(decode(audio)) ? decode(audio).slice(0, 1000) : null;
    const link = field(item, "link");
    const guid = (field(item, "guid") || audioUrl || link).slice(0, 300);
    if (!title || !guid || !Number.isFinite(published)) continue;
    out.push({
      guid, title,
      link: /^https?:\/\//.test(link) ? link.slice(0, 500) : null,
      audio_url: audioUrl,
      published_at: new Date(published).toISOString(),
      duration_s: parseDuration(field(item, "itunes:duration")),
    });
  }
  return out.sort((a, b) => b.published_at.localeCompare(a.published_at)).slice(0, limit);
}
