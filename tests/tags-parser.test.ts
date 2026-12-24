/**
 * The shared tag parser and the suggestion list. Pure
 * functions: what counts as a tag, and what may be offered while typing one.
 */
import { describe, expect, it } from "vitest";
import {
  addedTags, closestHandle, completeTag, forumRefPath, forumRefUrl, parseForumLink, parseTags,
  replaceHandle, splitMentions, tagAtCaret, TAG_RESERVED_USERNAMES, TAG_WORDS,
} from "@/lib/mentions";
import { tagOptions, unlessTyped } from "@/modules/tags/options";
import { tagHtml } from "@/modules/tags/tag-html";
import { renderMarkdown } from "@/lib/markdown";
import { EMPTY_CONTEXT, needsAnswer, EMPTY_CHECK } from "@/modules/tags/types";

const T = "0f8b2c1e-1111-4222-8333-444455556666";
const P = "1f8b2c1e-1111-4222-8333-444455556666";
const LINK = `https://www.ikratom.org/forum/OK/${T}`;

describe("parseTags", () => {
  it("tells people, crowds, groups and forum posts apart", () => {
    const t = parseTags(`Hi @Paul_E and @everyone, @group/ok-crew see ${LINK}#post-${P}`);
    expect(t.handles).toEqual(["paul_e"]);
    expect(t.words).toEqual(["everyone"]);
    expect(t.groups).toEqual(["ok-crew"]);
    expect(t.forum).toEqual([{ state: "OK", threadId: T, postId: P }]);
  });

  it("never reads a tag out of an email or a web address", () => {
    const t = parseTags("me@everyone.com https://tiktok.com/@paul_e http://x.com/@group/ok www.site.org/@sam");
    expect(t).toEqual({ handles: [], words: [], groups: [], forum: [] });
  });

  it("a longer word that starts with a crowd word is a person", () => {
    expect(parseTags("@everyone1 @leaders_ok")).toMatchObject({ handles: ["everyone1", "leaders_ok"], words: [] });
  });

  it("each tag counts once", () => {
    expect(parseTags(`@amy @AMY @leaders @Leaders ${LINK} ${LINK}`)).toMatchObject({ handles: ["amy"], words: ["leaders"], forum: [{ threadId: T }] });
  });

  it("only our own forum links count", () => {
    expect(parseForumLink(`https://ikratom.org.evil.com/forum/OK/${T}`)).toBeNull();
    expect(parseForumLink(`https://evil.com/ikratom.org/forum/OK/${T}`)).toBeNull();
    expect(parseForumLink("https://www.ikratom.org/forum/OK")).toBeNull();
    expect(parseForumLink(`ikratom.org/forum/ok/${T}?x=1#post-${P}`)).toEqual({ state: "OK", threadId: T, postId: P });
    expect(parseForumLink(`https://www.ikratom.org/forum/national/${T}`)).toEqual({ state: "national", threadId: T, postId: null });
  });

  it("a link made from a post reads back as the same post", () => {
    const ref = { state: "TX", threadId: T, postId: P };
    expect(parseForumLink(forumRefUrl(ref))).toEqual(ref);
    expect(forumRefPath(ref)).toBe(`/forum/TX/${T}#post-${P}`);
  });

  it("the group tag can never be somebody's name", () => {
    expect(TAG_RESERVED_USERNAMES.has("group")).toBe(true);
    for (const w of TAG_WORDS) expect(TAG_RESERVED_USERNAMES.has(w)).toBe(true);
    expect(parseTags("@group hello").handles).toEqual([]);
  });
});

describe("addedTags: an edit counts only what it added", () => {
  it("keeps what was there quiet", () => {
    const t = addedTags(`@amy @group/ok ${LINK}`, `@amy @bob @group/ok @group/tx ${LINK} fixed a typo`);
    expect(t).toEqual({ handles: ["bob"], words: [], groups: ["tx"], forum: [] });
  });
});

describe("splitMentions: what shows on the page", () => {
  it("keeps every character", () => {
    const src = `(@amy) @group/ok-crew, read ${LINK}. @everyone!`;
    expect(splitMentions(src).map((p) => p.text).join("")).toBe(src);
  });
  it("crowd words stay plain, so they don't point at the owner", () => {
    expect(splitMentions("hey @everyone")).toEqual([{ text: "hey @everyone" }]);
  });
});

