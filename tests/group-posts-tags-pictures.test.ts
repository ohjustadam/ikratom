/**
 * Group posts: answering one reply, up to six
 * pictures, and who hears about a post. Harness: tests/helpers/write-path.ts;
 * the access rules themselves are proven in the database by
 * tests/sql/talk-to-each-other.sql.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resetWorld, signIn, signOut, seed, rows, wrote, inserted, writes, audited } from "./helpers/write-path";

vi.mock("@/modules/notifications/push-fanout", () => ({ fanoutPushNotifications: async () => ({}) }));

import { createCoalitionThread, replyCoalitionThread, editCoalitionPost } from "@/modules/coalitions/discussion-actions";
import { reviewGroupImage } from "@/modules/coalitions/image-review-actions";

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [AMY, BOB, CAL, GROUP, THREAD, TOP, CHILD, ELSEWHERE] = [1, 2, 3, 10, 20, 30, 31, 32].map(uid);
const PICS = [1, 2, 3, 4, 5, 6, 7].map((n) => uid(100 + n));
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const notices = () => rows("notifications").map((n) => `${n.user_id === BOB ? "bob" : n.user_id === CAL ? "cal" : "amy"}:${n.kind}`).sort();

beforeEach(() => {
  resetWorld();
  signIn({ id: AMY, profile: { username: "amy" } });
  seed("profiles", [{ id: BOB, username: "bob" }, { id: CAL, username: "cal" }]);
  seed("coalitions", [{ id: GROUP, slug: "ok-crew", name: "OK Crew", is_public: false }]);
  seed("coalition_members", [AMY, BOB, CAL].map((user_id) => ({ coalition_id: GROUP, user_id, role: "member" })));
  seed("coalition_threads", [{ id: THREAD, coalition_id: GROUP, author_id: BOB, title: "Hearing", body: "Tuesday", deleted_at: null, photo_id: null }]);
  seed("coalition_posts", [
    { id: TOP, thread_id: THREAD, coalition_id: GROUP, author_id: AMY, body: "I can go", parent_post_id: null, deleted_at: null, photo_id: null },
    { id: CHILD, thread_id: THREAD, coalition_id: GROUP, author_id: CAL, body: "me too", parent_post_id: TOP, deleted_at: null, photo_id: null },
    { id: ELSEWHERE, thread_id: uid(21), coalition_id: GROUP, author_id: CAL, body: "x", parent_post_id: null, deleted_at: null, photo_id: null },
  ]);
  seed("member_photos", PICS.map((id) => ({ id, owner_id: AMY, kind: "group", status: "active" })));
});

const lastPost = () => wrote("coalition_posts", "insert").at(-1)!.payload as Record<string, unknown>;
const pictures = () => wrote("coalition_post_images").flatMap((c) => c.payload as Record<string, unknown>[]);

describe("answering one reply", () => {
  it("sits under that reply, and an answer to an answer joins the same exchange", async () => {
    await replyCoalitionThread("ok-crew", THREAD, "see you there", { parentPostId: TOP });
    expect(lastPost().parent_post_id).toBe(TOP);
    await replyCoalitionThread("ok-crew", THREAD, "great news", { parentPostId: CHILD });
    expect(lastPost().parent_post_id).toBe(TOP);
  });

  it("a reply from another discussion, a removed one or a made-up id answers the discussion itself", async () => {
    rows("coalition_posts")[0].deleted_at = "2026-12-01";
    for (const parentPostId of [ELSEWHERE, TOP, "nope"]) {
      expect(await replyCoalitionThread("ok-crew", THREAD, `hello ${parentPostId}`, { parentPostId })).toMatchObject({ ok: true });
      expect(lastPost()).not.toHaveProperty("parent_post_id");
    }
  });
});

describe("pictures on a group post", () => {
  it("up to six, in the order picked, and only the member's own group uploads", async () => {
    seed("member_photos", [
      { id: uid(201), owner_id: BOB, kind: "group", status: "active" },
      { id: uid(202), owner_id: AMY, kind: "avatar", status: "active" },
    ]);
    await replyCoalitionThread("ok-crew", THREAD, "photos", { photoIds: [uid(201), uid(202), PICS[1], PICS[0]] });
    expect(pictures().map((p) => [p.photo_id, p.position])).toEqual([[PICS[1], 0], [PICS[0], 1]]);
    expect(pictures()[0]).toMatchObject({ author_id: AMY, coalition_id: GROUP, thread_id: THREAD, post_id: rows("coalition_posts").at(-1)!.id, status: "active" });
    await replyCoalitionThread("ok-crew", THREAD, "more photos", { photoIds: PICS });
    expect(pictures()).toHaveLength(2 + 6);
  });

  it("a picture alone is a post; nothing at all is not", async () => {
    expect(await createCoalitionThread("ok-crew", "", "", { photoIds: [PICS[0]] })).toMatchObject({ ok: true, imagesHeld: false });
    expect(await replyCoalitionThread("ok-crew", THREAD, "  ", {})).toMatchObject({ ok: false });
    expect(await replyCoalitionThread("ok-crew", THREAD, "", { photoIds: [uid(999)] })).toMatchObject({ ok: false, error: expect.stringMatching(/didn't upload/) });
  });

  it("from an account under three days old they wait for an admin", async () => {
    rows("profiles").find((p) => p.id === AMY)!.created_at = new Date(Date.now() - 3600_000).toISOString();
    expect(await replyCoalitionThread("ok-crew", THREAD, "photos", { photoIds: [PICS[0]] })).toMatchObject({ ok: true, imagesHeld: true });
    expect(pictures()[0].status).toBe("held");
  });

  it("someone outside the group can't post any", async () => {
    signIn({ id: uid(9), profile: { username: "out" } });
    seed("member_photos", [{ id: uid(301), owner_id: uid(9), kind: "group", status: "active" }]);
    expect(await replyCoalitionThread("ok-crew", THREAD, "hi", { photoIds: [uid(301)] })).toMatchObject({ ok: false });
    expect(writes()).toEqual([]);
  });

  it("the pages read them with the member's own access, so the database decides who sees one", () => {
    const page = read("src/app/coalitions/[slug]/t/[threadId]/page.tsx");
    expect(page).toMatch(/const sb = await createClient\(\);[\s\S]*sb\.from\("coalition_post_images"\)/);
    expect(page).not.toMatch(/createServiceRoleClient/);
    const sql = read("supabase/migrations/0372_talk_to_each_other.sql");
    expect(sql).toMatch(/revoke all on public\.coalition_post_images from anon, authenticated/);
    expect(sql).toMatch(/grant select on public\.coalition_post_images to authenticated/);
    expect(sql).not.toMatch(/grant[^;]*(insert|update|delete)[^;]*coalition_post_images to authenticated/);
  });
});

describe("reviewing a held picture", () => {
  const held = () => seed("coalition_post_images", [{ photo_id: PICS[0], thread_id: THREAD, status: "held" }]);

  it("admins only, with two-step sign-in", async () => {
    held();
    signOut();
    expect(await reviewGroupImage({ photoId: PICS[0], decision: "approve" })).toHaveProperty("error");
    for (const role of ["member", "leader"] as const) {
      signIn({ id: uid(8), role });
      expect(await reviewGroupImage({ photoId: PICS[0], decision: "approve" })).toEqual({ error: "Admins only." });
    }
    signIn({ id: uid(8), role: "admin", mfa: "none" });
    expect(await reviewGroupImage({ photoId: PICS[0], decision: "approve" })).toHaveProperty("error");
    expect(writes()).toEqual([]);
  });

  it("lets it through once, and is logged", async () => {
    held();
    signIn({ id: uid(8), role: "admin" });
    expect(await reviewGroupImage({ photoId: PICS[0], decision: "approve" })).toEqual({ ok: true });
    expect(rows("coalition_post_images")[0]).toMatchObject({ status: "active", reviewed_by: uid(8) });
    expect(await reviewGroupImage({ photoId: PICS[0], decision: "approve" })).toHaveProperty("error");
    expect(audited("group_image_approved")).toHaveLength(1);
  });

  it("a picture taken down can't be brought back", async () => {
    held();
    signIn({ id: uid(8), role: "admin" });
    await reviewGroupImage({ photoId: PICS[0], decision: "remove" });
    expect(await reviewGroupImage({ photoId: PICS[0], decision: "approve" })).toHaveProperty("error");
    expect(rows("coalition_post_images")[0].status).toBe("removed");
  });
});

describe("who hears about a group post", () => {
  it("a tagged member gets the tag alert, not a second ordinary one", async () => {
    await createCoalitionThread("ok-crew", "Bring signs", "@bob can you print them?");
    expect(notices()).toEqual(["bob:mention", "cal:coalition_discussion"]);
  });

  it("tagging the group replaces the ordinary notice for everyone it reaches", async () => {
    await replyCoalitionThread("ok-crew", THREAD, "@group/ok-crew room changed");
    expect(notices()).toEqual(["bob:coalition_tag", "cal:coalition_tag"]);
  });

  it("an edit tells only the person it adds", async () => {
    await editCoalitionPost("ok-crew", "post", TOP, { body: "I can go @bob" });
    await editCoalitionPost("ok-crew", "post", TOP, { body: "I can go, @bob and @cal" });
    expect(notices()).toEqual(["bob:mention", "cal:mention"]);
    expect(rows("notifications")[0].link).toBe(`/coalitions/ok-crew/t/${THREAD}#post-${TOP}`);
  });

  it("the ordinary reply notice links to the discussion, so the email keeps one line per discussion", async () => {
    await replyCoalitionThread("ok-crew", THREAD, "on my way");
    expect(inserted("notifications")).toMatchObject({ kind: "coalition_discussion", link: `/coalitions/ok-crew/t/${THREAD}` });
  });

  it("the owner's @everyone waits until the number was shown", async () => {
    signIn({ id: AMY, role: "owner", profile: { username: "amy" } });
    expect(await replyCoalitionThread("ok-crew", THREAD, "@everyone hi")).toMatchObject({ ok: false, error: expect.stringMatching(/Not posted yet/) });
    expect(wrote("coalition_posts", "insert")).toEqual([]);
    expect(await replyCoalitionThread("ok-crew", THREAD, "@everyone hi", { confirmedWords: ["everyone"] })).toMatchObject({ ok: true });
    expect(notices()).toEqual(["bob:coalition_tag", "cal:coalition_tag"]);
  });
});
