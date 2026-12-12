/**
 * Gaps the write-path tests found (2026-12-11), each pinned by the case that
 * failed before the fix:
 *
 *   - releaseHeldMessage: a double submit posted the held lounge message twice
 *     (it checked "pending" but flipped the status only after posting);
 *   - clearOldLoungeMessages: NaN or negative hours skipped the age cutoff and
 *     deleted the WHOLE room;
 *   - muteUserFromChat: the moderator's reason went into the database and the
 *     audit log with no length cap;
 *   - toggleReaction: a user-driven write with no rate limit and no id check;
 *   - acknowledgeLeaderRules: any signed-in member could write unlimited
 *     admin_audit_log rows through it (it audits, and had no role check);
 *   - submitResearchPaper: the duplicate check put the URL into a PostgREST
 *     `or` filter unquoted, so a URL containing a comma matched nothing (or
 *     the wrong row) and the paper was inserted twice.
 *
 * Harness: tests/helpers/write-path.ts. No network, no database.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { world, resetWorld, signIn, seed, rows, writes, wrote, audited, rateCallsFor, form, USER_ID } from "./helpers/write-path";

vi.mock("@/lib/url-safety", () => ({ safeFetch: async () => ({ ok: false, error: "blocked" }) }));
vi.mock("@/lib/research-enrich-ai", () => ({ enrichAbstractFromUrl: async () => ({ ok: false }) }));

import { releaseHeldMessage, clearOldLoungeMessages, muteUserFromChat } from "../src/modules/admin/lounge-actions";
import { toggleReaction } from "../src/modules/forum/actions";
import { acknowledgeLeaderRules } from "../src/modules/admin/user-actions";
import { submitResearchPaper } from "../src/modules/research/submit-actions";

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

beforeEach(() => resetWorld());

describe("releaseHeldMessage posts a held message once", () => {
  it("two submits at the same moment post one message", async () => {
    signIn({ id: uid(1), role: "admin", mfa: "verified" });
    seed("chat_moderation_queue", [{ id: uid(40), user_id: uid(2), room: "lounge", body: "held", status: "pending" }]);
    await Promise.all([releaseHeldMessage(form({ id: uid(40) })), releaseHeldMessage(form({ id: uid(40) }))]);
    expect(wrote("chat_messages", "insert")).toHaveLength(1);
    expect(audited("mod.chat_release")).toHaveLength(1);
  });

  it("puts the message back in the queue if posting it failed", async () => {
    signIn({ id: uid(1), role: "admin", mfa: "verified" });
    seed("chat_moderation_queue", [{ id: uid(40), user_id: uid(2), room: "lounge", body: "held", status: "pending" }]);
    world.db.failOn["chat_messages.insert"] = "boom";
    vi.spyOn(console, "error").mockImplementation(() => {});
    await releaseHeldMessage(form({ id: uid(40) }));
    expect(rows("chat_moderation_queue")[0]).toMatchObject({ status: "pending", reviewed_by: null });
    expect(world.audits).toEqual([]);
  });
});

describe("clearOldLoungeMessages never deletes the whole room by accident", () => {
  beforeEach(() => {
    signIn({ id: uid(1), role: "admin", mfa: "verified" });
    seed("chat_messages", [{ id: "a", room: "lounge", created_at: new Date().toISOString() }]);
  });

  it.each([NaN, -5, Infinity, "24" as unknown as number])("refuses hours = %s and deletes nothing", async (bad) => {
    expect(await clearOldLoungeMessages(bad)).toEqual({ error: "Hours must be 0 or more." });
    expect(wrote("chat_messages")).toEqual([]);
    expect(rows("chat_messages")).toHaveLength(1);
    expect(world.audits).toEqual([]);
  });
});

describe("muteUserFromChat caps the reason", () => {
  it("at 500 characters in both the history row and the audit log", async () => {
    signIn({ id: uid(1), role: "admin", mfa: "verified" });
    await muteUserFromChat({ userId: uid(2), hours: 1, reason: "r".repeat(2000) });
    expect((wrote("chat_mute_history", "insert")[0].payload as { reason: string }).reason).toHaveLength(500);
    expect((audited("mod.chat_mute")[0].details as { reason: string }).reason).toHaveLength(500);
  });
});

describe("toggleReaction", () => {
  it("is rate-limited per member", async () => {
    signIn({ id: USER_ID });
    world.rateAllow = false;
    expect(await toggleReaction({ targetType: "post", targetId: uid(20), reaction: "upvote" })).toMatchObject({ error: expect.stringMatching(/slow down|too many/i) });
    expect(rateCallsFor("forum:react:user:")).toEqual([{ key: `forum:react:user:${USER_ID}`, max: 200, windowSeconds: 3600 }]);
    expect(writes()).toEqual([]);
  });

  it("refuses an id that is not a uuid before writing", async () => {
    signIn({ id: USER_ID });
    expect(await toggleReaction({ targetType: "post", targetId: "1; drop table", reaction: "upvote" })).toEqual({ error: "Invalid target." });
    expect(writes()).toEqual([]);
  });
});

describe("acknowledgeLeaderRules is for leaders", () => {
  it("a plain member writes nothing, and nothing is audited", async () => {
    signIn({ id: uid(5), role: "member" });
    expect(await acknowledgeLeaderRules()).toEqual({ error: "Leader role required." });
    expect(writes()).toEqual([]);
    expect(world.audits).toEqual([]);
  });

  it("a leader acknowledges once; repeats don't add audit rows", async () => {
    signIn({ id: uid(6), role: "leader" });
    expect(await acknowledgeLeaderRules()).toEqual({ ok: true });
    expect(await acknowledgeLeaderRules()).toEqual({ ok: true });
    expect(audited("leader_rules_acknowledged")).toHaveLength(1);
  });
});

describe("submitResearchPaper's duplicate check", () => {
  it("quotes the URL inside the filter, so commas and quotes in it can't change the query", async () => {
    signIn({ id: uid(7), role: "leader" });
    await submitResearchPaper('https://journal.example.org/a,b?x="1"');
    const lookup = world.db.calls.find((c) => c.table === "research_papers" && c.op === "select")!;
    const or = lookup.filters.find((f) => f[0] === "or")![1] as string;
    expect(or).toBe('full_text_url.eq."https://journal.example.org/a,b?x=\\"1\\"",pdf_url.eq."https://journal.example.org/a,b?x=\\"1\\""');
  });
});
