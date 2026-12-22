import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { extractArticleContent } from "../scripts/lib/article-content.mjs";
import { isInsideStory, linkedVideoIds, storyVideos, videoTitleScore } from "../scripts/lib/story-videos.mjs";

// Titles, headlines and layouts below come from real pages checked on 2026-12-21.
type Video = { type: string; url: string; video_id?: string };
const LINES = [
  "Police said the shop had been selling the product to customers for more than a year before the search.",
  "The county health department said it has tracked a steady rise in calls about the drug since last spring.",
  "Lawmakers are expected to take up the measure again when the next session opens early in January.",
  "A spokesperson for the company said the store will appeal the decision before the end of the month.",
];
const story = LINES.map((l) => `<p>${l}</p>`);
const clip = (name: string, url = "https://cdn.pub.com/clip.mp4") =>
  `<script type="application/ld+json">${JSON.stringify({ "@type": "VideoObject", name, contentUrl: url })}</script>`;
const player = (id: string) => `<iframe src="https://www.youtube.com/embed/${id}"></iframe>`;
const page = ({ head = "", body = story.join(""), after = "" }) =>
  `<html><head>${head}</head><body><h1>Headline</h1><article>${body}</article>${after}</body></html>`;
const pick = async (html: string, title: string, info: Record<string, { title?: string; gone?: boolean }> = {}, outlet = "") => {
  const got = extractArticleContent(html, "https://pub.com/s");
  const kept = (await storyVideos({ html, ...got }, { title, outlet }, async (v: Video) => info[v.video_id ?? v.url] ?? {})) as Video[];
  return kept.map((v) => v.video_id ?? v.url);
};

