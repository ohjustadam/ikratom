/**
 * Who a tag alerts. Runs the real notify, guard and
 * check code against the in-memory database in tests/helpers/write-path.ts.
 *
 * Pinned, because each one is a promise to members:
 *   - @everyone, @leaders and @admins work for the site owner only, only after
 *     the owner saw the number, and every use is logged;
 *   - inside a group they reach that group's members and nobody else;
 *   - a group tag works once a day, only for that group's members, and never
 *     tells an outsider that a private group exists;
 *   - nobody is alerted across a block, about their own post, or twice;
 *   - an edit alerts only the people it adds;
 *   - every push goes through the shared fan-out.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { world, resetWorld, signIn, signOut, seed, rows, rpcCalls, rateCallsFor, audited } from "./helpers/write-path";

const push = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock("@/modules/notifications/push-fanout", () => ({
  fanoutPushNotifications: async (...a: unknown[]) => { push.calls.push(a.slice(1)); return {}; },
}));

import { notifyTags, type TagNoticeInput } from "@/modules/tags/notify";
import { tagProblem, cleanWords } from "@/modules/tags/guard";
import { checkTags, getTagContext } from "@/modules/tags/check-actions";
import { groupTagKey } from "@/modules/tags/audience";

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [OWNER, ADMIN, LEADER, AMY, BOB, CAL] = [1, 2, 3, 4, 5, 6].map(uid);
const [OK, SECRET, OTHER] = [51, 52, 53].map(uid);
const [THREAD, REPLY] = [61, 62].map(uid);
const FORUM = `https://www.ikratom.org/forum/OK/${THREAD}`;

const member = (id: string, username: string, extra = {}) =>
  ({ id, username, is_owner: false, is_admin: false, is_advocate_leader: false, account_locked_at: null, ...extra });

/** The alerts written so far, as "name: kind". */
const NAMES: Record<string, string> = { [OWNER]: "owner", [ADMIN]: "admin", [LEADER]: "leader", [AMY]: "amy", [BOB]: "bob", [CAL]: "cal" };
const told = () => rows("notifications").map((n) => `${NAMES[n.user_id as string]}:${n.kind}`).sort();

function post(as: string, text: string, extra: Partial<TagNoticeInput> = {}) {
  const username = rows("profiles").find((p) => p.id === as)!.username as string;
  return notifyTags({ sender: { id: as, username }, text, where: "the Lounge", link: "/?lounge=1", ...extra });
}

beforeEach(() => {
  resetWorld();
  push.calls.length = 0;
  seed("profiles", [
    member(OWNER, "boss", { is_owner: true, is_admin: true }),
    member(ADMIN, "admin_ann", { is_admin: true }),
    member(LEADER, "lee", { is_advocate_leader: true }),
    member(AMY, "amy"), member(BOB, "bob"), member(CAL, "cal"),
  ]);
  seed("coalitions", [
    { id: OK, slug: "ok-crew", name: "OK Crew", is_public: true },
    { id: SECRET, slug: "quiet", name: "Quiet Group", is_public: false },
    { id: OTHER, slug: "tx-crew", name: "TX Crew", is_public: true },
  ]);
  seed("coalition_members", [
    { coalition_id: OK, user_id: AMY }, { coalition_id: OK, user_id: BOB }, { coalition_id: OK, user_id: OWNER },
    { coalition_id: SECRET, user_id: AMY }, { coalition_id: SECRET, user_id: LEADER },
    { coalition_id: OTHER, user_id: CAL }, { coalition_id: OTHER, user_id: BOB },
  ]);
  seed("forum_threads", [{ id: THREAD, author_id: BOB, moderation_status: "approved" }]);
  seed("forum_posts", [{ id: REPLY, thread_id: THREAD, author_id: CAL, moderation_status: "approved", deleted_at: null }]);
});

