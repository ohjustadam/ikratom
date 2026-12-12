/**
 * The admin user-management actions: role changes, password reset, magic
 * link, temp password and account lock.
 *
 * These are the highest-privilege writes in the app (a role change mints an
 * admin; a temp password is the one real takeover path; a lock bans a login),
 * so what is pinned is the gate and the trail:
 *   - signed-out, wrong-role and no-2FA callers are refused before ANY
 *     database write or auth-admin call (tests/admin-privilege-gates.test.ts
 *     checks the same gates in the source text; this runs them);
 *   - the owner-reserved ones (roles, temp password, lock) refuse an admin;
 *   - every mutation calls recordAdminAction with the action name, and the
 *     audit details never carry a password or an unredacted email;
 *   - the per-admin rate limits are called under their documented keys;
 *   - a temp password that cannot be flagged "must change" is rolled back.
 *
 * The mail provider is stubbed: no email can leave from this file.
 * Harness: tests/helpers/write-path.ts. No network, no database.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  world, resetWorld, signIn, signOut, seed, rows, writes, wrote, rateCallsFor, audited, authCalls, USER_ID,
} from "./helpers/write-path";

const trust = vi.hoisted(() => ({ result: { ok: true } as { ok: boolean; items?: unknown[] } }));
vi.mock("@/modules/auth/trust-tier", () => ({ verifyUserForPromotion: async () => trust.result }));

import {
  setUserRoles, sendPasswordResetForUser, sendMagicLinkForUser, generateTempPassword, setAccountLocked,
  clearLeaderTourPending, acknowledgeLeaderRules, replayLeaderTour,
} from "../src/modules/admin/user-actions";

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const OWNER = uid(1);
const ADMIN = uid(2);
const TARGET = uid(3);
const mailer = vi.fn(async () => new Response("{}", { status: 200 }));

beforeEach(() => {
  resetWorld();
  trust.result = { ok: true };
  mailer.mockClear();
  vi.stubGlobal("fetch", mailer);
  vi.stubEnv("RESEND_API_KEY", "");
  world.db.authUsers[TARGET] = "target.person@example.test";
  seed("profiles", [{ id: TARGET, is_admin: false, is_owner: false, is_advocate_leader: false }]);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

/** Nothing was written, no auth change was made, nothing was audited. */
function untouched() {
  expect(writes()).toEqual([]);
  expect(authCalls()).toEqual([]);
  expect(world.audits).toEqual([]);
  expect(mailer).not.toHaveBeenCalled();
}

describe("refused before any write, for everyone who is not allowed", () => {
  const each: [string, () => Promise<unknown>, string][] = [
    ["setUserRoles", () => setUserRoles({ userId: TARGET, isAdmin: false, isLeader: true }), "owner"],
    ["sendPasswordResetForUser", () => sendPasswordResetForUser({ userId: TARGET }), "admin"],
    ["sendMagicLinkForUser", () => sendMagicLinkForUser({ userId: TARGET }), "admin"],
    ["generateTempPassword", () => generateTempPassword({ userId: TARGET }), "owner"],
    ["setAccountLocked", () => setAccountLocked({ userId: TARGET, locked: true }), "owner"],
  ];

  it.each(each)("%s refuses a signed-out caller and a plain member", async (_n, run) => {
    const before = writes().length;
    signOut();
    expect(await run()).toHaveProperty("error");
    signIn({ id: uid(50), role: "member" });
    expect(await run()).toHaveProperty("error");
    signOut();
    signIn({ id: uid(51), role: "leader" });
    expect(await run()).toHaveProperty("error");
    expect(writes().length).toBe(before);
    expect(authCalls()).toEqual([]);
    expect(world.audits).toEqual([]);
  });

  it.each(each.filter((e) => e[2] === "owner"))("%s refuses an admin who is not the owner", async (_n, run) => {
    signIn({ id: ADMIN, role: "admin", mfa: "verified" });
    expect(await run()).toHaveProperty("error");
    untouched();
  });

  it.each(each)("%s refuses an admin or owner with no 2FA factor, and one who hasn't entered the code", async (_n, run) => {
    signIn({ id: OWNER, role: "owner", mfa: "none" });
    expect(await run()).toMatchObject({ error: expect.stringMatching(/Two-factor authentication is required/) });
    signOut();
    signIn({ id: uid(9), role: "owner", mfa: "enrolled" });
    expect(await run()).toMatchObject({ error: expect.stringMatching(/^Two-factor verification required/) });
    untouched();
  });

  it("every one of them refuses a missing user id before touching anything", async () => {
    signIn({ id: OWNER, role: "owner" });
    const blank = [
      await setUserRoles({ userId: "", isAdmin: false, isLeader: false }),
      await sendPasswordResetForUser({ userId: "" }),
      await sendMagicLinkForUser({ userId: "" }),
      await generateTempPassword({ userId: "" }),
      await setAccountLocked({ userId: "", locked: true }),
    ];
    expect(blank).toEqual(Array(5).fill({ error: "Missing user id." }));
    untouched();
  });
});