describe("a story never shows an unrelated video", () => {
  it.each([
    ["Today's Video Headlines", "What is Kratom? The drug Brandon Clarke was arrested for"],
    ["TV5 News Update: Wednesday evening, November 5", "Tuscola Co. Sheriff, Chief Medical Examiner detail dangers of kratom"],
    ["KOTA News App Promo", "Study ranks major airports most likely to face Thanksgiving delays"],
    ["Lions win fifth straight game with victory over Bronchos", "MSSU battle back to take series opener against Central"],
    ["Video: Sgt. Kiel Nowers talks about the 'Pack the Cruiser' food drive", "Bloomington man accused of selling fentanyl that led to death"],
  ])("drops the page's %s clip", async (name, title) => {
    expect(await pick(page({ head: clip(name) }), title)).toEqual([]);
  });

  it("drops a sidebar link, a player far from the story, and a promo played inside it", async () => {
    const info = { sidebarvid1: { title: "Robert De Niro Monologue - SNL" }, farplayer01: { title: "Unique approaches to solving homelessness, as need rises" }, promoinside: { title: "Evening Headlines -- customers, police and county" } };
    const html = page({ body: story[0] + player("promoinside") + story.slice(1).join(""), after: `${" ".repeat(9000)}<aside><a href="https://youtu.be/sidebarvid1">x</a>${player("farplayer01")}</aside>` });
    expect(await pick(html, "Local nonprofit warns of dangerous rise in kratom use", info)).toEqual([]);
  });

  it("drops an in-story player whose title shares no word with the story", async () => {
    const html = page({ body: story[0] + player("strangevid1") + story.slice(1).join("") });
    expect(await pick(html, "Kratom ban moves ahead", { strangevid1: { title: "Avengers: Doomsday | Final Trailer" } })).toEqual([]);
  });

  it("drops a deleted or private video, which would be a dead box", async () => {
    const html = page({ body: story[0] + player("goneprivate") + story.slice(1).join("") });
    expect(await pick(html, "Kratom ban moves ahead", { goneprivate: { gone: true } })).toEqual([]);
  });

  it("the outlet's own name never makes a promo fit", () => {
    const promo = "Hindustan Times@100 - Voice Of The Nation. Since 1924";
    expect(videoTitleScore(promo, "What is kava? Major warnings issued | Hindustan Times", "Hindustan Times")).toBe(0);
  });

  it("candidates are never saved unchecked: the news reader goes through storyVideos", () => {
    const src = readFileSync(new URL("../scripts/extract-news-content.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/const videos = await storyVideos\(/);
    expect(src).not.toMatch(/got\.videos|saved\.videos/);
  });
});

describe("a story keeps its own videos", () => {
  it("keeps a station clip about kratom, or about the same event as the headline", async () => {
    expect(await pick(page({ head: clip("Leaders stress dangers of Kratom") }), "Gov. Reynolds warns of risks, calls for total state ban")).toHaveLength(1);
    expect(await pick(page({ head: clip("Several new laws are hitting Tennessee on July 1st") }), "New Tennessee laws drop on July 1, 2026; Jackson reacts")).toHaveLength(1);
  });

  it("keeps a clip whose title fits the text, not the headline", async () => {
    expect(await pick(page({ head: clip("Company will appeal decision, spokesperson says") }), "Shop clerk, son charged")).toHaveLength(1);
  });

  it("keeps the player placed in the story, even with an odd title or none we can read", async () => {
    const html = page({ body: story[0] + player("thenewaddic") + story[1] + player("cantberead1") + story.slice(2).join("") });
    const kept = await pick(html, "Why this supplement is called 'gas station heroin'", { thenewaddic: { title: "The new drug" } });
    expect(kept.sort()).toEqual(["cantberead1", "thenewaddic"]);
  });

  it("keeps a town meeting the story links to", async () => {
    const link = `<p>The <a href="https://www.youtube.com/watch?v=towncouncil">county board took up the matter at its January meeting</a> after a long public hearing.</p>`;
    expect(await pick(page({ body: story.join("") + link }), "Kratom ban moves ahead", { towncouncil: { title: "County Board Work Session 02-02-26" } })).toEqual(["towncouncil"]);
  });

  it("keeps a video linked outside the story when its title fits, two at most, best first", async () => {
    const titles = { ownclipxxx1: "Clinton Township officials target Kratom sales with ordinance", explainer01: "Kratom explained", explainer02: "What is 7-OH?", songvideo01: "Cole Goodwin - Howdy (Official Video)" };
    const links = Object.keys(titles).reverse().map((id) => `<a href="https://youtu.be/${id}">x</a>`).join("");
    const info = Object.fromEntries(Object.entries(titles).map(([id, title]) => [id, { title }]));
    const kept = await pick(page({ after: `<aside>${links}</aside>` }), titles.ownclipxxx1, info);
    expect(kept).toHaveLength(2);
    expect(kept[0]).toBe("ownclipxxx1");
    expect(kept).not.toContain("songvideo01");
  });

  it("a story that IS a YouTube video keeps that video without a lookup", async () => {
    const html = `<html><body><a href="https://youtu.be/sidebarvid1">x</a></body></html>`;
    const url = "https://youtu.be/uEJ67ctpTdU";
    const got = extractArticleContent(html, url);
    const kept = (await storyVideos({ html, ...got }, { title: "Kratom" }, async () => { throw new Error("no lookup needed"); })) as Video[];
    expect(kept.map((v) => v.video_id)).toEqual(["uEJ67ctpTdU"]);
  });

  it("saves only the fields the page shows", async () => {
    const html = page({ head: clip("Kratom explained") });
    const got = extractArticleContent(html, "https://pub.com/s");
    const [v] = await storyVideos({ html, ...got }, { title: "Kratom ban" }, async () => ({}));
    expect(Object.keys(v as object).sort()).toEqual(["type", "url"]);
  });
});

describe("reading the page", () => {
  it("finds linked ids in links and page data, once each, skipping ones already listed", () => {
    const html = `<a href="https://www.youtube.com/watch?feature=x&amp;v=aaaaaaaaaa1">a</a><a href="https://youtu.be/aaaaaaaaaa2?si=q">b</a>` +
      `<source type="video/youtube" src="https://www.youtube.com/watch?v=9h1tV-s4Zp0&#038;rel=0">` +
      `<script>{"yt_id":"ftr98QSkl34","yt_channel":"UCqMdEOPBZbGPykVOhUqWqfA"} self.push("{\\"videoId\\":\\"_qouwmpiY2E\\"}")</script>` +
      `<div data-react-props='{"videoId":"Xyrv09chdSE","start":0}'></div><i data-p="{&quot;videoId&quot;:&quot;aaaaaaaaaa3&quot;}"></i>` +
      `<a href="https://youtu.be/ftr98QSkl34">again</a><a href="https://youtu.be/keptalready">kept</a>`;
    expect(linkedVideoIds(html, [{ video_id: "keptalready" }]).sort()).toEqual(
      ["9h1tV-s4Zp0", "Xyrv09chdSE", "_qouwmpiY2E", "aaaaaaaaaa1", "aaaaaaaaaa2", "aaaaaaaaaa3", "ftr98QSkl34"].sort(),
    );
    expect(linkedVideoIds(null)).toEqual([]);
  });

  it("knows a player in the story from one in the author's bio", () => {
    const text = LINES.join(" "); // some pages come back as one long line
    expect(isInsideStory(page({ body: story[0] + player("inthestory1") + story.slice(1).join("") }), "embed/inthestory1", text)).toBe(true);
    const bio = `<script>{"longBio":"<iframe src=\\"https://www.youtube.com/embed/reporterbio\\">"}</script>`;
    expect(isInsideStory(page({ after: " ".repeat(5000) + bio }), "embed/reporterbio", text)).toBe(false);
    expect(isInsideStory("", "x", text)).toBe(false);
  });
});