describe("tagging a member by name", () => {
  it("alerts them through the shared push, and nobody else", async () => {
    await post(AMY, "hi @bob and @nobody_here");
    expect(told()).toEqual(["bob:mention"]);
    expect(rows("notifications")[0]).toMatchObject({ title: "@amy mentioned you in the Lounge", link: "/?lounge=1" });
    expect(push.calls).toEqual([[{ userIds: [BOB], kinds: ["mention"], instant: true }]]);
  });

  it("never across a block, in either direction", async () => {
    seed("user_blocks", [{ blocker_id: AMY, blocked_id: BOB }, { blocker_id: CAL, blocked_id: AMY }]);
    await post(AMY, "@bob @cal @lee");
    expect(told()).toEqual(["leader:mention"]);
  });

  it("never yourself, and nothing at all when there is no tag", async () => {
    await post(AMY, "@amy note to self");
    await post(AMY, "no tags, amy@bob.com");
    expect(told()).toEqual([]);
    expect(push.calls).toEqual([]);
  });

  it("three names in a chat line, more in a post", async () => {
    await post(AMY, "@bob @cal @lee @admin_ann");
    expect(told()).toHaveLength(3);
    world.db.tables.notifications = [];
    await post(AMY, "@bob @cal @lee @admin_ann", { maxNames: 10 });
    expect(told()).toHaveLength(4);
  });

  it("stops at the hourly allowance, and once per person per ten minutes", async () => {
    world.rateAllow = (k) => k !== `mention:pair:${AMY}:${BOB}`;
    await post(AMY, "@bob @cal");
    expect(told()).toEqual(["cal:mention"]);
    expect(rateCallsFor("mention:sender:")[0]).toEqual({ key: `mention:sender:${AMY}`, max: 20, windowSeconds: 3600 });
    expect(rateCallsFor("mention:pair:")[0]).toMatchObject({ max: 1, windowSeconds: 600 });
  });

  it("inside a group, only its members are alerted", async () => {
    await post(AMY, "@bob @cal", { group: { id: OK, name: "OK Crew" }, where: "OK Crew chat" });
    expect(told()).toEqual(["bob:mention"]);
  });
});

describe("@everyone, @leaders and @admins", () => {
  const ALL = ["everyone", "leaders", "admins"] as const;

  it("work for the owner once the number was shown, and each use is logged", async () => {
    await post(OWNER, "@leaders call tonight", { confirmedWords: ["leaders"] });
    expect(told()).toEqual(["leader:site_tag"]);
    await post(OWNER, "@admins look", { confirmedWords: ["admins"], link: "/2" });
    expect(told()).toEqual(["admin:site_tag", "leader:site_tag"]);
    expect(audited("crowd_tag").map((a) => a.details)).toEqual([
      { word: "leaders", people: 1, link: "/?lounge=1" }, { word: "admins", people: 1, link: "/2" },
    ]);
  });

  it("@everyone reaches every member but the owner", async () => {
    await post(OWNER, "@everyone read this", { confirmedWords: ["everyone"] });
    expect(told()).toEqual(["admin:site_tag", "amy:site_tag", "bob:site_tag", "cal:site_tag", "leader:site_tag"]);
    expect(rows("notifications")[0].title).toBe("@boss tagged everyone in the Lounge");
  });

  it.each([["an admin", ADMIN], ["a leader", LEADER], ["a member", AMY]])(
    "are plain words for %s, even with a forged yes", async (_who, id) => {
      for (const w of ALL) await post(id, `@${w} hello`, { confirmedWords: [...ALL] });
      expect(told()).toEqual([]);
      expect(world.audits).toEqual([]);
    });

  it("alert nobody when the owner wasn't shown the number", async () => {
    await post(OWNER, "@everyone hi");
    expect(told()).toEqual([]);
    expect(await tagProblem({ userId: OWNER, text: "@everyone hi", placeGroupId: null })).toMatch(/Not posted yet/);
    expect(await tagProblem({ userId: OWNER, text: "@everyone hi", placeGroupId: null, confirmedWords: ["everyone"] })).toBeNull();
    // Anyone else's post goes through: to them it is only a word.
    expect(await tagProblem({ userId: ADMIN, text: "@everyone hi", placeGroupId: null })).toBeNull();
  });

  it("skip blocked, locked and opted-out members", async () => {
    seed("user_blocks", [{ blocker_id: AMY, blocked_id: OWNER }]);
    seed("notification_preferences", [{ user_id: BOB, notify_announcements: false, notify_groups: true }]);
    rows("profiles").find((p) => p.id === CAL)!.account_locked_at = "2026-12-01";
    await post(OWNER, "@everyone hi", { confirmedWords: ["everyone"] });
    expect(told()).toEqual(["admin:site_tag", "leader:site_tag"]);
  });

  it("inside a group mean that group's members only", async () => {
    await post(OWNER, "@everyone hi", { confirmedWords: ["everyone"], group: { id: OK, name: "OK Crew" }, where: "OK Crew" });
    expect(told()).toEqual(["amy:coalition_tag", "bob:coalition_tag"]);
    expect(audited("crowd_tag")[0].details).toMatchObject({ people: 2, group: "OK Crew" });
  });

  it("only real words come through from the browser", () => {
    expect(cleanWords(["everyone", "bob", 4, "@admins", "leaders leaders"])).toEqual(["everyone", "leaders"]);
    expect(cleanWords("everyone")).toEqual([]);
  });
});

