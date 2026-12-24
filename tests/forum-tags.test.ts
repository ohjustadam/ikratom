/**
 * Tags in forum posts: who hears, when, and only once.
 * A post waiting for a moderator alerts nobody until it is let through.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetWorld, signIn, seed, rows, wrote, form, redirectedTo } from "./helpers/write-path";

vi.mock("@/modules/notifications/push-fanout", () => ({ fanoutPushNotifications: async () => ({}) }));
vi.mock("@/modules/forum/images", () => ({ attachForumImages: async () => 0 }));

import { createThread, createPost, approveContent } from "@/modules/forum/actions";
import { editForumPost } from "@/modules/forum/edit-actions";

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [AMY, BOB, CAL, MOD, THREAD, POST] = [1, 2, 3, 4, 20, 30].map(uid);
const told = () => rows("notifications").map((n) => [n.user_id, n.kind]);

beforeEach(() => {
  resetWorld();
  signIn({ id: AMY, profile: { username: "amy", state: "OK", forum_post_count: 9 } });
  seed("profiles", [{ id: BOB, username: "bob" }, { id: CAL, username: "cal" }]);
  seed("states", [{ abbr: "OK", name: "Oklahoma" }]);
  seed("forum_threads", [{ id: THREAD, state: "OK", author_id: CAL, title: "Question", body: "hm", moderation_status: "approved", locked: false }]);
  seed("forum_posts", [{ id: POST, thread_id: THREAD, author_id: AMY, body: "hi @bob", moderation_status: "approved", deleted_at: null }]);
});

describe("posting", () => {
  it("a new thread alerts the person it tags, once, even if they follow that forum", async () => {
    seed("forum_subscriptions", [BOB, CAL].map((user_id) => ({ user_id, forum_key: "state:OK", mode: "alerts" })));
    const to = await redirectedTo(() => createThread(form({ title: "Hearing on Tuesday", body: "Can you come **@bob**?", state: "OK" })));
    expect(to).toMatch(/^\/forum\/OK\//);
    await vi.waitFor(() => expect(rows("notifications")).toHaveLength(2));
    expect(told()).toEqual([[BOB, "mention"], [CAL, "forum_new_thread"]]);
    expect(rows("notifications")[0]).toMatchObject({ title: "@amy mentioned you in the Oklahoma forum", body: "Can you come @bob?", link: to });
  });

  it("a reply opens at the reply", async () => {
    await createPost(form({ thread_id: THREAD, body: "ask @bob" }));
    const id = rows("forum_posts").at(-1)!.id;
    expect(rows("notifications")[0]).toMatchObject({ user_id: BOB, link: `/forum/OK/${THREAD}#post-${id}` });
  });

  it("the owner's @everyone waits until the number was shown; for anyone else it is just a word", async () => {
    await createPost(form({ thread_id: THREAD, body: "hello @everyone" }));
    expect(wrote("forum_posts", "insert")).toHaveLength(1);
    expect(told()).toEqual([]);
    signIn({ id: MOD, role: "owner", profile: { username: "boss" } });
    expect(await createPost(form({ thread_id: THREAD, body: "listen @everyone" }))).toMatchObject({ error: expect.stringMatching(/Not posted yet/) });
    expect(wrote("forum_posts", "insert")).toHaveLength(1);
    await createPost(form({ thread_id: THREAD, body: "listen @everyone", confirmed_words: "everyone" }));
    expect(told().map(([, k]) => k)).toEqual(["site_tag", "site_tag", "site_tag"]);
  });
});

describe("a post held for review", () => {
  beforeEach(() => {
    rows("profiles").find((p) => p.id === AMY)!.forum_post_count = 0;
  });

  it("alerts nobody until a moderator lets it through, and then only once", async () => {
    await createPost(form({ thread_id: THREAD, body: "first post, see https://example.com and @bob" }));
    const post = rows("forum_posts").at(-1)!;
    expect(["pending", "auto_flagged"]).toContain(post.moderation_status);
    expect(told()).toEqual([]);

    signIn({ id: MOD, role: "admin", profile: { username: "mod" } });
    post.thread = { state: "OK" }; // the fake database can't join a post to its thread
    await approveContent({ targetType: "post", targetId: post.id as string });
    expect(told()).toEqual([[BOB, "mention"]]);
    expect(rows("notifications")[0].title).toBe("@amy mentioned you in the Oklahoma forum");
    await approveContent({ targetType: "post", targetId: post.id as string });
    expect(told()).toHaveLength(1);
  });

  it("a post members reported was up already, so letting it stay alerts nobody again", async () => {
    rows("forum_posts")[0].moderation_status = "flagged";
    signIn({ id: MOD, role: "admin", profile: { username: "mod" } });
    await approveContent({ targetType: "post", targetId: POST });
    expect(told()).toEqual([]);
  });
});

describe("editing", () => {
  it("alerts only the person the edit adds", async () => {
    await editForumPost({ postId: POST, body: "hi @bob and @cal" });
    expect(told()).toEqual([[CAL, "mention"]]);
  });

  it("a moderator fixing someone's words alerts nobody", async () => {
    signIn({ id: MOD, role: "admin", profile: { username: "mod" } });
    await editForumPost({ postId: POST, body: "hi @bob and @cal" });
    expect(told()).toEqual([]);
  });
});
