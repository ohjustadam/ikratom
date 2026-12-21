import { describe, it, expect } from "vitest";
import { linkedVideoIds, relatedVideoIds, videoTitleScore } from "../scripts/lib/related-videos.mjs";

// Real pages checked on 2026-12-21, cut down to the part that names the video.
describe("videos a page links to outside the article body", () => {
  it("finds ids in links and in page data, once each, skipping ones already kept", () => {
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

  it("a title fits when it is about kratom or shares two telling words with the headline", () => {
    expect(videoTitleScore("Doctor talks about dangers of kratom", "Kratom poisonings surged 1,200% over the past decade")).toBeGreaterThan(0);
    expect(videoTitleScore("Texas vape ban vaporizes customer choices and business sales", "Poof... Texas vape ban vaporizes customer choices")).toBeGreaterThan(0);
    for (const stray of ["The BEST Hike at Devil’s Lake State Park in Wisconsin!", "Robert De Niro Monologue - SNL", "National Anthem on FOX 8 (1:35)", ""]) {
      expect(videoTitleScore(stray, "Governor Kim Reynolds Wants a ‘Total Ban’ on This Gas Station Product"), stray).toBe(0);
    }
  });

  it("the outlet's own name never makes a promo fit", () => {
    const promo = "Hindustan Times@100 - Voice Of The Nation. Since 1924";
    expect(videoTitleScore(promo, "What is kava? Major warnings issued | Hindustan Times", "Hindustan Times")).toBe(0);
  });

  it("keeps the two best fits and drops a video whose title can't be read", async () => {
    const titles: Record<string, string | null> = {
      own: "Clinton Township officials target Kratom sales with ordinance", other: "Kratom explained", third: "What is 7-OH?", song: "Cole Goodwin - Howdy (Official Video)", gone: null,
    };
    const story = { title: "Clinton Township officials target Kratom sales with ordinance", outlet: "WDIV" };
    const kept = await relatedVideoIds(["song", "gone", "other", "own", "third"], story, async (id: string) => titles[id]);
    expect(kept).toHaveLength(2);
    expect(kept[0]).toBe("own");
    expect(kept).not.toContain("song");
    expect(kept).not.toContain("gone");
  });
});