describe("typing a tag", () => {
  it("knows a name, a group and a forum post apart", () => {
    expect(tagAtCaret("hi @pa", 6)).toEqual({ kind: "member", query: "pa", start: 3 });
    expect(tagAtCaret("@group/ok", 9)).toEqual({ kind: "group", query: "ok", start: 0 });
    expect(tagAtCaret("see #kava bill", 14)).toEqual({ kind: "forum", query: "kava bill", start: 4 });
  });
  it("a heading or a number is not a search", () => {
    expect(tagAtCaret("# Title", 7)).toBeNull();
    expect(tagAtCaret("HB #12", 6)).toBeNull();
  });
  it("puts the pick where the tag was", () => {
    expect(completeTag("see #kava bill please", 4, 14, LINK)).toBe(`see ${LINK} please`);
  });
});

describe("a name nobody has", () => {
  it("offers the name one digit away", () => {
    expect(closestHandle("jess_4", ["amy", "jess_42", "bob"])).toBe("jess_42");
    expect(closestHandle("zzzz", ["amy", "jess_42"])).toBeNull();
  });
  it("swaps only the mistyped tag", () => {
    expect(replaceHandle("@jes hi @jess, jes@x.com", "jes", "jess_42")).toBe("@jess_42 hi @jess, jes@x.com");
  });
  it("stops for an answer only when there is something to say", () => {
    expect(needsAnswer(EMPTY_CHECK)).toBe(false);
    expect(needsAnswer({ ...EMPTY_CHECK, unknown: [{ name: "x", closest: null }] })).toBe(true);
    expect(needsAnswer({ ...EMPTY_CHECK, overLimit: 3 })).toBe(true);
  });
});

describe("the suggestion list", () => {
  const typing = (q: string) => ({ kind: "member" as const, query: q, start: 0 });
  const ctx = { words: [], groups: [{ slug: "ok-crew", name: "OK Crew" }], people: [] };

  it("offers only names it was handed, never a search", () => {
    expect(tagOptions(typing("a"), ["amy", "bob"], EMPTY_CONTEXT, false).map((o) => o.insert)).toEqual(["@amy"]);
    expect(tagOptions(typing("zed"), ["amy"], EMPTY_CONTEXT, false)).toEqual([]);
  });
  it("offers @everyone only when the server said this member may use it", () => {
    expect(tagOptions(typing("ev"), [], ctx, false)).toEqual([]);
    expect(tagOptions(typing("ev"), [], { ...ctx, words: [...TAG_WORDS] }, false).map((o) => o.insert)).toEqual(["@everyone"]);
  });
  it("closes once the tag is typed in full, unless a longer name also fits", () => {
    const list = (q: string) => unlessTyped(tagOptions(typing(q), ["bob", "bobby"], EMPTY_CONTEXT, false), `@${q}`).map((o) => o.insert);
    expect(list("bobby")).toEqual([]);
    expect(list("bob")).toEqual(["@bob", "@bobby"]);
  });
  it("offers the member's groups by name or slug", () => {
    expect(tagOptions(typing(""), [], ctx, false).map((o) => o.insert)).toEqual(["@group/ok-crew"]);
    expect(tagOptions({ kind: "group", query: "crew", start: 0 }, [], ctx, false).map((o) => o.insert)).toEqual(["@group/ok-crew"]);
  });
});

describe("tags in a forum post's formatted text", () => {
  const show = (md: string) => tagHtml(renderMarkdown(md));
  it("highlights a name and links a group", () => {
    const html = show("Thanks **@amy**, ask @group/ok-crew");
    expect(html).toMatch(/<strong><span class="[^"]+">@amy<\/span><\/strong>/);
    expect(html).toMatch(/<a href="\/coalitions\/ok-crew"[^>]*>@group\/ok-crew<\/a>/);
  });
  it("leaves links, emails and code alone", () => {
    for (const md of ["[@amy](https://x.com)", "a@b.com", "`@amy`", "https://tiktok.com/@amy"]) {
      expect(show(md)).toBe(renderMarkdown(md));
    }
  });
  it("can't be used to add markup", () => {
    const html = show('@group/x"onclick=alert(1) <img src=x onerror=alert(1)> @amy<script>1</script>');
    expect(html).not.toMatch(/onerror|<script/);
    expect(html).not.toMatch(/<[^>]*onclick/);
  });
});
