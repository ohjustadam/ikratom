/**
 * Direct messages: the server half of the end-to-end encrypted inbox.
 *
 * The server never sees plaintext, so what it must get right is who may start a
 * conversation, who may post into one, how fast, and that no call reveals a
 * member's real name or email. Pinned here:
 *   - a signed-out caller, a malformed target, a message to yourself, an empty
 *     or oversized ciphertext and a public key over 200 characters are refused
 *     before any write;
 *   - starting a conversation calls the per-user and per-network limiters, and
 *     reuses an existing 1:1 conversation instead of writing another;
 *   - sendMessage fails CLOSED: any error or non-true answer from the database
 *     rate limit blocks the send;
 *   - a policy refusal on send reads as "may have blocked you";
 *   - the "let them know" request is rate-limited and pushes only on "sent";
 *   - the member picker is username-only through a definer function.
 *
 * Harness: tests/helpers/write-path.ts. No network, no database.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { world, resetWorld, signIn, signOut, seed, rows, writes, wrote, inserted, rpcCalls, rateCallsFor, USER_ID } from "./helpers/write-path";

const push = vi.hoisted(() => ({ calls: [] as unknown[], fail: false }));
vi.mock("@/modules/notifications/push-fanout", () => ({
  fanoutPushNotifications: async (_sb: unknown, input: unknown) => {
    push.calls.push(input);
    if (push.fail) throw new Error("push down");
  },
}));

import {
  requestDmSetup, setPublicKey, searchUsers, createConversation, sendMessage,
  markConversationRead, getUnreadDmCount, getConversation,
} from "../src/modules/dm/actions";

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const OTHER = uid(2);
const CONV = uid(30);

beforeEach(() => {
  resetWorld();
  push.calls.length = 0;
  push.fail = false;
  signIn();
});

describe("requestDmSetup", () => {
  it("refuses a malformed target and a signed-out caller before asking the database", async () => {
    expect(await requestDmSetup("nope")).toEqual({ error: "We couldn't find that member." });
    expect(await requestDmSetup(undefined as never)).toEqual({ error: "We couldn't find that member." });
    signOut();
    expect(await requestDmSetup(OTHER)).toEqual({ error: "Sign in first." });
    expect(rpcCalls()).toEqual([]);
  });

  it("is limited to 10 an hour per member", async () => {
    world.rateAllow = false;
    expect(await requestDmSetup(OTHER)).toMatchObject({ error: expect.stringMatching(/lot of these/) });
    expect(rateCallsFor("dm:setup:user:")).toEqual([{ key: `dm:setup:user:${USER_ID}`, max: 10, windowSeconds: 3600 }]);
    expect(rpcCalls()).toEqual([]);
  });

  it("pushes only when the database says it sent one", async () => {
    world.db.rpcs.request_dm_setup = () => ({ data: "sent" });
    expect(await requestDmSetup(OTHER)).toEqual({ status: "sent" });
    expect(push.calls).toEqual([{ userIds: [OTHER], kinds: ["dm_request"], instant: true }]);
    expect(rpcCalls("request_dm_setup")[0].payload).toEqual({ p_target: OTHER });
    for (const [answer, out] of [["already", { status: "already" }], ["ready", { status: "ready" }]] as const) {
      push.calls.length = 0;
      world.db.rpcs.request_dm_setup = () => ({ data: answer });
      expect(await requestDmSetup(OTHER)).toEqual(out);
      expect(push.calls).toEqual([]);
    }
  });

  it("maps the database's own rate answer and an unknown answer to a refusal, with no push", async () => {
    world.db.rpcs.request_dm_setup = () => ({ data: "rate" });
    expect(await requestDmSetup(OTHER)).toMatchObject({ error: expect.stringMatching(/lot of these/) });
    world.db.rpcs.request_dm_setup = () => ({ data: "weird" });
    expect(await requestDmSetup(OTHER)).toEqual({ error: "We couldn't find that member." });
    world.db.rpcs.request_dm_setup = () => ({ error: { message: "boom" } });
    expect(await requestDmSetup(OTHER)).toEqual({ error: "Couldn't send that just now. Try again." });
    expect(push.calls).toEqual([]);
  });

  it("still reports 'sent' when the instant push fails", async () => {
    world.db.rpcs.request_dm_setup = () => ({ data: "sent" });
    push.fail = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await requestDmSetup(OTHER)).toEqual({ status: "sent" });
  });
});

describe("setPublicKey", () => {
  it("rejects an empty key or one over 200 characters, and a signed-out caller", async () => {
    expect(await setPublicKey("")).toEqual({ error: "Invalid public key." });
    expect(await setPublicKey("k".repeat(201))).toEqual({ error: "Invalid public key." });
    signOut();
    expect(await setPublicKey("q83vEQ3m7s0X1h2n4w8y9Zk5LpA6bCdEfGhIjKlMnOo=")).toEqual({ error: "Not signed in." });
    expect(writes()).toEqual([]);
  });

  it("refuses anything that is not base64, because other members encrypt to it", async () => {
    for (const bad of ["not base64!", "<script>", "a b", "abc", "q83vEQ3m7s0X1h2n4w8y9Zk5LpA6bCdEfGhIjKlMnOo==", "k".repeat(201)]) {
      expect(await setPublicKey(bad)).toEqual({ error: "Invalid public key." });
    }
    expect(await setPublicKey(undefined as unknown as string)).toEqual({ error: "Invalid public key." });
    expect(writes()).toEqual([]);
  });

  it("is limited to 20 changes an hour per member, before any write", async () => {
    world.rateAllow = (k) => !k.startsWith("dm:pubkey:user:");
    expect(await setPublicKey("q83vEQ3m7s0X1h2n4w8y9Zk5LpA6bCdEfGhIjKlMnOo=")).toMatchObject({ error: expect.stringMatching(/Too many key changes/) });
    expect(rateCallsFor("dm:pubkey:user:")[0]).toEqual({ key: `dm:pubkey:user:${USER_ID}`, max: 20, windowSeconds: 3600 });
    expect(writes()).toEqual([]);
  });

  it("saves the key on the caller's own profile only", async () => {
    const key = "q83vEQ3m7s0X1h2n4w8y9Zk5LpA6bCdEfGhIjKlMnOo=";
    expect(await setPublicKey(key)).toEqual({ ok: true });
    expect(rows("profiles")[0].public_key).toBe(key);
    expect(wrote("profiles", "update")[0].filters).toContainEqual(["eq", "id", USER_ID]);
  });
});

describe("searchUsers", () => {
  it("needs two characters and a signed-in caller, and never calls the database otherwise", async () => {
    expect(await searchUsers(" @a ")).toEqual([]);
    signOut();
    expect(await searchUsers("alice")).toEqual([]);
    expect(rpcCalls()).toEqual([]);
  });

  it("searches by lower-cased username through the definer function, not the profiles table", async () => {
    world.db.rpcs.search_users_by_username = () => ({ data: [{ id: OTHER, username: "alice", state: "OK", public_key: "k" }] });
    expect(await searchUsers("@Alice", 5)).toEqual([{ id: OTHER, username: "alice", state: "OK", public_key: "k" }]);
    expect(rpcCalls("search_users_by_username")[0].payload).toEqual({ p_q: "alice", p_limit: 5 });
    expect(world.db.calls.some((c) => c.table === "profiles")).toBe(false);
  });
});

describe("createConversation", () => {
  const input = () => ({ recipientUserId: OTHER, encryptedSessionKeys: { [USER_ID]: "k1", [OTHER]: "k2" }, sessionKeyNonces: { [USER_ID]: "n1", [OTHER]: "n2" } });

  it("is refused when signed out, and for a conversation with yourself", async () => {
    expect(await createConversation({ ...input(), recipientUserId: USER_ID })).toEqual({ error: "Can't message yourself." });
    signOut();
    expect(await createConversation(input())).toEqual({ error: "Not signed in." });
    expect(writes()).toEqual([]);
  });

  it("is limited per member (10/h) and per network (30/h)", async () => {
    world.rateAllow = (k) => !k.startsWith("dm:create:user:");
    expect(await createConversation(input())).toMatchObject({ error: expect.stringMatching(/started a lot/) });
    world.rateAllow = (k) => !k.startsWith("dm:create:ip:");
    expect(await createConversation(input())).toMatchObject({ error: expect.stringMatching(/Too many new conversations/) });
    expect(rateCallsFor("dm:create:user:")[0]).toEqual({ key: `dm:create:user:${USER_ID}`, max: 10, windowSeconds: 3600 });
    expect(rateCallsFor("dm:create:ip:")[0]).toEqual({ key: `dm:create:ip:${world.ip}`, max: 30, windowSeconds: 3600 });
    expect(writes()).toEqual([]);
  });

  it("reuses the 1:1 conversation that already exists", async () => {
    seed("dm_participants", [
      { conversation_id: CONV, user_id: USER_ID },
      { conversation_id: CONV, user_id: OTHER },
    ]);
    expect(await createConversation(input())).toEqual({ ok: true, conversationId: CONV, existing: true });
    expect(writes()).toEqual([]);
  });

  it("creates the conversation, then both participants with their key snapshots", async () => {
    seed("profiles", [{ id: OTHER, public_key: "pk-other" }]);
    world.db.tables.profiles[0].public_key = "pk-me";
    const out = await createConversation(input()) as { ok: boolean; conversationId: string; existing: boolean };
    expect(out).toMatchObject({ ok: true, existing: false });
    expect(inserted("dm_conversations")).toMatchObject({
      encrypted_session_keys: { [USER_ID]: "k1", [OTHER]: "k2" }, session_key_sender_id: USER_ID, created_by: USER_ID,
    });
    const parts = wrote("dm_participants", "insert")[0].payload as Record<string, unknown>[];
    expect(parts).toEqual([
      { conversation_id: out.conversationId, user_id: USER_ID, pubkey_at_join: "pk-me" },
      { conversation_id: out.conversationId, user_id: OTHER, pubkey_at_join: "pk-other" },
    ]);
  });

  it("removes the conversation again if its participants can't be written", async () => {
    world.db.failOn["dm_participants.insert"] = "nope";
    expect(await createConversation(input())).toEqual({ error: "nope" });
    expect(wrote("dm_conversations", "delete")).toHaveLength(1);
    expect(rows("dm_conversations")).toEqual([]);
  });
});

describe("sendMessage", () => {
  const msg = () => ({ conversationId: CONV, ciphertext: "c2lnbmVk", nonce: "bm9uY2U=" });

  it("refuses empty or oversized ciphertext and a signed-out caller before any write", async () => {
    expect(await sendMessage({ ...msg(), ciphertext: "" })).toEqual({ error: "Missing ciphertext." });
    expect(await sendMessage({ ...msg(), nonce: "" })).toEqual({ error: "Missing ciphertext." });
    expect(await sendMessage({ ...msg(), ciphertext: "x".repeat(100_001) })).toEqual({ error: "Message too long." });
    signOut();
    expect(await sendMessage(msg())).toEqual({ error: "Not signed in." });
    expect(writes()).toEqual([]);
  });

  it("fails closed: an error or any answer but true from the rate-limit function blocks the send", async () => {
    for (const answer of [{ data: false }, { data: null }, { data: "true" }, { data: true, error: { message: "boom" } }]) {
      world.db.rpcs.check_dm_rate_limit = () => answer;
      expect(await sendMessage(msg())).toEqual({ error: "You're sending too fast. Wait a minute and try again." });
    }
    expect(wrote("dm_messages")).toEqual([]);
  });

  it("writes the ciphertext as the caller and refreshes the thread", async () => {
    world.db.rpcs.check_dm_rate_limit = () => ({ data: true });
    expect(await sendMessage(msg())).toEqual({ ok: true });
    expect(rpcCalls("check_dm_rate_limit")[0].payload).toEqual({ p_user_id: USER_ID });
    expect(inserted("dm_messages")).toEqual(expect.objectContaining({ conversation_id: CONV, sender_id: USER_ID, ciphertext: "c2lnbmVk", nonce: "bm9uY2U=" }));
    expect(world.revalidated).toContain(`/messages/${CONV}`);
  });

  it("reads a policy refusal as 'may have blocked you', and passes other errors on", async () => {
    world.db.rpcs.check_dm_rate_limit = () => ({ data: true });
    world.db.failOn["dm_messages.insert"] = 'new row violates row-level security policy for table "dm_messages"';
    expect(await sendMessage(msg())).toMatchObject({ error: expect.stringMatching(/may have blocked you/) });
    world.db.failOn["dm_messages.insert"] = "disk full";
    expect(await sendMessage(msg())).toEqual({ error: "disk full" });
  });
});

describe("reads and read-state", () => {
  it("markConversationRead updates only the caller's own participant row", async () => {
    signOut();
    expect(await markConversationRead(CONV)).toEqual({ error: "Not signed in." });
    signIn();
    seed("dm_participants", [{ conversation_id: CONV, user_id: USER_ID, last_read_at: null }, { conversation_id: CONV, user_id: OTHER, last_read_at: null }]);
    expect(await markConversationRead(CONV)).toEqual({ ok: true });
    expect(rows("dm_participants").map((r) => !!r.last_read_at)).toEqual([true, false]);
  });

  it("getUnreadDmCount counts other people's newer messages across conversations", async () => {
    signOut();
    expect(await getUnreadDmCount()).toBe(0);
    signIn();
    seed("dm_participants", [{ conversation_id: CONV, user_id: USER_ID, last_read_at: "2026-12-01T00:00:00.000Z" }]);
    seed("dm_messages", [
      { conversation_id: CONV, sender_id: OTHER, created_at: "2026-12-02T00:00:00.000Z" },
      { conversation_id: CONV, sender_id: OTHER, created_at: "2026-11-30T00:00:00.000Z" },
      { conversation_id: CONV, sender_id: USER_ID, created_at: "2026-12-03T00:00:00.000Z" },
    ]);
    expect(await getUnreadDmCount()).toBe(1);
  });

  it("getConversation is null when signed out or the conversation isn't visible", async () => {
    signOut();
    expect(await getConversation(CONV)).toBeNull();
    signIn();
    expect(await getConversation(CONV)).toBeNull();
  });
});
