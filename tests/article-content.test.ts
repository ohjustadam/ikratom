import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  extractArticleContent,
  isAkamaiBlockPage,
  isAkamaiBlockExcerpt,
  isLastingFetchFailure,
  youtubePageVideoId,
} from "../scripts/lib/article-content.mjs";

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/news-block-page/${name}`, import.meta.url), "utf8");

describe("Akamai 'Access Denied' block pages are never saved as the story", () => {
  // Real pages captured 2026-10-29: the 403 body plain fetch gets from
  // wwltv.com (every character entity-encoded), and what headless Chromium
  // renders for king5.com. The Chromium one is what was being stored.
  const fetched = fixture("akamai-403-fetch.html");
  const rendered = fixture("akamai-403-chromium.html");
  const article = fixture("infoworld-access-denied-article.html");

  it("recognises the block page in both forms and extracts nothing", () => {
    for (const html of [fetched, rendered]) {
      expect(isAkamaiBlockPage(html)).toBe(true);
      expect(extractArticleContent(html, "https://www.king5.com/article/x")).toEqual({ paragraphs: [], media: [], videos: [], text: "" });
    }
  });

  it("keeps a real article that says 'access denied' in its title and text", () => {
    expect(isAkamaiBlockPage(article)).toBe(false);
    const { paragraphs } = extractArticleContent(article, "https://www.infoworld.com/article/4237168/x.html");
    expect(paragraphs.length).toBe(4);
    expect(paragraphs.some((p: string) => /access denied/i.test(p))).toBe(true);
  });

  it("needs the Access Denied title AND the Akamai reference, not either alone", () => {
    const titled = '<html><head><title>Access Denied</title></head><body><p>You do not have access to this member-only story, please sign in to keep reading it.</p></body></html>';
    expect(isAkamaiBlockPage(titled)).toBe(false);
    // An article quoting an Akamai reference keeps its own title.
    const quoted = article.replace("</article>", "<p>The error read: Reference #18.296e2617.1793329570.27d2487</p></article>");
    expect(isAkamaiBlockPage(quoted)).toBe(false);
  });

  it("matches the exact shape the block page was stored in, nothing looser", () => {
    expect(isAkamaiBlockExcerpt([
      "Reference #18.6f6d3e17.1792585322.be2155c6",
      "https://errors.edgesuite.net/18.6f6d3e17.1792585322.be2155c6",
    ])).toBe(true);
    expect(isAkamaiBlockExcerpt([
      "Reference #18.6f6d3e17.1792585322.be2155c6",
      "Lawmakers in Louisiana restricted three kratom-related substances on Tuesday after two student deaths.",
    ])).toBe(false);
    expect(isAkamaiBlockExcerpt(["Access denied, the agency said, to records about the kratom seizure."])).toBe(false);
    expect(isAkamaiBlockExcerpt([])).toBe(false);
    expect(isAkamaiBlockExcerpt(null)).toBe(false);
  });
});

const wrap = (body: string) =>
  `<html><head><meta property="og:image" content="https://cdn.pub.com/lead.jpg"></head><body><article>${body}</article></body></html>`;
const para = (n: number) =>
  `<p>Lead paragraph number ${n} of a kratom policy story, long enough to clear the minimum-character threshold for inclusion in the excerpt.</p>`;

describe("isLastingFetchFailure — when a failed fetch starts counting", () => {
  const now = Date.parse("2026-11-05T12:00:00Z");
  const hoursAgo = (h: number) => new Date(now - h * 3600_000).toISOString();

  it("gives a story its first day, so an outage can't burn retries", () => {
    expect(isLastingFetchFailure(hoursAgo(1), now)).toBe(false);
    expect(isLastingFetchFailure(hoursAgo(23), now)).toBe(false);
  });

  it("stays past push-state-news's 12h window, so no one is pushed to an empty page", () => {
    expect(isLastingFetchFailure(hoursAgo(12), now)).toBe(false);
  });

  it("counts from day two, in the timestamp format the database returns", () => {
    expect(isLastingFetchFailure(hoursAgo(25), now)).toBe(true);
    expect(isLastingFetchFailure("2026-10-18T12:14:27.300889+00:00", now)).toBe(true);
  });

  it("treats a missing date as not lasting rather than burning a retry", () => {
    expect(isLastingFetchFailure(null, now)).toBe(false);
  });
});

describe("extractArticleContent — fair-use excerpt", () => {
  it("keeps a LEAD, never the full body (paragraph + char caps)", () => {
    const html = wrap(Array.from({ length: 40 }, (_, i) => para(i)).join(""));
    const { paragraphs } = extractArticleContent(html, "https://pub.com/s");
    expect(paragraphs.length).toBeGreaterThan(6); // longer than the old cap of 6
    expect(paragraphs.length).toBeLessThanOrEqual(10); // but bounded — not the whole 40
    const chars = paragraphs.join("").length;
    expect(chars).toBeLessThanOrEqual(2500 + 200); // cumulative char cap (+ slack for the last ¶)
  });
});

describe("extractArticleContent — publisher media embeds", () => {
  const html = wrap(
    para(1) +
      `<iframe src="https://open.spotify.com/embed/episode/4abcDEF12345?si=x"></iframe>` +
      para(2) +
      `<iframe src="https://w.soundcloud.com/player/?url=https%3A//api.soundcloud.com/tracks/999&amp;color=ff5500"></iframe>` +
      `<iframe src="https://embed.podcasts.apple.com/us/podcast/foo/id12345?i=67890"></iframe>` +
      `<iframe src="https://www.youtube.com/embed/abcdefghij0"></iframe>` +
      `<a href="https://open.spotify.com/show/BAREfollowlink">Follow us on Spotify</a>`,
  );
  const { videos } = extractArticleContent(html, "https://pub.com/s");
  const byType = (t: string) => videos.filter((m: { type: string }) => m.type === t);

  it("extracts Spotify / SoundCloud / Apple Podcasts embeds + keeps YouTube", () => {
    expect(byType("spotify")[0]?.embed_url).toBe("https://open.spotify.com/embed/episode/4abcDEF12345");
    expect(byType("soundcloud").length).toBe(1);
    expect(byType("apple_podcast")[0]?.embed_url).toContain("embed.podcasts.apple.com");
    expect(byType("youtube").length).toBe(1);
  });

  it("ignores bare follow/profile links (only embed iframes count)", () => {
    // The footer "Follow us on Spotify" link (open.spotify.com/show/…, no /embed/)
    // must NOT attach the station's whole show to an unrelated story.
    expect(byType("spotify").length).toBe(1);
  });

  it("derives a clean public url for the apple embed (host swapped back)", () => {
    expect(byType("apple_podcast")[0]?.url).toContain("https://podcasts.apple.com/");
  });
});

describe("extractArticleContent — self-hosted publisher video", () => {
  // Gray TV / Arc "Powa" pattern: no iframe — a schema.org VideoObject with a
  // direct MP4 contentUrl + thumbnail. This is what KWCH (and ~180 Gray locals)
  // serve, so we must surface it as a native <video>.
  const ldVideo = (contentUrl: string, thumb: string) =>
    `<script type="application/ld+json">${JSON.stringify({
      "@context": "https://schema.org",
      "@type": "VideoObject",
      name: "Kratom banned in Kansas starting July 1",
      contentUrl,
      thumbnailUrl: [thumb],
    })}</script>`;
  const page = (head: string, body: string) =>
    `<html><head><meta property="og:image" content="https://cdn.pub.com/lead.jpg">${head}</head><body><article>${body}</article></body></html>`;

  it("extracts a VideoObject contentUrl MP4 + poster as a video_file", () => {
    const html = page(
      ldVideo("https://d1l66zlxaqpl1u.cloudfront.net/wp-gray/x/file_1280x720.mp4", "https://gtv-cdn.com/thumb.jpg"),
      para(1) + para(2),
    );
    const { videos } = extractArticleContent(html, "https://www.kwch.com/2026/06/13/story/");
    const vf = videos.filter((m: { type: string }) => m.type === "video_file");
    expect(vf.length).toBe(1);
    expect(vf[0].url).toContain(".mp4");
    expect(vf[0].poster).toBe("https://gtv-cdn.com/thumb.jpg");
  });

  it("reads the clip's own name, and never puts a video among the images", () => {
    const html = page(ldVideo("https://cdn.pub.com/v.mp4", "https://cdn.pub.com/t.jpg"), para(1) + para(2));
    const { media, videos } = extractArticleContent(html, "https://pub.com/s");
    expect(videos[0]).toMatchObject({ via: "data", name: "Kratom banned in Kansas starting July 1" });
    expect(media.every((m: { type: string }) => m.type === "image")).toBe(true);
  });

  it("finds a Fox station's clip, which has no <video> tag until their script runs", () => {
    const html = page("", `<div contentUrlMp4="https://static-clips.fox.com/x/44855801484_syndication.mp4" posterUrl="x"></div>` + para(1) + para(2));
    const { videos } = extractArticleContent(html, "https://www.fox9.com/news/s");
    expect(videos).toMatchObject([{ type: "video_file", via: "embed", url: "https://static-clips.fox.com/x/44855801484_syndication.mp4" }]);
  });

  it.each(["&amp;", "&amp;amp;"])("unescapes a picture address written with %s", (amp) => {
    const html = `<html><head><meta property="og:image" content="https://gray-kvly-prod.gtv-cdn.com/resizer/v2/A.jpg?auth=8f${amp}width=1200"></head><body><article>${para(1)}${para(2)}</article></body></html>`;
    expect(extractArticleContent(html, "https://www.valleynewslive.com/s").media[0].url).toBe("https://gray-kvly-prod.gtv-cdn.com/resizer/v2/A.jpg?auth=8f&width=1200");
  });

  it("skips a signed link that stops working within hours", () => {
    const html = page(ldVideo("https://fastly-signed-us-east-1-prod.brightcovecdn.com/x/main.mp4", "https://cdn.pub.com/t.jpg"), para(1) + para(2));
    expect(extractArticleContent(html, "https://pub.com/s").videos).toEqual([]);
  });

  it("extracts an og:video:secure_url MP4 (both meta orders)", () => {
    const html = page(
      `<meta property="og:video:secure_url" content="https://cdn.pub.com/clip.mp4">`,
      para(1) + para(2),
    );
    const { videos } = extractArticleContent(html, "https://pub.com/s");
    expect(videos.filter((m: { type: string }) => m.type === "video_file").length).toBe(1);
  });

  it("ignores HLS (.m3u8) and non-https — native <video> can't play them reliably", () => {
    const html = page(
      ldVideo("https://cdn.pub.com/stream.m3u8", "https://cdn.pub.com/t.jpg") +
        `<meta property="og:video" content="http://insecure.pub.com/clip.mp4">`,
      para(1) + para(2),
    );
    const { videos } = extractArticleContent(html, "https://pub.com/s");
    expect(videos.filter((m: { type: string }) => m.type === "video_file").length).toBe(0);
  });

  it("does NOT emit a video_file when og:video is a YouTube embed URL", () => {
    const html = page(
      `<meta property="og:video" content="https://www.youtube.com/embed/abcdefghij0">`,
      para(1) + para(2),
    );
    const { videos } = extractArticleContent(html, "https://pub.com/s");
    expect(videos.filter((m: { type: string }) => m.type === "video_file").length).toBe(0);
  });

  it("extracts an inline WordPress core/video block (<video src>) from the body", () => {
    const html = page(
      "",
      para(1) +
        `<figure class="wp-block-video"><video controls poster="https://cdn.pub.com/p.jpg" src="https://cdn.pub.com/clip.mp4"></video></figure>` +
        para(2),
    );
    const { videos } = extractArticleContent(html, "https://pub.com/s");
    const vf = videos.filter((m: { type: string }) => m.type === "video_file");
    expect(vf.length).toBe(1);
    expect(vf[0].url).toBe("https://cdn.pub.com/clip.mp4");
    expect(vf[0].poster).toBe("https://cdn.pub.com/p.jpg");
  });

  it("extracts inline <video><source> and keeps only one source per clip", () => {
    const html = page(
      "",
      para(1) +
        `<video controls><source src="https://cdn.pub.com/a.webm" type="video/webm"><source src="https://cdn.pub.com/a.mp4" type="video/mp4"></video>` +
        para(2),
    );
    const { videos } = extractArticleContent(html, "https://pub.com/s");
    expect(videos.filter((m: { type: string }) => m.type === "video_file").length).toBe(1);
  });

  it("survives pathologically deep JSON-LD without throwing (stack-guard)", () => {
    // Build the nested JSON by string concat (NOT JSON.stringify, which would
    // itself overflow). Whether JSON.parse rejects it (caught) or it parses and
    // the depth-capped walk bails, extractArticleContent must never throw.
    const depth = 8000;
    const deep = '{"child":'.repeat(depth) + '{"@type":"Thing"}' + "}".repeat(depth);
    const html = page(`<script type="application/ld+json">${deep}</script>`, para(1) + para(2));
    expect(() => extractArticleContent(html, "https://pub.com/s")).not.toThrow();
  });
});

describe("videos: a story shows its own video, never a page's suggestions (2026-12-21)", () => {
  const ids = ["XceajFwN5kY", "VxMWdoDn93E", "uJwThI-egwA", "G8Ks2zHPLD8", "tYbhmMoDi08", "wmhR3ZKRBvw", "F1BAFy2rukw"];
  // A YouTube watch page: the video's own player plus a rail of suggested ones.
  const watchPage = `<html><head><meta property="og:image" content="https://i.ytimg.com/vi/uEJ67ctpTdU/maxresdefault.jpg">` +
    `<link rel="canonical" href="https://www.youtube.com/watch?v=uEJ67ctpTdU"></head><body><article>${para(1)}` +
    `<iframe src="https://www.youtube.com/embed/uEJ67ctpTdU"></iframe></article><aside>` +
    ids.map((id) => `<a href="https://www.youtube.com/watch?v=${id}"><img src="https://i.ytimg.com/vi/${id}/hqdefault.jpg"></a>`).join("") +
    `</aside></body></html>`;
  const videoIds = (list: Array<{ type: string; video_id?: string }>) => list.filter((m) => m.type === "youtube").map((m) => m.video_id);

  it("keeps only the page's own video when the story links straight to YouTube", () => {
    for (const url of ["https://youtu.be/uEJ67ctpTdU", "https://youtu.be/uEJ67ctpTdU?si=DjFp_DJIFwOGtSWb", "https://www.youtube.com/watch?v=uEJ67ctpTdU&t=42s"]) {
      const { media, videos } = extractArticleContent(watchPage, url);
      expect([...media, ...videos]).toHaveLength(1); // no suggested videos, and none of their thumbnails
      expect(videoIds(videos)).toEqual(["uEJ67ctpTdU"]);
    }
  });

  it("reads the video id from every YouTube page form, and nothing else", () => {
    expect(youtubePageVideoId("https://m.youtube.com/watch?feature=share&v=rX797WscX1Q")).toBe("rX797WscX1Q");
    expect(youtubePageVideoId("https://www.youtube.com/shorts/ls0oLn8A9vU")).toBe("ls0oLn8A9vU");
    expect(youtubePageVideoId("https://youtube.com/live/VV4n4O1aaeg?si=x")).toBe("VV4n4O1aaeg");
    expect(youtubePageVideoId("https://youtu.be/2d7x2iXQwW4?is=ZrTfjI4qMXQw")).toBe("2d7x2iXQwW4");
    expect(youtubePageVideoId("https://www.youtube.com/@SomeChannel")).toBeNull();
    expect(youtubePageVideoId("https://www.youtube.com/watch?v=tooLongIdHere")).toBeNull();
    expect(youtubePageVideoId("https://pub.com/story?v=uEJ67ctpTdU")).toBeNull();
    expect(youtubePageVideoId(null)).toBeNull();
  });

  it("on a news site, keeps the story's player and its in-story links, not the sidebar's", () => {
    const html = `<html><body><article>${para(1)}${para(2)}<p>Watch the full hearing <a href="https://www.youtube.com/watch?v=abcdefghij1">on YouTube</a>, long enough to stay in the article body for the reader.</p></article>` +
      `<iframe src="https://www.youtube-nocookie.com/embed/abcdefghij0?rel=0"></iframe>` +
      `<aside>More videos: ${ids.slice(0, 4).map((id) => `<a href="https://youtu.be/${id}">clip</a>`).join(" ")}` +
      `<a href="https://vimeo.com/123456">our reel</a></aside>` +
      `<iframe src="https://www.youtube.com/embed/videoseries?list=PL123"></iframe></body></html>`;
    const { videos } = extractArticleContent(html, "https://pub.com/hearing");
    expect(videoIds(videos).sort()).toEqual(["abcdefghij0", "abcdefghij1"]);
    expect(videos.some((m: { type: string }) => m.type === "vimeo")).toBe(false);
  });

  it("the news reader never re-reads a story finished by hand", () => {
    // Our own write-ups are stamped with no read attempts. The retry branch must
    // require one, or the next run swaps their text and video for YouTube's.
    const src = readFileSync(new URL("../scripts/extract-news-content.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/body_paragraphs\.is\.null,body_extract_attempts\.gt\.0,body_extract_attempts\.lt\./);
  });
});
