/**
 * The forum's server actions: new threads, replies, reactions, reports and the
 * moderator queue (approve / remove, singly and in bulk).
 *
 * What a bad call here costs: spam in front of every member, a moderator
 * action by someone who is not one, or a new account that skips the review all
 * other new accounts go through. So the things pinned are:
 *   - a signed-out caller, a locked account, a repeat post, a sales pitch and a
 *     member in a residents-only thread are refused before the post is written;
 *   - every user-driven write calls the rate limiter under the documented key;
 *   - moderator actions refuse non-moderators and admins without 2FA before any
 *     write, never act on someone ranked above the moderator, and write the
 *     audit log;
 *   - the row written carries the expected columns, text capped and bad
 *     state / tag / ids replaced by safe defaults.
 *
 * Harness: tests/helpers/write-path.ts. No network, no database.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  world, resetWorld, signIn, signOut, seed, rows, writes, wrote, inserted, rateCallsFor,
  audited, form, redirectedTo, grantPermission, USER_ID,
} from "./helpers/write-path";

const attached = vi.hoisted(() => ({ calls: [] as Record<string, unknown>[], count: 0 }));
vi.mock("@/modules/forum/images", () => ({
  attachForumImages: async (a: Record<string, unknown>) => { attached.calls.push(a); return attached.count; },
}));

import {
  createThread, createPost, toggleReaction, reportContent, approveContent, removeContent,
  bulkApproveContent, bulkRemoveContent, moderationQueueCount,
} from "../src/modules/forum/actions";

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const THREAD = uid(10);
const POST = uid(20);
const OTHER = uid(2);
const OLD = "2025-01-01T00:00:00.000Z";

beforeEach(() => {
  resetWorld();
  attached.calls.length = 0;
  attached.count = 0;
  signIn({ profile: { state: "OK", forum_post_count: 5 } });
});

describe("createThread: refused before the thread is written", () => {
  const good = () => form({ title: "A real question about HB 12", body: "What does it change?", state: "OK" });
  const noThread = () => expect(wrote("forum_threads")).toEqual([]);

  it("when signed out", async () => {
    signOut();
    expect(await createThread(good())).toEqual({ error: "Sign in to post." });
    noThread();
    expect(world.rateCalls).toEqual([]);
  });

  it("under the per-user and per-network rate limits, with the documented keys", async () => {
    world.rateAllow = (k) => !k.startsWith("forum:thread:user:");
    expect(await createThread(good())).toMatchObject({ error: expect.stringMatching(/lot of threads/) });
    world.rateAllow = (k) => !k.startsWith("forum:thread:ip:");
    expect(await createThread(good())).toMatchObject({ error: expect.stringMatching(/Too many new threads/) });
    expect(rateCallsFor("forum:thread:user:")[0]).toEqual({ key: `forum:thread:user:${USER_ID}`, max: 10, windowSeconds: 3600 });
    expect(rateCallsFor("forum:thread:ip:")[0]).toEqual({ key: `forum:thread:ip:${world.ip}`, max: 30, windowSeconds: 3600 });
    noThread();
  });

  it("with no title, or a title under four characters", async () => {
    expect(await createThread(form({ title: "   " }))).toEqual({ error: "Title is required." });
    expect(await createThread(form({ title: "abc" }))).toEqual({ error: "Title must be at least 4 characters." });
    noThread();
  });

  it("for a sales pitch", async () => {
    const out = await createThread(form({ title: "Great kratom here", body: "Use my code SAVE for 20% off" }));
    expect(out).toMatchObject({ error: expect.stringMatching(/not selling/) });
    noThread();
  });

  it("for a locked account", async () => {
    world.db.tables.profiles[0].account_locked_at = "2026-12-01T00:00:00.000Z";
    expect(await createThread(good())).toEqual({ error: "This account is locked." });
    noThread();
  });

  it("for the same words again inside ten minutes", async () => {
    seed("forum_threads", [{ author_id: USER_ID, title: "A real question about HB 12", body: "What does it change?", created_at: new Date().toISOString() }]);
    expect(await createThread(good())).toEqual({ error: "You just posted that. Give it a few minutes." });
    expect(wrote("forum_threads")).toEqual([]);
  });

  it("for a new account past its allowance (3 threads a day)", async () => {
    world.db.tables.profiles[0].created_at = new Date().toISOString();
    world.rateAllow = (k) => !k.startsWith("forum:new:thread:");
    expect(await createThread(good())).toMatchObject({ error: expect.stringMatching(/New accounts/) });
    expect(rateCallsFor("forum:new:thread:")[0]).toEqual({ key: `forum:new:thread:${USER_ID}`, max: 3, windowSeconds: 86_400 });
    noThread();
  });
});

describe("createThread: the write", () => {
  it("writes the thread with expected columns, capped text and safe defaults, then redirects", async () => {
    const fd = form({
      title: "T".repeat(300), body: "B".repeat(25_000), state: "ok", locality: "L".repeat(200),
      tag: "not-a-tag", residents_only: "on", community_id: "not-a-uuid",
    });
    const to = await redirectedTo(() => createThread(fd));
    const row = inserted("forum_threads");
    expect(row).toMatchObject({
      author_id: USER_ID, author_state: "OK", state: "OK", tag: "general", community_id: null,
      residents_only: true, moderation_status: "approved",
    });
    expect((row.title as string).length).toBe(200);
    expect((row.body as string).length).toBe(20_000);
    expect((row.locality as string).length).toBe(120);
    expect(to).toMatch(/^\/forum\/OK\/forum_threads-/);
    expect(wrote("forum_threads", "insert")[0].actor).toBe("user");
  });

  it("a state that is not two letters becomes national", async () => {
    const to = await redirectedTo(() => createThread(form({ title: "A national question", state: "Oklahoma" })));
    expect(inserted("forum_threads").state).toBeNull();
    expect(to).toMatch(/^\/forum\/national\//);
  });

  it("only tags the thread with a community that exists and is active", async () => {
    const live = uid(31);
    seed("forum_communities", [{ id: live, is_active: true }, { id: uid(32), is_active: false }]);
    await redirectedTo(() => createThread(form({ title: "Community question", community_id: live })));
    expect(inserted("forum_threads").community_id).toBe(live);
    world.db.calls = [];
    world.db.tables.forum_threads = [];
    await redirectedTo(() => createThread(form({ title: "Community question 2", community_id: uid(32) })));
    expect(inserted("forum_threads").community_id).toBeNull();
  });

  it("holds a post with a link for review instead of publishing it, and tells no subscribers", async () => {
    seed("forum_subscriptions", [{ user_id: OTHER, forum_key: "state:OK", mode: "alerts" }]);
    await redirectedTo(() => createThread(form({ title: "Look at this", body: "see http://spam.example/buy", state: "OK" })));
    expect(inserted("forum_threads").moderation_status).toBe("auto_flagged");
    await Promise.resolve();
    expect(wrote("notifications")).toEqual([]);
  });

  it("alerts state subscribers about an approved thread, never the author", async () => {
    seed("forum_subscriptions", [
      { user_id: OTHER, forum_key: "state:OK", mode: "alerts" },
      { user_id: USER_ID, forum_key: "state:OK", mode: "alerts" },
    ]);
    await redirectedTo(() => createThread(form({ title: "Hearing next week", state: "OK" })));
    await vi.waitFor(() => expect(wrote("notifications", "insert")).toHaveLength(1));
    const sent = wrote("notifications", "insert")[0].payload as { user_id: string; kind: string }[];
    expect(sent.map((n) => n.user_id)).toEqual([OTHER]);
    expect(sent[0].kind).toBe("forum_new_thread");
  });

  it("returns the database's error and does not redirect", async () => {
    world.db.failOn["forum_threads.insert"] = "boom";
    expect(await createThread(form({ title: "A real question" }))).toEqual({ error: "boom" });
    expect(attached.calls).toEqual([]);
  });

  it("attaches the member's photos with the new thread's id", async () => {
    await redirectedTo(() => createThread(form({ title: "With pictures", photo_ids: [uid(41), uid(42)] })));
    expect(attached.calls[0]).toMatchObject({ userId: USER_ID, postId: null, photoIds: [uid(41), uid(42)] });
  });
});

describe("createPost", () => {
  const open = () => seed("forum_threads", [{ id: THREAD, state: "OK", residents_only: false, locked: false }]);
  const reply = (extra: Record<string, string> = {}) => form({ thread_id: THREAD, body: "A thoughtful reply", ...extra });

  it("is refused when signed out, with no thread or an empty body, before any write", async () => {
    open();
    signOut();
    expect(await createPost(reply())).toEqual({ error: "Sign in to reply." });
    signIn({ id: uid(77) });
    expect(await createPost(form({ body: "x" }))).toEqual({ error: "Missing thread." });
    expect(await createPost(form({ thread_id: THREAD, body: "   " }))).toEqual({ error: "Reply can't be empty." });
    expect(wrote("forum_posts")).toEqual([]);
  });

  it("calls the per-user and per-network limiters", async () => {
    open();
    await createPost(reply());
    expect(rateCallsFor("forum:post:")).toEqual([
      { key: `forum:post:user:${USER_ID}`, max: 30, windowSeconds: 3600 },
      { key: `forum:post:ip:${world.ip}`, max: 100, windowSeconds: 3600 },
    ]);
    world.rateAllow = false;
    expect(await createPost(reply())).toMatchObject({ error: expect.stringMatching(/replied a lot/) });
  });

  it("is refused for a missing thread, a locked thread and a sales pitch", async () => {
    expect(await createPost(reply())).toEqual({ error: "Thread not found." });
    seed("forum_threads", [{ id: THREAD, state: "OK", residents_only: false, locked: true }]);
    expect(await createPost(reply())).toEqual({ error: "Thread is locked." });
    world.db.tables.forum_threads[0].locked = false;
    expect(await createPost(reply({ body: "DM me for prices" }))).toMatchObject({ error: expect.stringMatching(/not selling/) });
    expect(wrote("forum_posts")).toEqual([]);
  });

  it("keeps out-of-state members out of a residents-only thread, but lets a leader in", async () => {
    seed("forum_threads", [{ id: THREAD, state: "TX", residents_only: true, locked: false }]);
    expect(await createPost(reply())).toMatchObject({ error: expect.stringMatching(/TX residents only/) });
    expect(wrote("forum_posts")).toEqual([]);
    signIn({ id: uid(78), role: "leader", profile: { state: "OK" } });
    expect((await createPost(reply())) as { ok?: boolean }).toMatchObject({ ok: true });
  });

  it("refuses the same words twice inside ten minutes", async () => {
    open();
    seed("forum_posts", [{ author_id: USER_ID, body: "A thoughtful   REPLY", created_at: new Date().toISOString() }]);
    expect(await createPost(reply())).toEqual({ error: "You just posted that. Give it a few minutes." });
  });

  it("writes the reply with expected columns and tells the member what moderation decided", async () => {
    open();
    const out = await createPost(reply({ parent_post_id: POST, body: "R".repeat(25_000) }));
    expect(out).toMatchObject({ ok: true, moderationStatus: "approved", imagesHeld: false });
    const row = inserted("forum_posts");
    expect(row).toMatchObject({ thread_id: THREAD, parent_post_id: POST, author_id: USER_ID, author_state: "OK", moderation_status: "approved" });
    expect((row.body as string).length).toBe(20_000);
    expect(world.revalidated).toContain(`/forum/OK/${THREAD}`);
  });

  it("returns the database error", async () => {
    open();
    world.db.failOn["forum_posts.insert"] = "boom";
    expect(await createPost(reply())).toEqual({ error: "boom" });
  });
});

describe("toggleReaction", () => {
  it("refuses a signed-out caller, and an unknown target type or reaction, before writing", async () => {
    signOut();
    expect(await toggleReaction({ targetType: "post", targetId: POST, reaction: "upvote" })).toEqual({ error: "Sign in to react." });
    signIn({ id: uid(77) });
    expect(await toggleReaction({ targetType: "user" as never, targetId: POST, reaction: "upvote" })).toEqual({ error: "Invalid target." });
    expect(await toggleReaction({ targetType: "post", targetId: POST, reaction: "angry" as never })).toEqual({ error: "Invalid reaction." });
    expect(writes()).toEqual([]);
  });

  it("adds a reaction, and the second call takes it back off", async () => {
    expect(await toggleReaction({ targetType: "post", targetId: POST, reaction: "helpful" })).toEqual({ ok: true, removed: false });
    expect(inserted("forum_reactions")).toMatchObject({ user_id: USER_ID, target_type: "post", target_id: POST, reaction: "helpful" });
    expect(await toggleReaction({ targetType: "post", targetId: POST, reaction: "helpful" })).toEqual({ ok: true, removed: true });
    expect(rows("forum_reactions")).toEqual([]);
  });
});

describe("reportContent", () => {
  const report = (extra: Partial<Parameters<typeof reportContent>[0]> = {}) =>
    reportContent({ targetType: "post", targetId: POST, reasonCategory: "spam", reason: "  buy my stuff  ", ...extra });

  beforeEach(() => seed("forum_posts", [{ id: POST, author_id: OTHER, moderation_status: "approved" }]));

  it("is refused when signed out, on a bad target or category, and over 20 an hour", async () => {
    signOut();
    expect(await report()).toEqual({ error: "Sign in to report content." });
    signIn({ id: uid(77) });
    expect(await report({ targetType: "user" as never })).toEqual({ error: "Invalid target." });
    expect(await report({ reasonCategory: "rude" as never })).toEqual({ error: "Invalid category." });
    world.rateAllow = false;
    expect(await report()).toMatchObject({ error: expect.stringMatching(/reported a lot/) });
    expect(rateCallsFor("forum:report:user:").pop()).toEqual({ key: "forum:report:user:" + uid(77), max: 20, windowSeconds: 3600 });
    expect(writes()).toEqual([]);
  });

  it("will not take a report on a post that is gone, or on your own post", async () => {
    expect(await report({ targetId: uid(99) })).toEqual({ error: "That's already gone." });
    world.db.tables.forum_posts[0].author_id = USER_ID;
    expect(await report()).toEqual({ error: "You can't report your own post." });
    expect(wrote("forum_post_reports")).toEqual([]);
  });

  it("writes one report, trimmed, and does not write a second from the same member", async () => {
    expect(await report()).toEqual({ ok: true });
    expect(inserted("forum_post_reports")).toMatchObject({ reporter_id: USER_ID, post_id: POST, reason: "buy my stuff", reason_category: "spam" });
    expect(await report()).toEqual({ ok: true });
    expect(wrote("forum_post_reports", "insert")).toHaveLength(1);
  });

  it("hides the post at three reports from week-old accounts, not from brand-new ones", async () => {
    const weekOld = ["a", "b"].map((x, i) => ({ id: uid(60 + i), created_at: OLD }));
    seed("profiles", weekOld);
    seed("forum_post_reports", weekOld.map((p) => ({ post_id: POST, reporter_id: p.id, resolved_at: null })));
    await report();
    expect(rows("forum_posts")[0].moderation_status).toBe("user_flagged");

    world.db.tables.forum_posts[0].moderation_status = "approved";
    world.db.tables.profiles = world.db.tables.profiles.map((p) => (p.id === USER_ID ? { ...p, created_at: new Date().toISOString() } : p));
    world.db.tables.forum_post_reports = world.db.tables.forum_post_reports.filter((r) => r.reporter_id !== USER_ID);
    await report();
    expect(rows("forum_posts")[0].moderation_status).toBe("approved");
  });
});

describe("moderator actions: refused before any write", () => {
  const refuse = async (run: () => Promise<unknown>) => {
    const out = (await run()) as { error?: string };
    expect(out.error).toBeTruthy();
    expect(writes()).toEqual([]);
    expect(world.audits).toEqual([]);
    return out.error;
  };
  const all: [string, () => Promise<unknown>][] = [
    ["approveContent", () => approveContent({ targetType: "post", targetId: POST })],
    ["removeContent", () => removeContent({ targetType: "post", targetId: POST })],
    ["bulkApproveContent", () => bulkApproveContent({ posts: [POST] })],
    ["bulkRemoveContent", () => bulkRemoveContent({ posts: [POST] })],
  ];

  it.each(all)("%s refuses a signed-out caller and a plain member", async (_n, run) => {
    signOut();
    expect(await refuse(run)).toBe("Moderators only.");
    signIn({ id: uid(77), role: "member" });
    expect(await refuse(run)).toBe("Moderators only.");
  });

  it.each(all)("%s refuses a member whose moderation grant the owner revoked from a leader", async (_n, run) => {
    signOut();
    const id = signIn({ id: uid(78), role: "leader" });
    grantPermission(id, "moderate_forum", false);
    expect(await refuse(run)).toBe("Moderators only.");
  });

  it.each(all)("%s refuses an admin with no 2FA factor, and one who has not entered the code", async (_n, run) => {
    signOut();
    signIn({ id: uid(79), role: "admin", mfa: "none" });
    expect(await refuse(run)).toMatch(/Two-factor authentication is required/);
    signOut();
    signIn({ id: uid(80), role: "admin", mfa: "enrolled" });
    expect(await refuse(run)).toMatch(/^Two-factor verification required/);
  });

  it("moderationQueueCount reports 0 to a non-moderator and makes no count query", async () => {
    signOut();
    signIn({ id: uid(77), role: "member" });
    expect(await moderationQueueCount()).toBe(0);
    expect(world.db.calls.some((c) => c.table === "forum_posts")).toBe(false);
  });
});

describe("moderator actions: the write", () => {
  beforeEach(() => {
    signOut();
    resetWorld();
    signIn({ id: uid(5), role: "admin", mfa: "verified" });
    seed("forum_posts", [{ id: POST, author_id: OTHER, moderation_status: "auto_flagged" }]);
    seed("forum_post_reports", [{ post_id: POST, reporter_id: uid(6), resolved_at: null }]);
  });

  it("approveContent approves, resolves the open reports and audits", async () => {
    expect(await approveContent({ targetType: "post", targetId: POST })).toEqual({ ok: true });
    expect(rows("forum_posts")[0]).toMatchObject({ moderation_status: "approved", flag_reason: null });
    expect(rows("forum_post_reports")[0]).toMatchObject({ resolution: "approved", resolved_by: uid(5) });
    expect(audited("post_approved")).toEqual([{ action: "post_approved", targetType: "post", targetId: POST }]);
  });

  it("removeContent hides the post with the reason capped, resolves reports and audits", async () => {
    expect(await removeContent({ targetType: "post", targetId: POST, reason: "x".repeat(900) })).toEqual({ ok: true });
    expect((rows("forum_posts")[0].flag_reason as string).length).toBe(500);
    expect(rows("forum_posts")[0].moderation_status).toBe("removed");
    expect(rows("forum_post_reports")[0].resolution).toBe("removed");
    expect(audited("post_removed")).toHaveLength(1);
  });

  it("a leader cannot remove an admin's post, and nothing is written", async () => {
    signOut();
    signIn({ id: uid(7), role: "leader" });
    seed("profiles", [{ id: OTHER, is_admin: true, is_owner: false, is_advocate_leader: false }]);
    expect(await removeContent({ targetType: "post", targetId: POST })).toEqual({ error: "That's for someone above you to decide." });
    expect(writes()).toEqual([]);
    expect(world.audits).toEqual([]);
  });

  it("bulk approve drops malformed ids and audits the counts", async () => {
    expect(await bulkApproveContent({ posts: [POST, "bad", "'; drop table--"], threads: [] })).toEqual({ ok: true, count: 1 });
    const update = wrote("forum_posts", "update")[0];
    expect(update.filters).toContainEqual(["in", "id", [POST]]);
    expect(audited("bulk_approve")[0].details).toEqual({ posts: 1, threads: 0 });
  });

  it("bulk remove caps at 200 ids per kind of posts", async () => {
    const many = Array.from({ length: 250 }, (_, i) => uid(1000 + i));
    seed("forum_posts", many.map((id) => ({ id, author_id: OTHER, moderation_status: "approved" })));
    const out = await bulkRemoveContent({ posts: many, reason: "spam wave" });
    expect(out).toEqual({ ok: true, count: 200 });
    expect(audited("bulk_remove")[0].details).toMatchObject({ posts: 200, reason: "spam wave" });
  });
});
