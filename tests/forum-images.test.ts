/**
 * Forum images + drafts (PJ round 5 bug 10 + idea 4, migration 0349).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  MAX_FORUM_IMAGES, draftKey, groupForumImages, imageStatusFor, isDraftEmpty, parsePhotoIds, readDraft,
} from "@/lib/forum-images";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("parsePhotoIds", () => {
  it("keeps valid ids in order, drops junk and repeats", () => {
    expect(parsePhotoIds([id(2), "nope", id(1), id(2), 7, id(1).toUpperCase()])).toEqual([id(2), id(1)]);
  });
  it("caps at MAX_FORUM_IMAGES", () => {
    expect(parsePhotoIds(Array.from({ length: 20 }, (_, i) => id(i)))).toHaveLength(MAX_FORUM_IMAGES);
  });
});

describe("imageStatusFor (owner call: under 3 days waits for a moderator)", () => {
  const now = Date.parse("2026-12-08T12:00:00Z");
  it("holds a 2-day-old account's images", () => {
    expect(imageStatusFor("2026-12-06T13:00:00Z", false, now)).toBe("held");
  });
  it("publishes a 4-day-old account's images", () => {
    expect(imageStatusFor("2026-12-04T11:00:00Z", false, now)).toBe("active");
  });
  it("trusts moderators and leaders, and holds when the age is unknown", () => {
    expect(imageStatusFor("2026-12-08T11:00:00Z", true, now)).toBe("active");
    expect(imageStatusFor(null, false, now)).toBe("held");
  });
});

describe("groupForumImages", () => {
  it("groups the opening post and each reply by position, and skips removed ones", () => {
    const g = groupForumImages([
      { photo_id: "b", post_id: null, position: 1, status: "active" },
      { photo_id: "a", post_id: null, position: 0, status: "held" },
      { photo_id: "c", post_id: "p1", position: 0, status: "removed" },
      { photo_id: "d", post_id: "p1", position: 1, status: "active" },
    ]);
    expect(g.thread).toEqual([{ photoId: "a", status: "held" }, { photoId: "b", status: "active" }]);
    expect(g.p1).toEqual([{ photoId: "d", status: "active" }]);
  });
});

describe("drafts", () => {
  it("keys one draft per forum and per thread (and per nested reply)", () => {
    expect(draftKey("new", "TX")).toBe("ik:forum-draft:new:TX");
    expect(draftKey("reply", "t1")).toBe("ik:forum-draft:reply:t1");
    expect(draftKey("reply", "t1", "p9")).toBe("ik:forum-draft:reply:t1:p9");
  });
  it("reads a saved draft back and sanitises it", () => {
    const d = readDraft(JSON.stringify({ title: "How to batch", body: "Step 1", photoIds: [id(1), "bad"], savedAt: "x" }));
    expect(d).toEqual({ title: "How to batch", body: "Step 1", photoIds: [id(1)], savedAt: "x" });
  });
  it("treats junk or empty storage as no draft", () => {
    expect(readDraft(null)).toBeNull();
    expect(readDraft("{oops")).toBeNull();
    expect(readDraft(JSON.stringify({ title: " ", body: "", photoIds: [] }))).toBeNull();
    expect(isDraftEmpty({ title: "", body: "  ", photoIds: [] })).toBe(true);
  });
});

describe("migration 0349 guards", () => {
  const sql = readFileSync("supabase/migrations/0349_forum_post_images.sql", "utf8");
  it("serves a forum image only while attached, active, by its owner, on a readable post", () => {
    const branch = sql.slice(sql.indexOf("m.kind = 'forum' and exists"));
    for (const must of ["i.author_id = m.owner_id", "i.status = 'active'", "t.moderation_status = 'approved'", "p.deleted_at is null"]) {
      expect(branch).toContain(must);
    }
  });
  it("keeps forum images out of the album and indexes every profile FK", () => {
    expect(sql).toMatch(/kind not in \('wall', 'group', 'forum'\)\s*\n\s*and \(m\.owner_id = auth\.uid\(\)/);
    expect(sql).toContain("forum_post_images_author_idx");
    expect(sql).toContain("forum_post_images_reviewer_idx");
    expect(sql).toContain("grant select on public.forum_post_images to anon, authenticated");
  });
});
