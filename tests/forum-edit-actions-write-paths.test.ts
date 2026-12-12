/**
 * Editing and deleting forum content (migration 0317 left the service role as
 * the only writer, so every path runs through these actions).
 *
 * Pinned: who may change what, and that the old words are kept.
 *   - signed-out, locked-account, bad-id, empty and over-limit callers are
 *     refused before anything is written;
 *   - a member edits and deletes only their own; a locked thread stops a
 *     member's edit; a leader cannot rewrite someone else's words (only an
 *     admin or the owner can), and an admin needs 2FA to do it;
 *   - every change first writes the previous words to forum_edits;
 *   - a moderator's edit of someone else's words is audited; an author's own
 *     edit is screened (sales pitch refused, links held for review);
 *   - deleting your own thread keeps it when others replied (your name goes),
 *     and removes it when nobody did;
 *   - lock / pin is moderators-only, behind 2FA, audited.
 *
 * Harness: tests/helpers/write-path.ts. No network, no database.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { world, resetWorld, signIn, signOut, seed, rows, writes, wrote, rateCallsFor, audited, USER_ID } from "./helpers/write-path";
import {
  editForumPost, editForumThread, deleteForumPost, deleteForumThread, setThreadFlags,
} from "../src/modules/forum/edit-actions";

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const THREAD = uid(10);
const POST = uid(20);
const OTHER = uid(2);

function seedThread(extra: Record<string, unknown> = {}) {
  seed("forum_threads", [{ id: THREAD, state: "OK", author_id: USER_ID, title: "Original title", body: "Original body", moderation_status: "approved", locked: false, system_generated: false, ...extra }]);
}
function seedPost(extra: Record<string, unknown> = {}) {
  seed("forum_posts", [{ id: POST, thread_id: THREAD, author_id: USER_ID, body: "Original reply", moderation_status: "approved", deleted_at: null, ...extra }]);
}

beforeEach(() => {
  resetWorld();
  signIn({ profile: { forum_post_count: 5 } });
  seedThread();
  seedPost();
});

describe("refused before any write", () => {
  const calls: [string, () => Promise<unknown>][] = [
    ["editForumPost", () => editForumPost({ postId: POST, body: "new words" })],
    ["editForumThread", () => editForumThread({ threadId: THREAD, title: "New title here", body: "new" })],
    ["deleteForumPost", () => deleteForumPost({ postId: POST })],
    ["deleteForumThread", () => deleteForumThread({ threadId: THREAD })],
  ];

  it.each(calls)("%s refuses a signed-out caller", async (_n, run) => {
    signOut();
    expect(await run()).toEqual({ error: "Sign in first." });
    expect(writes()).toEqual([]);
  });

  it.each(calls)("%s refuses a locked account", async (_n, run) => {
    world.db.tables.profiles[0].account_locked_at = "2026-12-01T00:00:00.000Z";
    expect(await run()).toEqual({ error: "This account is locked." });
    expect(writes()).toEqual([]);
  });

  it.each(calls)("%s refuses a caller over 30 changes an hour", async (_n, run) => {
    world.rateAllow = false;
    expect(await run()).toMatchObject({ error: expect.stringMatching(/Try again in an hour/) });
    expect(rateCallsFor("forum:edit:user:")).toEqual([{ key: `forum:edit:user:${USER_ID}`, max: 30, windowSeconds: 3600 }]);
    expect(writes()).toEqual([]);
  });

  it("rejects malformed ids and empty or too-short text", async () => {
    expect(await editForumPost({ postId: "bad", body: "x" })).toEqual({ error: "That post can't be edited." });
    expect(await editForumPost({ postId: POST, body: "   " })).toEqual({ error: "A post can't be empty." });
    expect(await editForumThread({ threadId: "bad", title: "Long enough", body: "" })).toEqual({ error: "That thread can't be edited." });
    expect(await editForumThread({ threadId: THREAD, title: "abc", body: "" })).toEqual({ error: "Title must be at least 4 characters." });
    expect(await deleteForumPost({ postId: "bad" })).toEqual({ error: "That post can't be deleted." });
    expect(await deleteForumThread({ threadId: "bad" })).toEqual({ error: "That thread can't be deleted." });
    expect(writes()).toEqual([]);
  });

  it("reports a post or thread that is already gone", async () => {
    world.db.tables.forum_posts[0].deleted_at = "2026-12-01T00:00:00.000Z";
    expect(await editForumPost({ postId: POST, body: "new words" })).toEqual({ error: "That post is gone." });
    expect(await deleteForumPost({ postId: POST })).toEqual({ error: "That post is already gone." });
    expect(await editForumThread({ threadId: uid(99), title: "Long enough", body: "" })).toEqual({ error: "That thread is gone." });
    expect(await deleteForumThread({ threadId: uid(99) })).toEqual({ error: "That thread is already gone." });
    expect(writes()).toEqual([]);
  });
});

describe("editForumPost", () => {
  it("saves an author's edit after writing the old words to forum_edits", async () => {
    expect(await editForumPost({ postId: POST, body: "  A better reply  " })).toEqual({ ok: true, moderationStatus: "approved" });
    const log = wrote("forum_edits", "insert")[0];
    expect(log.payload).toMatchObject({ target_type: "post", target_id: POST, thread_id: THREAD, editor_id: USER_ID, editor_role: "author", previous_body: "Original reply" });
    expect(log.seq).toBeLessThan(wrote("forum_posts", "update")[0].seq);
    expect(rows("forum_posts")[0]).toMatchObject({ body: "A better reply", moderation_status: "approved" });
    expect(rows("forum_posts")[0].edited_at).toBeTruthy();
    expect(world.audits).toEqual([]);
    expect(world.revalidated).toContain(`/forum/OK/${THREAD}`);
  });

  it("caps the new text at 20,000 characters", async () => {
    await editForumPost({ postId: POST, body: "R".repeat(25_000) });
    expect((rows("forum_posts")[0].body as string).length).toBe(20_000);
  });

  it("changes nothing when the words are the same", async () => {
    expect(await editForumPost({ postId: POST, body: "Original reply" })).toEqual({ ok: true });
    expect(writes()).toEqual([]);
  });

  it("refuses a sales pitch, and holds an edit that adds a link for review", async () => {
    expect(await editForumPost({ postId: POST, body: "use my code SAVE" })).toMatchObject({ error: expect.stringMatching(/not selling/) });
    expect(writes()).toEqual([]);
    const out = await editForumPost({ postId: POST, body: "see http://spam.example/x" });
    expect(out).toEqual({ ok: true, moderationStatus: "auto_flagged" });
    expect(rows("forum_posts")[0]).toMatchObject({ moderation_status: "auto_flagged" });
  });

  it("will not let a member edit someone else's post, or their own in a locked thread", async () => {
    world.db.tables.forum_posts[0].author_id = OTHER;
    expect(await editForumPost({ postId: POST, body: "new words" })).toEqual({ error: "You can't edit this post." });
    world.db.tables.forum_posts[0].author_id = USER_ID;
    world.db.tables.forum_threads[0].locked = true;
    expect(await editForumPost({ postId: POST, body: "new words" })).toEqual({ error: "You can't edit this post." });
    expect(writes()).toEqual([]);
  });

  it("will not let a leader rewrite a member's words (only admins and the owner can)", async () => {
    signOut(); resetWorld();
    signIn({ id: uid(7), role: "leader" });
    seedThread({ author_id: OTHER }); seedPost({ author_id: OTHER });
    expect(await editForumPost({ postId: POST, body: "new words" })).toEqual({ error: "You can't edit this post." });
    expect(writes()).toEqual([]);
  });

  describe("an admin editing a member's words", () => {
    beforeEach(() => {
      signOut(); resetWorld();
      seedThread({ author_id: OTHER }); seedPost({ author_id: OTHER });
    });

    it("needs 2FA, and writes nothing without it", async () => {
      signIn({ id: uid(5), role: "admin", mfa: "none" });
      expect(await editForumPost({ postId: POST, body: "new words" })).toMatchObject({ error: expect.stringMatching(/Two-factor authentication is required/) });
      expect(writes()).toEqual([]);
    });

    it("is labelled a moderator edit, logs the old words and is audited", async () => {
      signIn({ id: uid(5), role: "admin", mfa: "verified" });
      expect(await editForumPost({ postId: POST, body: "new words" })).toEqual({ ok: true, moderationStatus: "approved" });
      expect(wrote("forum_edits", "insert")[0].payload).toMatchObject({ editor_role: "moderator", previous_body: "Original reply" });
      expect(rows("forum_posts")[0]).toMatchObject({ body: "new words", edited_by_moderator: true });
      expect(audited("post_edited")).toEqual([{ action: "post_edited", targetType: "post", targetId: POST, details: { author_id: OTHER } }]);
    });
  });

  it("does not touch the post if the edit log can't be written", async () => {
    world.db.failOn["forum_edits.insert"] = "boom";
    expect(await editForumPost({ postId: POST, body: "new words" })).toEqual({ error: "Could not save that edit." });
    expect(wrote("forum_posts")).toEqual([]);
  });
});

describe("editForumThread", () => {
  it("saves the author's edit, logging the old title and body first", async () => {
    expect(await editForumThread({ threadId: THREAD, title: "A clearer title", body: "A clearer body" })).toEqual({ ok: true, moderationStatus: "approved" });
    expect(wrote("forum_edits", "insert")[0].payload).toMatchObject({ target_type: "thread", previous_title: "Original title", previous_body: "Original body", editor_role: "author" });
    expect(rows("forum_threads")[0]).toMatchObject({ title: "A clearer title", body: "A clearer body" });
  });

  it("changes nothing when title and body are unchanged", async () => {
    expect(await editForumThread({ threadId: THREAD, title: "Original title", body: "Original body" })).toEqual({ ok: true });
    expect(writes()).toEqual([]);
  });

  it("refuses a sales pitch in the title or body, and someone else's thread", async () => {
    expect(await editForumThread({ threadId: THREAD, title: "Original title", body: "DM me for prices" })).toMatchObject({ error: expect.stringMatching(/not selling/) });
    world.db.tables.forum_threads[0].author_id = OTHER;
    expect(await editForumThread({ threadId: THREAD, title: "A clearer title", body: "x" })).toEqual({ error: "You can't edit this thread." });
    expect(writes()).toEqual([]);
  });

  it("audits an admin's edit of a member's thread and requires 2FA first", async () => {
    signOut(); resetWorld();
    seedThread({ author_id: OTHER });
    signIn({ id: uid(5), role: "admin", mfa: "none" });
    expect(await editForumThread({ threadId: THREAD, title: "A clearer title", body: "x" })).toMatchObject({ error: expect.stringMatching(/Two-factor/) });
    expect(writes()).toEqual([]);
    signOut();
    signIn({ id: uid(6), role: "admin", mfa: "verified" });
    expect(await editForumThread({ threadId: THREAD, title: "A clearer title", body: "x" })).toMatchObject({ ok: true });
    expect(audited("thread_edited")).toHaveLength(1);
    expect(rows("forum_threads")[0].edited_by_moderator).toBe(true);
  });
});

describe("deleteForumPost", () => {
  it("deletes the author's own reply, keeping the old text and resolving its reports", async () => {
    seed("forum_post_reports", [{ post_id: POST, reporter_id: OTHER, resolved_at: null }]);
    expect(await deleteForumPost({ postId: POST })).toEqual({ ok: true });
    expect(wrote("forum_edits", "insert")[0].payload).toMatchObject({ action: "delete", previous_body: "Original reply", editor_role: "author" });
    expect(rows("forum_posts")[0].deleted_at).toBeTruthy();
    expect(rows("forum_post_reports")[0]).toMatchObject({ resolution: "author_deleted" });
  });

  it("will not delete someone else's reply, or one a moderator already removed", async () => {
    world.db.tables.forum_posts[0].author_id = OTHER;
    expect(await deleteForumPost({ postId: POST })).toEqual({ error: "You can't delete this post." });
    world.db.tables.forum_posts[0].author_id = USER_ID;
    world.db.tables.forum_posts[0].moderation_status = "removed";
    expect(await deleteForumPost({ postId: POST })).toEqual({ error: "You can't delete this post." });
    expect(writes()).toEqual([]);
  });
});

describe("deleteForumThread", () => {
  it("removes a thread nobody replied to", async () => {
    expect(await deleteForumThread({ threadId: THREAD })).toEqual({ ok: true });
    expect(rows("forum_threads")[0]).toMatchObject({ moderation_status: "removed", flag_reason: "Deleted by the author" });
    expect(wrote("forum_edits", "insert")[0].payload).toMatchObject({ action: "delete", previous_title: "Original title" });
  });

  it("keeps a thread other people replied to, with the author's name taken off", async () => {
    seed("forum_posts", [{ id: uid(21), thread_id: THREAD, author_id: OTHER, deleted_at: null, moderation_status: "approved" }]);
    expect(await deleteForumThread({ threadId: THREAD })).toEqual({ ok: true });
    expect(rows("forum_threads")[0]).toMatchObject({ body: "[Deleted by the author]", author_id: null });
    expect(rows("forum_threads")[0].moderation_status).toBe("approved");
  });

  it("will not delete someone else's thread", async () => {
    world.db.tables.forum_threads[0].author_id = OTHER;
    expect(await deleteForumThread({ threadId: THREAD })).toEqual({ error: "You can't delete this thread." });
    expect(writes()).toEqual([]);
  });
});

describe("setThreadFlags", () => {
  it("refuses signed-out callers, members, and admins without 2FA", async () => {
    signOut();
    expect(await setThreadFlags({ threadId: THREAD, locked: true })).toEqual({ error: "Moderators only." });
    signIn({ id: uid(77) });
    expect(await setThreadFlags({ threadId: THREAD, locked: true })).toEqual({ error: "Moderators only." });
    signIn({ id: uid(78), role: "admin", mfa: "none" });
    expect(await setThreadFlags({ threadId: THREAD, locked: true })).toMatchObject({ error: expect.stringMatching(/Two-factor/) });
    expect(writes()).toEqual([]);
    expect(world.audits).toEqual([]);
  });

  it("rejects a bad id, and does nothing when no flag is given", async () => {
    signIn({ id: uid(5), role: "admin" });
    expect(await setThreadFlags({ threadId: "bad", locked: true })).toEqual({ error: "That thread can't be changed." });
    expect(await setThreadFlags({ threadId: THREAD })).toEqual({ ok: true });
    expect(writes()).toEqual([]);
  });

  it("locks and unpins, writing only the flags given, and audits each", async () => {
    signIn({ id: uid(5), role: "admin" });
    expect(await setThreadFlags({ threadId: THREAD, locked: true })).toEqual({ ok: true });
    expect(rows("forum_threads")[0].locked).toBe(true);
    expect(wrote("forum_threads", "update")[0].payload).toEqual({ locked: true });
    expect(await setThreadFlags({ threadId: THREAD, pinned: false })).toEqual({ ok: true });
    expect(audited("thread_locked")).toHaveLength(1);
    expect(audited("thread_unpinned")).toHaveLength(1);
  });

  it("reports a thread that does not exist without auditing", async () => {
    signIn({ id: uid(5), role: "admin" });
    expect(await setThreadFlags({ threadId: uid(99), locked: true })).toEqual({ error: "Could not change that thread." });
    expect(world.audits).toEqual([]);
  });
});