describe("@group tags", () => {
  it("alert the group's members and use up the day", async () => {
    await post(AMY, "@group/ok-crew hearing on Tuesday");
    expect(told()).toEqual(["bob:coalition_tag", "owner:coalition_tag"]);
    expect(rows("notifications")[0].title).toBe("@amy tagged OK Crew in the Lounge");
    expect(rateCallsFor("grouptag:")).toEqual([{ key: groupTagKey(AMY, OK), max: 1, windowSeconds: 86_400 }]);
  });

  it("a second tag the same day alerts nobody, and the box says so first", async () => {
    world.db.user = null;
    world.rateUsed[groupTagKey(AMY, OK)] = 1;
    await post(AMY, "@group/ok-crew again");
    expect(told()).toEqual([]);
    signIn({ id: AMY, profile: { username: "amy" } });
    expect((await checkTags({ kind: "lounge" }, "@group/ok-crew again")).groups)
      .toEqual([{ slug: "ok-crew", name: "OK Crew", state: "used" }]);
  });

  it("two posts racing for the same day: the database lets one through", async () => {
    world.rateAllow = (k) => !k.startsWith("grouptag:");
    await post(AMY, "@group/ok-crew hi");
    expect(told()).toEqual([]);
  });

  it("someone who isn't in the group alerts nobody", async () => {
    await post(CAL, "@group/ok-crew join us");
    expect(told()).toEqual([]);
    expect(rateCallsFor("grouptag:")).toEqual([]);
    expect(await tagProblem({ userId: CAL, text: "@group/ok-crew", placeGroupId: null })).toBeNull();
  });

  it("a member tagged by name in the same post is told once, by name", async () => {
    await post(AMY, "@bob @group/ok-crew hi");
    expect(told()).toEqual(["bob:mention", "owner:coalition_tag"]);
  });

  it("nobody is alerted across a block", async () => {
    seed("user_blocks", [{ blocker_id: BOB, blocked_id: AMY }]);
    await post(AMY, "@group/ok-crew hi");
    expect(told()).toEqual(["owner:coalition_tag"]);
  });

  it("another group tagged inside a group reaches only people in both", async () => {
    await post(BOB, "@group/tx-crew see this", { group: { id: OK, name: "OK Crew" }, where: "OK Crew" });
    expect(told()).toEqual([]);
  });
});

describe("a private group stays private", () => {
  it("can't be tagged outside itself, and its tag alerts nobody there", async () => {
    expect(await tagProblem({ userId: AMY, text: "@group/quiet", placeGroupId: null })).toMatch(/private group/);
    expect(await tagProblem({ userId: AMY, text: "@group/quiet", placeGroupId: OK })).toMatch(/private group/);
    await post(AMY, "@group/quiet hi");
    expect(told()).toEqual([]);
  });

  it("works inside itself", async () => {
    expect(await tagProblem({ userId: AMY, text: "@group/quiet", placeGroupId: SECRET })).toBeNull();
    await post(AMY, "@group/quiet hi", { group: { id: SECRET, name: "Quiet Group" }, where: "Quiet Group" });
    expect(told()).toEqual(["leader:coalition_tag"]);
  });

  it("looks exactly like a group that doesn't exist to someone outside it", async () => {
    signIn({ id: BOB, profile: { username: "bob" } });
    const strip = (c: Awaited<ReturnType<typeof checkTags>>) => JSON.stringify(c).replaceAll("quiet", "X").replaceAll("no-such", "X");
    const real = await checkTags({ kind: "lounge" }, "@group/quiet");
    expect(strip(real)).toBe(strip(await checkTags({ kind: "lounge" }, "@group/no-such")));
    expect(real.groups).toEqual([{ slug: "quiet", name: null, state: "unknown" }]);
    expect(await tagProblem({ userId: BOB, text: "@group/quiet", placeGroupId: null })).toBeNull();
  });

  it("isn't suggested outside itself", async () => {
    signIn({ id: AMY, profile: { username: "amy" } });
    expect((await getTagContext({ kind: "lounge" })).groups.map((g) => g.slug)).toEqual(["ok-crew"]);
    expect((await getTagContext({ kind: "group", slug: "quiet" })).groups.map((g) => g.slug)).toEqual(["quiet", "ok-crew"]);
  });
});

describe("tagging a forum post", () => {
  it("alerts only the person who wrote that post", async () => {
    await post(AMY, `look: ${FORUM}`);
    expect(told()).toEqual(["bob:mention"]);
    world.db.tables.notifications = [];
    await post(AMY, `${FORUM}#post-${REPLY}`);
    expect(told()).toEqual(["cal:mention"]);
    expect(rows("notifications")[0].title).toBe("@amy shared your forum post in the Lounge");
  });

  it("alerts nobody for a post that is waiting for review or taken down", async () => {
    rows("forum_posts")[0].deleted_at = "2026-12-01";
    await post(AMY, `${FORUM}#post-${REPLY}`);
    rows("forum_threads")[0].moderation_status = "pending";
    await post(AMY, FORUM);
    expect(told()).toEqual([]);
  });
});

