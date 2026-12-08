import { isNewForumAccount } from "@/lib/forum-permissions";

/**
 * Forum images + drafts (PJ round 5 bug 10 + idea 4, migration 0349). The pure
 * rules, shared by the server action, the composer and the tests.
 */

/** Images per thread or reply. A tutorial needs several; a wall of them is spam. */
export const MAX_FORUM_IMAGES = 6;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The photo ids a form sent: valid ids only, no repeats, at most MAX_FORUM_IMAGES, order kept. */
export function parsePhotoIds(values: unknown[]): string[] {
  const out: string[] = [];
  for (const v of values) {
    if (typeof v !== "string" || !UUID_RE.test(v)) continue;
    const id = v.toLowerCase();
    if (!out.includes(id)) out.push(id);
    if (out.length === MAX_FORUM_IMAGES) break;
  }
  return out;
}

/**
 * Owner call 2026-12-06: accounts older than three days post images straight
 * away; a newer account's images wait for a moderator. Moderators and advocate
 * leaders are trusted like the rest of the forum's spam rules trust them.
 */
export function imageStatusFor(createdAt: string | null | undefined, isPrivileged: boolean, now = Date.now()): "active" | "held" {
  if (isPrivileged) return "active";
  // No created_at at all is treated as new: the hold is the safe side.
  if (!createdAt) return "held";
  return isNewForumAccount(createdAt, now) ? "held" : "active";
}

export type ForumImageRef = { photoId: string; status: "active" | "held" | "removed" };

/** Rows from forum_post_images, grouped as "thread" (the opening post) or a reply's id. */
export function groupForumImages(
  rows: { photo_id: string; post_id: string | null; position: number; status: string }[],
): Record<string, ForumImageRef[]> {
  const sorted = [...rows].sort((a, b) => a.position - b.position);
  const out: Record<string, ForumImageRef[]> = {};
  for (const r of sorted) {
    if (r.status === "removed") continue;
    const key = r.post_id ?? "thread";
    (out[key] ??= []).push({ photoId: r.photo_id, status: r.status === "held" ? "held" : "active" });
  }
  return out;
}

/* ── Drafts ────────────────────────────────────────────────────────────────
 * One saved draft per thread (a reply) or per forum (a new thread), kept on the
 * device in localStorage, so a long tutorial survives closing the tab. Images
 * in a draft are already uploaded and only their owner can open them until the
 * post goes up.
 */
export type ForumDraft = { title: string; body: string; photoIds: string[]; savedAt: string };

export function draftKey(kind: "new" | "reply", id: string, parentPostId?: string | null): string {
  return `ik:forum-draft:${kind}:${id}${parentPostId ? `:${parentPostId}` : ""}`;
}

export function readDraft(raw: string | null): ForumDraft | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as Partial<ForumDraft>;
    const title = typeof d.title === "string" ? d.title.slice(0, 200) : "";
    const body = typeof d.body === "string" ? d.body.slice(0, 20_000) : "";
    const photoIds = Array.isArray(d.photoIds) ? parsePhotoIds(d.photoIds) : [];
    if (!title.trim() && !body.trim() && photoIds.length === 0) return null;
    return { title, body, photoIds, savedAt: typeof d.savedAt === "string" ? d.savedAt : "" };
  } catch {
    return null;
  }
}

export function isDraftEmpty(d: Pick<ForumDraft, "title" | "body" | "photoIds">): boolean {
  return !d.title.trim() && !d.body.trim() && d.photoIds.length === 0;
}
