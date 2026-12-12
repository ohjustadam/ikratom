/**
 * Lounge moderation (admin): bulk delete, mute / unmute, clear the room,
 * clear a member's mute history, and the hold queue (release / dismiss).
 *
 * Pinned: every mutation is behind `moderate_lounge` and 2FA, validates its
 * ids, writes the expected rows and calls recordAdminAction; reads return
 * @handles only, never a real name.
 *
 * Harness: tests/helpers/write-path.ts. No network, no database.
 */
import { describe, it, expect, beforeEach } from "vitest";
import {
  world, resetWorld, signIn, signOut, seed, rows, writes, wrote, audited, redirectedTo, form, USER_ID,
} from "./helpers/write-path";
import {
  listRecentChatMessages, bulkDeleteChatMessages, muteUserFromChat, unmuteUserFromChat, clearOldLoungeMessages,
  listMutedChatUsers, listBanReviewQueue, clearMuteHistory, listHeldChatMessages, releaseHeldMessage, dismissHeldMessage,
} from "../src/modules/admin/lounge-actions";

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ADMIN = uid(1);
const MEMBER = uid(2);
const HELD = uid(40);

beforeEach(() => {
  resetWorld();
  signIn({ id: ADMIN, role: "admin", mfa: "verified" });
  seed("profiles", [{ id: MEMBER, username: "pat", full_name: "Pat Realname", chat_muted_until: null }]);
});

const mutations: [string, () => Promise<unknown>][] = [
  ["bulkDeleteChatMessages", () => bulkDeleteChatMessages([uid(9)])],
  ["muteUserFromChat", () => muteUserFromChat({ userId: MEMBER, hours: 1 })],
  ["unmuteUserFromChat", () => unmuteUserFromChat(MEMBER)],
  ["clearOldLoungeMessages", () => clearOldLoungeMessages(24)],
  ["clearMuteHistory", () => clearMuteHistory(MEMBER)],
];

describe("refused before any write", () => {
  it.each(mutations)("%s refuses signed-out, plain-member and no-2FA callers", async (_n, run) => {
    signOut();
    expect(await run()).toEqual({ error: "Admins only." });
    signIn({ id: uid(50), role: "member" });
    expect(await run()).toEqual({ error: "Admins only." });
    signOut();
    signIn({ id: uid(51), role: "admin", mfa: "none" });
    expect(await run()).toMatchObject({ error: expect.stringMatching(/Two-factor authentication is required/) });
    signOut();
    signIn({ id: uid(52), role: "admin", mfa: "enrolled" });
    expect(await run()).toMatchObject({ error: expect.stringMatching(/^Two-factor verification required/) });
    expect(writes()).toEqual([]);
    expect(world.audits).toEqual([]);
  });

  it("the read actions refuse non-admins and return nothing", async () => {
    signOut();
    signIn({ id: uid(50), role: "member" });
    for (const out of [await listRecentChatMessages(), await listMutedChatUsers(), await listBanReviewQueue(), await listHeldChatMessages()]) {
      expect(out).toEqual({ error: "Admins only." });
    }
    expect(world.db.calls).toEqual(expect.not.arrayContaining([expect.objectContaining({ table: "chat_messages" })]));
  });

  it("the hold-queue form actions do nothing for a non-admin", async () => {
    seed("chat_moderation_queue", [{ id: HELD, user_id: MEMBER, room: "lounge", body: "hi", status: "pending" }]);
    signOut();
    signIn({ id: uid(50), role: "member" });
    await releaseHeldMessage(form({ id: HELD }));
    await dismissHeldMessage(form({ id: HELD }));
    expect(writes()).toEqual([]);
  });

  it("the hold-queue form actions send an admin without 2FA to the right page, writing nothing", async () => {
    signOut();
    signIn({ id: uid(51), role: "admin", mfa: "none" });
    expect(await redirectedTo(() => releaseHeldMessage(form({ id: HELD })))).toBe("/account/security");
    signOut();
    signIn({ id: uid(52), role: "admin", mfa: "enrolled" });
    expect(await redirectedTo(() => dismissHeldMessage(form({ id: HELD })))).toBe("/login/mfa?redirect=/admin/lounge");
    expect(writes()).toEqual([]);
  });
});