describe("editing", () => {
  it("alerts only the people the edit adds", async () => {
    await post(AMY, "@bob @cal fixed a typo", { previousText: "@bob fxed a typo", skipAlreadyTold: true });
    expect(told()).toEqual(["cal:mention"]);
  });

  it("taking a tag out and putting it back doesn't alert again", async () => {
    await post(AMY, "@bob hi");
    await post(AMY, "@bob hi", { previousText: "hi", skipAlreadyTold: true });
    expect(told()).toEqual(["bob:mention"]);
  });
});

describe("what the text box is told before posting", () => {
  it("nothing for a signed-out visitor", async () => {
    signOut();
    expect(await checkTags({ kind: "lounge" }, "@nope")).toMatchObject({ unknown: [] });
    expect(await getTagContext({ kind: "lounge" })).toEqual({ words: [], groups: [], people: [] });
    expect(world.db.calls).toEqual([]);
  });

  it("says when a name matches nobody and offers the closest one", async () => {
    signIn({ id: AMY, profile: { username: "amy" } });
    world.db.rpcs.closest_member_handle = () => ({ data: "bob" });
    expect((await checkTags({ kind: "forum" }, "@bobb and @cal")).unknown).toEqual([{ name: "bobb", closest: "bob" }]);
    expect(rpcCalls("closest_member_handle")[0]).toMatchObject({ actor: "service", payload: { p_viewer: AMY, p_name: "bobb" } });
    expect(rateCallsFor("tags:check:")[0]).toMatchObject({ max: 60, windowSeconds: 600 });
  });

  it("in a group, offers only that group's names and never looks outside it", async () => {
    signIn({ id: AMY, profile: { username: "amy" } });
    world.db.rpcs.get_public_profiles = (a) => ({
      data: rows("profiles").filter((p) => (a as { p_ids: string[] }).p_ids.includes(p.id as string)).map((p) => ({ id: p.id, username: p.username })),
    });
    const c = await checkTags({ kind: "group", slug: "ok-crew" }, "@bbob @cal");
    expect(c.unknown).toEqual([{ name: "bbob", closest: "bob" }, { name: "cal", closest: null }]);
    expect(rpcCalls("closest_member_handle")).toEqual([]);
    expect((await getTagContext({ kind: "group", slug: "ok-crew" })).people.sort()).toEqual(["amy", "bob", "boss"]);
  });

  it("someone outside a group learns nothing about it", async () => {
    signIn({ id: CAL, profile: { username: "cal" } });
    expect(await getTagContext({ kind: "group", slug: "quiet" })).toEqual({ words: [], groups: [], people: [] });
    expect(await checkTags({ kind: "group", slug: "quiet" }, "@amy @leaders")).toMatchObject({ unknown: [], crowds: [] });
  });

  it("only the owner is shown crowd words and how many people they reach", async () => {
    signIn({ id: OWNER, role: "owner", profile: { username: "boss" } });
    expect((await getTagContext({ kind: "lounge" })).words).toEqual(["everyone", "leaders", "admins"]);
    expect((await checkTags({ kind: "lounge" }, "@everyone")).crowds).toEqual([{ word: "everyone", people: 5, who: "every iKratom member" }]);
    expect((await checkTags({ kind: "group", slug: "ok-crew" }, "@everyone")).crowds)
      .toEqual([{ word: "everyone", people: 2, who: "the members of OK Crew, not the whole site" }]);
    signIn({ id: ADMIN, role: "admin", profile: { username: "admin_ann" } });
    expect((await getTagContext({ kind: "lounge" })).words).toEqual([]);
    expect((await checkTags({ kind: "lounge" }, "@everyone")).crowds).toEqual([]);
  });

  it("doesn't tell the writer about a block", async () => {
    signIn({ id: AMY, profile: { username: "amy" } });
    seed("user_blocks", [{ blocker_id: BOB, blocked_id: AMY }]);
    expect((await checkTags({ kind: "lounge" }, "@bob")).unknown).toEqual([]);
  });

  it("says when more names are tagged than get an alert", async () => {
    signIn({ id: AMY, profile: { username: "amy" } });
    expect((await checkTags({ kind: "lounge" }, "@bob @cal @lee @boss")).overLimit).toBe(3);
    expect((await checkTags({ kind: "forum" }, "@bob @cal @lee @boss")).overLimit).toBeNull();
  });
});
