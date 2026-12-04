/**
 * Video library v2 (migration 0346): the topic tagger, the link parsers the
 * Share it box routes on, the podcast feed parser, and the migration's safety.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { topicFor, titleKey, youtubeId, podcastShow, parseDuration, parsePodcastFeed, TOPICS, TOPIC_LABELS } from "../scripts/lib/video-library.mjs";

describe("topicFor — real tracked-channel titles (2026-11-28)", () => {
  it.each([
    ["Tracy from Connecticut: My Kratom Story", "stories"],
    ["Mollie from West Virginia: My Kratom Stor", "stories"], // YouTube's feed cuts some titles
    ["Bruce, California: My Krat☘️m Story", "stories"],
    ["Why the DEA Rejected the FDA's Push for a Schedule I Ban", "hearings"],
    ["Brad Miller's Testimony at GA Judiciary Hearing in Feb | KSP Clips", "hearings"],
    ["Congressional Briefing on Stopping Synthetics", "hearings"],
    ["NIH Announces Major 2026 Study After $100M in Federal Research", "science"],
    ["Episode 6: Wednesday Forestbear -- Kratom's Discord Queen", "interviews"],
    ["Kratom, Addiction & Chronic Pain: Jay Chirino Joins the Conversation", "interviews"],
    ["7-OH vs. Kratom (The Truth)", "education"],
    ["Press Conference from Atlanta Georgia", "news"],
    ["Follow the AKA across all platforms.", "promo"],
    ["The Label Matters", "other"],
  ])("%s -> %s", (title, topic) => expect(topicFor(title)).toBe(topic));

  it("lets the description break a tie only for policy and science", () => {
    expect(topicFor("The Label Matters", "New FDA rules on labels")).toBe("hearings");
    expect(topicFor("The Label Matters", "Learn more on our website")).toBe("other");
  });

  it("labels every topic the page can show", () => {
    for (const t of TOPICS) expect((TOPIC_LABELS as Record<string, string>)[t]).toBeTruthy();
    expect(titleKey("Follow the AKA, across ALL platforms!")).toBe("follow the aka across all platforms");
  });
});

describe("youtubeId", () => {
  it.each([
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10s", "dQw4w9WgXcQ"],
    ["https://youtu.be/dQw4w9WgXcQ?si=abc", "dQw4w9WgXcQ"],
    ["https://m.youtube.com/shorts/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://www.youtube.com/live/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
  ])("%s", (url, id) => expect(youtubeId(url)).toBe(id));

  it("ignores channels, look-alike hosts and bad ids", () => {
    expect(youtubeId("https://www.youtube.com/@KratomRealTalk")).toBeNull();
    expect(youtubeId("https://evil-youtube.com/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(youtubeId("https://www.youtube.com/watch?v=short")).toBeNull();
    expect(youtubeId("not a link")).toBeNull();
  });
});

describe("podcastShow", () => {
  it("reads Apple and Spotify show links, nothing else", () => {
    expect(podcastShow("https://podcasts.apple.com/us/podcast/kratom-science/id1475123456?uo=4")).toEqual({ host: "apple", id: "1475123456" });
    expect(podcastShow("https://open.spotify.com/show/4rOoJ6Egrf8K2IrywzwOMk?si=x")).toEqual({ host: "spotify", id: "4rOoJ6Egrf8K2IrywzwOMk" });
    expect(podcastShow("https://open.spotify.com/episode/4rOoJ6Egrf8K2IrywzwOMk")).toBeNull();
    expect(podcastShow("https://example.com/id1475123456")).toBeNull();
  });
});

describe("podcast feeds", () => {
  const feed = `<rss><channel><title>Show</title>
    <item><title><![CDATA[Ep 2: Hearings &amp; you]]></title><guid isPermaLink="false">g2</guid><link>https://show.example/2</link>
      <pubDate>Thu, 04 Jan 2024 10:00:00 +0000</pubDate><enclosure url="https://cdn.example/2.mp3" type="audio/mpeg"/><itunes:duration>1:02:03</itunes:duration></item>
    <item><title>Ep 1</title><guid>g1</guid><pubDate>Mon, 01 Jan 2024 10:00:00 +0000</pubDate><enclosure url="http://insecure.example/1.mp3"/><itunes:duration>754</itunes:duration></item>
    <item><title>No date</title><guid>g0</guid></item>
  </channel></rss>`;

  it("keeps dated items newest first, https audio only", () => {
    const eps = parsePodcastFeed(feed, 30);
    expect(eps.map((e) => e.guid)).toEqual(["g2", "g1"]);
    expect(eps[0]).toMatchObject({ title: "Ep 2: Hearings & you", audio_url: "https://cdn.example/2.mp3", duration_s: 3723, link: "https://show.example/2" });
    expect(eps[1].audio_url).toBeNull();
    expect(parsePodcastFeed(feed, 1)).toHaveLength(1);
  });

  it("reads durations", () => {
    expect(parseDuration("62:03")).toBe(3723);
    expect(parseDuration("abc")).toBeNull();
    expect(parseDuration("99:00:00")).toBeNull();
  });
});

describe("migration 0346 stays private and bounded", () => {
  const sql = readFileSync(new URL("../supabase/migrations/0346_video_library_v2.sql", import.meta.url), "utf8").toLowerCase();

  it("only shows approved, visible videos publicly, and lets a member see their own", () => {
    expect(sql).toMatch(/community_videos_read_visible[\s\S]*moderation_status = 'approved'/);
    expect(sql).toContain("submitted_by_user_id = (select auth.uid())");
  });

  it("indexes the new FK to profiles and turns on RLS for episodes", () => {
    expect(sql).toContain("on public.community_videos (submitted_by_user_id)");
    expect(sql).toContain("alter table public.podcast_episodes enable row level security");
    expect(sql).not.toMatch(/grant (insert|update|delete|all)[^;]*podcast_episodes to (anon|authenticated)/);
  });

  it("keeps the notice trigger function away from anon and members", () => {
    expect(sql).toContain("revoke all on function public.video_suggestion_notify() from public, anon, authenticated");
  });
});