describe("bulkDeleteChatMessages", () => {
  it("rejects an empty selection, more than 200, and any id that is not a uuid", async () => {
    expect(await bulkDeleteChatMessages([])).toEqual({ error: "Nothing selected." });
    expect(await bulkDeleteChatMessages(Array.from({ length: 201 }, (_, i) => uid(1000 + i)))).toEqual({ error: "Bulk delete capped at 200 per call." });
    expect(await bulkDeleteChatMessages([uid(9), "1 or 1=1"])).toEqual({ error: "Invalid id in selection." });
    expect(writes()).toEqual([]);
  });

  it("deletes exactly the ids given and audits the count", async () => {
    seed("chat_messages", [{ id: uid(9), room: "lounge" }, { id: uid(10), room: "lounge" }]);
    expect(await bulkDeleteChatMessages([uid(9)])).toEqual({ ok: true, deleted: 1 });
    expect(rows("chat_messages").map((r) => r.id)).toEqual([uid(10)]);
    expect(audited("mod.chat_bulk_delete")).toEqual([{ action: "mod.chat_bulk_delete", details: { count: 1 } }]);
  });
});

describe("muteUserFromChat", () => {
  it("rejects a bad user id and hours out of range", async () => {
    expect(await muteUserFromChat({ userId: "x", hours: 1 })).toEqual({ error: "Invalid user id." });
    for (const hours of [-1, NaN, 24 * 365 * 5 + 1]) {
      expect(await muteUserFromChat({ userId: MEMBER, hours })).toMatchObject({ error: expect.stringMatching(/Hours must be between/) });
    }
    expect(writes()).toEqual([]);
  });

  it("mutes for N hours: sets the mute, records history under the moderator, audits", async () => {
    const out = await muteUserFromChat({ userId: MEMBER, hours: 2, reason: "spam" }) as { ok: true; until: string };
    expect(Date.parse(out.until) - Date.now()).toBeGreaterThan(2 * 3600_000 - 5000);
    expect(rows("profiles").find((p) => p.id === MEMBER)!.chat_muted_until).toBe(out.until);
    expect(wrote("chat_mute_history", "insert")[0].payload).toEqual({ user_id: MEMBER, muted_by: ADMIN, duration_hours: 2, reason: "spam" });
    expect(wrote("profiles", "update")[0].actor).toBe("service");
    expect(audited("mod.chat_mute")[0]).toMatchObject({ targetType: "user", targetId: MEMBER });
  });

  it("'forever' is five years", async () => {
    const out = await muteUserFromChat({ userId: MEMBER, hours: "forever" }) as { until: string };
    expect(Date.parse(out.until) - Date.now()).toBeGreaterThan(4.9 * 365 * 86400_000);
    expect(wrote("chat_mute_history", "insert")[0].payload).toMatchObject({ duration_hours: 24 * 365 * 5 });
  });

  it("unmuting clears the mute, adds no history row, and audits as an unmute", async () => {
    expect(await unmuteUserFromChat(MEMBER)).toEqual({ ok: true, until: null });
    expect(rows("profiles").find((p) => p.id === MEMBER)!.chat_muted_until).toBeNull();
    expect(wrote("chat_mute_history")).toEqual([]);
    expect(audited("mod.chat_unmute")).toHaveLength(1);
  });

  it("reports a database error with no history row or audit", async () => {
    world.db.failOn["profiles.update"] = "boom";
    expect(await muteUserFromChat({ userId: MEMBER, hours: 1 })).toEqual({ error: "boom" });
    expect(wrote("chat_mute_history")).toEqual([]);
    expect(world.audits).toEqual([]);
  });
});