describe("setUserRoles", () => {
  beforeEach(() => signIn({ id: OWNER, role: "owner", profile: { is_owner: true } }));

  it("will not let the owner demote themselves", async () => {
    expect(await setUserRoles({ userId: OWNER, isAdmin: false, isLeader: false })).toMatchObject({ error: expect.stringMatching(/cannot demote yourself/) });
    expect(wrote("profiles")).toEqual([]);
  });

  it("does not save a leader who has not passed the trust check, and says what is missing", async () => {
    trust.result = { ok: false, items: [{ key: "email", done: false, label: "Confirm your email", short: "confirm their email", href: "/x", optional: false }] };
    const out = await setUserRoles({ userId: TARGET, isAdmin: false, isLeader: true }) as { error: string; refusal: { canInvite: boolean } };
    expect(out.error).toMatch(/^Not saved: they can't be a leader yet/);
    expect(out.refusal.canInvite).toBe(true);
    expect(wrote("profiles")).toEqual([]);
    expect(world.audits).toEqual([]);
  });

  it("promotes a verified member to leader: flags, tour, notice, invite settled, audit", async () => {
    seed("leader_invites", [{ user_id: TARGET, accepted_at: null }]);
    expect(await setUserRoles({ userId: TARGET, isAdmin: false, isLeader: true })).toEqual({ ok: true });
    expect(rows("profiles").find((p) => p.id === TARGET)).toMatchObject({ is_admin: false, is_advocate_leader: true, leader_tour_pending: true });
    expect(wrote("notifications", "insert")[0].payload).toEqual([expect.objectContaining({ user_id: TARGET, kind: "role_granted_leader" })]);
    expect(rows("leader_invites")[0].accepted_at).toBeTruthy();
    expect(audited("role_change")).toEqual([{
      action: "role_change", targetType: "user", targetId: TARGET,
      details: { is_admin: false, is_advocate_leader: true, leader_tour_pending: true, newly_leader: true, newly_admin: false, newly_owner: false },
    }]);
    expect(world.revalidated).toContain("/admin/users");
  });

  it("does not notify again for a role the member already held", async () => {
    world.db.tables.profiles.find((p) => p.id === TARGET)!.is_advocate_leader = true;
    await setUserRoles({ userId: TARGET, isAdmin: false, isLeader: true });
    expect(wrote("notifications")).toEqual([]);
    expect(wrote("profiles", "update")[0].payload).not.toHaveProperty("leader_tour_pending");
  });

  it("grants admin and sets is_owner only when the owner asks for it", async () => {
    await setUserRoles({ userId: TARGET, isAdmin: true, isLeader: false });
    expect(rows("profiles").find((p) => p.id === TARGET)).toMatchObject({ is_admin: true });
    expect(rows("profiles").find((p) => p.id === TARGET)).not.toHaveProperty("is_owner", true);
    expect(wrote("notifications", "insert")[0].payload).toEqual([expect.objectContaining({ kind: "role_granted_admin" })]);
    await setUserRoles({ userId: TARGET, isAdmin: true, isLeader: false, isOwner: true });
    expect(rows("profiles").find((p) => p.id === TARGET)).toMatchObject({ is_owner: true });
  });

  it("returns the database error and writes no audit row", async () => {
    world.db.failOn["profiles.update"] = "boom";
    expect(await setUserRoles({ userId: TARGET, isAdmin: true, isLeader: false })).toEqual({ error: "boom" });
    expect(world.audits).toEqual([]);
  });
});

describe("sendPasswordResetForUser and sendMagicLinkForUser", () => {
  beforeEach(() => signIn({ id: ADMIN, role: "admin", mfa: "verified" }));

  it("are limited to 15 an hour per admin, before the user is looked up", async () => {
    world.rateAllow = false;
    expect(await sendPasswordResetForUser({ userId: TARGET })).toMatchObject({ error: expect.stringMatching(/lot of password resets/) });
    expect(await sendMagicLinkForUser({ userId: TARGET })).toMatchObject({ error: expect.stringMatching(/lot of magic links/) });
    expect(rateCallsFor("admin:")).toEqual([
      { key: `admin:pwreset:${ADMIN}`, max: 15, windowSeconds: 3600 },
      { key: `admin:magiclink:${ADMIN}`, max: 15, windowSeconds: 3600 },
    ]);
    untouched();
  });

  it("say so when the user has no email, and generate nothing", async () => {
    expect(await sendPasswordResetForUser({ userId: uid(99) })).toEqual({ error: "Could not find user email." });
    expect(await sendMagicLinkForUser({ userId: uid(99) })).toEqual({ error: "Could not find user email." });
    expect(authCalls("generateLink")).toEqual([]);
  });

  it("generate a recovery link for the target's own email and audit it with the email redacted", async () => {
    expect(await sendPasswordResetForUser({ userId: TARGET })).toEqual({ ok: true });
    expect(authCalls("generateLink")[0].args[0]).toMatchObject({ type: "recovery", email: "target.person@example.test" });
    expect(audited("password_reset_triggered")).toEqual([{
      action: "password_reset_triggered", targetType: "user", targetId: TARGET, details: { email_redacted: "ta***@example.test" },
    }]);
    expect(await sendMagicLinkForUser({ userId: TARGET })).toEqual({ ok: true });
    expect(authCalls("generateLink")[1].args[0]).toMatchObject({ type: "magiclink" });
    expect(audited("magic_link_triggered")).toHaveLength(1);
  });

  it("email the token-hash link, never the raw action link, and survive a mail failure", async () => {
    vi.stubEnv("RESEND_API_KEY", "test-key");
    await sendPasswordResetForUser({ userId: TARGET });
    expect(mailer).toHaveBeenCalledTimes(1);
    const sent = JSON.parse((mailer.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(sent.to).toBe("target.person@example.test");
    expect(sent.html).toContain("/auth/confirm?token_hash=hash123");
    expect(sent.html).not.toContain("x.test/raw");
    mailer.mockRejectedValueOnce(new Error("resend down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await sendMagicLinkForUser({ userId: TARGET })).toEqual({ ok: true });
  });

  it("report a link that could not be generated, with no audit row", async () => {
    world.db.authFail.generateLink = "smtp";
    expect(await sendPasswordResetForUser({ userId: TARGET })).toEqual({ error: "Recovery link generation failed: smtp" });
    expect(world.audits).toEqual([]);
  });
});

describe("generateTempPassword", () => {
  beforeEach(() => signIn({ id: OWNER, role: "owner" }));

  it("will not issue one to yourself", async () => {
    expect(await generateTempPassword({ userId: OWNER })).toEqual({ error: "Use /account/security to change your own password." });
    untouched();
  });

  it("is limited to 10 an hour", async () => {
    world.rateAllow = false;
    expect(await generateTempPassword({ userId: TARGET })).toMatchObject({ error: expect.stringMatching(/lot of temp passwords/) });
    expect(rateCallsFor("admin:temppw:")).toEqual([{ key: `admin:temppw:${OWNER}`, max: 10, windowSeconds: 3600 }]);
    untouched();
  });

  it("sets a readable 16-character password, flags the account, and audits without the password", async () => {
    const out = await generateTempPassword({ userId: TARGET }) as { ok: true; tempPassword: string; email: string };
    expect(out.ok).toBe(true);
    expect(out.email).toBe("target.person@example.test");
    expect(out.tempPassword).toMatch(/^[A-HJ-NP-Za-km-z2-9]{16}$/);
    expect(authCalls("updateUserById")[0].args).toEqual([TARGET, { password: out.tempPassword }]);
    expect(rows("profiles").find((p) => p.id === TARGET)!.password_must_change_at).toBeTruthy();
    expect(audited("temp_password_issued")).toEqual([{
      action: "temp_password_issued", targetType: "user", targetId: TARGET, details: { email_redacted: "ta***@example.test" },
    }]);
    expect(JSON.stringify(world.audits)).not.toContain(out.tempPassword);
  });

  it("two calls never produce the same password", async () => {
    const a = await generateTempPassword({ userId: TARGET }) as { tempPassword: string };
    const b = await generateTempPassword({ userId: TARGET }) as { tempPassword: string };
    expect(a.tempPassword).not.toBe(b.tempPassword);
  });

  it("scrambles the password again if the must-change flag can't be written", async () => {
    world.db.failOn["profiles.update"] = "boom";
    const out = await generateTempPassword({ userId: TARGET });
    expect(out).toEqual({ error: "Failed to flag account: boom. Password was rolled back." });
    const sets = authCalls("updateUserById");
    expect(sets).toHaveLength(2);
    expect((sets[1].args[1] as { password: string }).password).toHaveLength(32);
    expect(world.audits).toEqual([]);
  });

  it("does not flag the account when the password itself couldn't be set", async () => {
    world.db.authFail.updateUserById = "auth down";
    expect(await generateTempPassword({ userId: TARGET })).toEqual({ error: "Failed to set temp password: auth down" });
    expect(wrote("profiles")).toEqual([]);
  });
});

describe("setAccountLocked", () => {
  beforeEach(() => signIn({ id: OWNER, role: "owner" }));

  it("locks: flag, reason capped at 500, indefinite auth ban, audit", async () => {
    expect(await setAccountLocked({ userId: TARGET, locked: true, reason: "r".repeat(900) })).toEqual({ ok: true });
    const t = rows("profiles").find((p) => p.id === TARGET)!;
    expect(t.account_locked_at).toBeTruthy();
    expect((t.account_locked_reason as string).length).toBe(500);
    expect(authCalls("updateUserById")[0].args).toEqual([TARGET, { ban_duration: "876000h" }]);
    expect(audited("account_locked")[0]).toMatchObject({ targetId: TARGET });
  });

  it("unlocks: clears the flag and lifts the ban", async () => {
    await setAccountLocked({ userId: TARGET, locked: true });
    expect(await setAccountLocked({ userId: TARGET, locked: false })).toEqual({ ok: true });
    const t = rows("profiles").find((p) => p.id === TARGET)!;
    expect(t.account_locked_at).toBeNull();
    expect(t.account_locked_reason).toBeNull();
    expect(authCalls("updateUserById")[1].args).toEqual([TARGET, { ban_duration: "none" }]);
    expect(audited("account_unlocked")).toHaveLength(1);
  });

  it("does not report success, or audit, when the ban fails", async () => {
    world.db.authFail.updateUserById = "auth down";
    const out = await setAccountLocked({ userId: TARGET, locked: true }) as { error: string };
    expect(out.error).toMatch(/The account is NOT locked/);
    expect(world.audits).toEqual([]);
  });

  it("returns a profile error without touching auth", async () => {
    world.db.failOn["profiles.update"] = "boom";
    expect(await setAccountLocked({ userId: TARGET, locked: true })).toEqual({ error: "boom" });
    expect(authCalls()).toEqual([]);
  });
});

describe("a member's own leader-tour writes", () => {
  it("clearLeaderTourPending and acknowledgeLeaderRules refuse a signed-out caller", async () => {
    expect(await clearLeaderTourPending()).toEqual({ error: "Sign in." });
    expect(await acknowledgeLeaderRules()).toEqual({ error: "Sign in." });
    expect(await replayLeaderTour()).toEqual({ error: "Sign in." });
    untouched();
  });

  it("write only the caller's own profile row, and the acknowledgement is audited", async () => {
    signIn({ id: uid(60), role: "leader" });
    seed("profiles", [{ id: uid(61), leader_tour_pending: true }]);
    expect(await clearLeaderTourPending()).toEqual({ ok: true });
    expect(await acknowledgeLeaderRules()).toEqual({ ok: true });
    for (const c of wrote("profiles", "update")) expect(c.filters).toContainEqual(["eq", "id", uid(60)]);
    expect(rows("profiles").find((p) => p.id === uid(61))!.leader_tour_pending).toBe(true);
    expect(audited("leader_rules_acknowledged")).toEqual([{ action: "leader_rules_acknowledged", targetType: "user", targetId: uid(60) }]);
  });

  it("replayLeaderTour needs a leader, admin or owner role", async () => {
    signIn({ id: uid(62), role: "member" });
    expect(await replayLeaderTour()).toEqual({ error: "Leader role required." });
    expect(wrote("profiles")).toEqual([]);
    signOut();
    signIn({ id: uid(63), role: "leader" });
    expect(await replayLeaderTour()).toEqual({ ok: true });
    expect(rows("profiles").find((p) => p.id === uid(63))!.leader_tour_pending).toBe(true);
  });
});