describe("clearOldLoungeMessages and clearMuteHistory", () => {
  it("clears only messages older than the cutoff in the named room, and audits how many", async () => {
    const old = new Date(Date.now() - 48 * 3600_000).toISOString();
    seed("chat_messages", [
      { id: "a", room: "lounge", created_at: old },
      { id: "b", room: "lounge", created_at: new Date().toISOString() },
      { id: "c", room: "other", created_at: old },
    ]);
    expect(await clearOldLoungeMessages(24)).toEqual({ ok: true, deleted: 1 });
    expect(rows("chat_messages").map((r) => r.id).sort()).toEqual(["b", "c"]);
    expect(audited("mod.chat_clear")[0].details).toEqual({ hoursOld: 24, room: "lounge", deleted: 1 });
  });

  it("0 hours clears the whole room", async () => {
    seed("chat_messages", [{ id: "a", room: "lounge", created_at: new Date().toISOString() }]);
    expect(await clearOldLoungeMessages(0)).toEqual({ ok: true, deleted: 1 });
  });

  it("clearMuteHistory validates the id, then deletes that member's rows only", async () => {
    expect(await clearMuteHistory("nope")).toEqual({ error: "Invalid user id." });
    seed("chat_mute_history", [{ user_id: MEMBER }, { user_id: uid(3) }]);
    expect(await clearMuteHistory(MEMBER)).toEqual({ ok: true });
    expect(rows("chat_mute_history")).toEqual([{ user_id: uid(3) }]);
    expect(audited("mod.chat_history_clear")[0]).toMatchObject({ targetId: MEMBER });
  });
});

describe("reads show @handles, never real names", () => {
  it("listRecentChatMessages", async () => {
    seed("chat_messages", [{ id: uid(9), user_id: MEMBER, room: "lounge", body: "hello", created_at: new Date().toISOString() }]);
    const out = await listRecentChatMessages() as { rows: { author_name: string | null }[] };
    expect(out.rows[0].author_name).toBe("@pat");
    expect(JSON.stringify(out)).not.toContain("Realname");
  });

  it("listMutedChatUsers and listBanReviewQueue", async () => {
    seed("chat_muted_users", [{ id: MEMBER, chat_muted_until: "2027-01-01T00:00:00.000Z" }]);
    world.db.rpcs.chat_ban_review_queue = () => ({ data: [{ user_id: MEMBER, mute_count: 3, total_capped_hours: 80, current_mute_until: null, full_name: "Pat Realname" }] });
    const muted = await listMutedChatUsers();
    const queue = await listBanReviewQueue();
    expect(JSON.stringify(muted)).toContain("@pat");
    expect(JSON.stringify(queue)).toContain("@pat");
    expect(JSON.stringify([muted, queue])).not.toContain("Realname");
  });
});

describe("the hold queue", () => {
  beforeEach(() => seed("chat_moderation_queue", [{ id: HELD, user_id: MEMBER, room: "lounge", body: "held words", status: "pending" }]));

  it("release posts the message as its original author, marks it released and audits", async () => {
    await releaseHeldMessage(form({ id: HELD }));
    expect(wrote("chat_messages", "insert")[0].payload).toEqual({ user_id: MEMBER, room: "lounge", body: "held words" });
    expect(rows("chat_moderation_queue")[0]).toMatchObject({ status: "released", reviewed_by: ADMIN });
    expect(audited("mod.chat_release")).toEqual([{ action: "mod.chat_release", details: { held_id: HELD } }]);
  });

  it("release ignores a malformed id, an unknown id and an item that is no longer pending", async () => {
    await releaseHeldMessage(form({ id: "nope" }));
    await releaseHeldMessage(form({ id: uid(99) }));
    world.db.tables.chat_moderation_queue[0].status = "dismissed";
    await releaseHeldMessage(form({ id: HELD }));
    expect(writes()).toEqual([]);
  });

  it("release does not mark the item released when the post failed", async () => {
    world.db.failOn["chat_messages.insert"] = "boom";
    await releaseHeldMessage(form({ id: HELD }));
    expect(rows("chat_moderation_queue")[0].status).toBe("pending");
    expect(world.audits).toEqual([]);
  });

  it("dismiss marks it dismissed (only while pending), posts nothing and audits", async () => {
    await dismissHeldMessage(form({ id: HELD }));
    expect(rows("chat_moderation_queue")[0]).toMatchObject({ status: "dismissed", reviewed_by: ADMIN });
    expect(wrote("chat_messages")).toEqual([]);
    expect(wrote("chat_moderation_queue", "update")[0].filters).toContainEqual(["eq", "status", "pending"]);
    expect(audited("mod.chat_dismiss")).toHaveLength(1);
  });

  it("the held list names authors by @handle", async () => {
    const out = await listHeldChatMessages() as { rows: { username: string | null }[] };
    expect(out.rows[0].username).toBe("pat");
    expect(USER_ID).toBeTruthy();
  });
});
