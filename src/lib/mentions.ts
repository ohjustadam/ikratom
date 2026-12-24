/**
 * Tags: one shared parser for every text box where members write to each other
 * (the Lounge, group chat, forum posts and group posts). Four things count:
 *
 *   @paul_e            a member, by username
 *   @group/ok-crew     a group, by the last part of its web address. The slash
 *                      can't appear in a username, so the two never clash.
 *   @everyone @leaders @admins
 *                      a crowd. Only the owner's posts give these a meaning
 *                      (src/modules/tags/notify.ts checks); for anyone else
 *                      they are ordinary words.
 *   https://www.ikratom.org/forum/OK/<id>
 *                      a forum post. It shows as a small card.
 *
 * A tag starts the text or follows a space or punctuation (so emails like
 * a@b.com never match), and nothing inside a web address counts (tiktok.com/@x
 * is a link, not a member). Names are matched case-insensitively and returned
 * lowercased, de-duplicated, in order.
 *
 * Pure functions: no database, safe in the browser and on the server.
 */

export const MAX_MENTIONS_PER_MESSAGE = 3;
/** Forum and group posts are longer, so they hold more names than a chat line. */
export const MAX_MENTIONS_PER_POST = 10;
export const MAX_GROUP_TAGS = 3;
export const MAX_FORUM_LINKS = 3;

export const TAG_WORDS = ["everyone", "leaders", "admins"] as const;
export type TagWord = (typeof TAG_WORDS)[number];

/** Usernames the tag parser gives a meaning of its own. The database refuses them too (0372). */
export const TAG_RESERVED_USERNAMES: ReadonlySet<string> = new Set([...TAG_WORDS, "group"]);

export function isTagWord(name: string): name is TagWord {
  return (TAG_WORDS as readonly string[]).includes(name);
}

export type ForumRef = { state: string; threadId: string; postId: string | null };

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
// Order matters: a web address is swallowed whole before anything in it can
// look like a tag, and @group/slug is tried before @group.
const TOKEN_RE = new RegExp(
  "((?<![\\w@.-])(?:https?://|www\\.|ikratom\\.org/)[^\\s<>\"]+)" +
    "|(?<![\\w@./])@group/([a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)(?![\\w])" +
    "|(?<![\\w@.]|\\w/)@([a-z0-9_]{2,30})(?![\\w])",
  "gi",
);
const FORUM_LINK_RE = new RegExp(
  `^(?:https?://)?(?:www\\.)?ikratom\\.org/forum/([a-z]{2}|national)/(${UUID})(?![0-9a-f-])(?:[^#]*#post-(${UUID}))?`,
  "i",
);

/** The forum post a link points at, or null for any other link. */
export function parseForumLink(url: string): ForumRef | null {
  const m = FORUM_LINK_RE.exec(url ?? "");
  if (!m) return null;
  // A thread with no state lives at /forum/national/<id>.
  return { state: m[1].length === 2 ? m[1].toUpperCase() : "national", threadId: m[2].toLowerCase(), postId: m[3]?.toLowerCase() ?? null };
}

export function forumRefPath(ref: ForumRef): string {
  return `/forum/${ref.state}/${ref.threadId}${ref.postId ? `#post-${ref.postId}` : ""}`;
}

/** The link the "#" list puts in the text. Always the public address, so it still works when it is copied out. */
export function forumRefUrl(ref: ForumRef): string {
  return `https://www.ikratom.org${forumRefPath(ref)}`;
}

export type TagPart = {
  text: string;
  /** A member's username. */
  mention?: string;
  /** A group's slug. */
  group?: string;
  /** A forum post. */
  forum?: ForumRef;
};

/**
 * Split text into plain runs and tag runs, for showing it on the page. Every
 * character is kept. The crowd words stay plain on purpose: they mean something
 * only in the owner's posts, and marking those would point at who the owner is.
 */
export function splitMentions(text: string): TagPart[] {
  const parts: TagPart[] = [];
  const src = text ?? "";
  let last = 0;
  const push = (at: number, part: TagPart) => {
    if (at > last) parts.push({ text: src.slice(last, at) });
    parts.push(part);
    last = at + part.text.length;
  };
  for (const m of src.matchAll(TOKEN_RE)) {
    const at = m.index ?? 0;
    if (m[1]) {
      const forum = parseForumLink(m[1]);
      if (!forum) continue;
      // "(see https://…)." must not pull the closing bracket into the link.
      push(at, { text: FORUM_LINK_RE.exec(m[1])![0], forum });
    } else if (m[2]) {
      push(at, { text: m[0], group: m[2].toLowerCase() });
    } else {
      const handle = m[3].toLowerCase();
      if (!TAG_RESERVED_USERNAMES.has(handle)) push(at, { text: m[0], mention: handle });
    }
  }
  if (last < src.length) parts.push({ text: src.slice(last) });
  return parts;
}

export type Tags = { handles: string[]; words: TagWord[]; groups: string[]; forum: ForumRef[] };

/** Every tag in the text, each once, in the order they appear. No caps: callers slice. */
export function parseTags(text: string): Tags {
  const out: Tags = { handles: [], words: [], groups: [], forum: [] };
  for (const m of (text ?? "").matchAll(TOKEN_RE)) {
    if (m[1]) {
      const ref = parseForumLink(m[1]);
      if (ref && !out.forum.some((f) => forumRefPath(f) === forumRefPath(ref))) out.forum.push(ref);
    } else if (m[2]) {
      const slug = m[2].toLowerCase();
      if (!out.groups.includes(slug)) out.groups.push(slug);
    } else {
      const name = m[3].toLowerCase();
      if (isTagWord(name)) {
        if (!out.words.includes(name)) out.words.push(name);
      } else if (!TAG_RESERVED_USERNAMES.has(name) && !out.handles.includes(name)) {
        out.handles.push(name);
      }
    }
  }
  return out;
}

/** The tags in `next` that were not in `before`: what an edit added. */
export function addedTags(before: string, next: string): Tags {
  const a = parseTags(before);
  const b = parseTags(next);
  const had = new Set(a.forum.map(forumRefPath));
  return {
    handles: b.handles.filter((h) => !a.handles.includes(h)),
    words: b.words.filter((w) => !a.words.includes(w)),
    groups: b.groups.filter((g) => !a.groups.includes(g)),
    forum: b.forum.filter((f) => !had.has(forumRefPath(f))),
  };
}

export function hasTags(t: Tags): boolean {
  return t.handles.length + t.words.length + t.groups.length + t.forum.length > 0;
}

export function extractMentions(text: string, max = MAX_MENTIONS_PER_MESSAGE): string[] {
  return parseTags(text).handles.slice(0, max);
}

/**
 * The @word being typed at the caret, for autocomplete. Returns the partial
 * handle (without @) and where it starts, or null when the caret isn't in one.
 */
export function mentionAtCaret(text: string, caret: number): { query: string; start: number } | null {
  const before = text.slice(0, caret);
  const m = before.match(/(^|[\s(])@([a-z0-9_]{0,30})$/i);
  if (!m) return null;
  return { query: m[2].toLowerCase(), start: caret - m[2].length - 1 };
}

export type TagAtCaret = { kind: "member" | "group" | "forum"; query: string; start: number };

/**
 * Whatever tag is being typed at the caret: "@pa" (a member or a group),
 * "@group/ok" (a group), or "#kava bill" (a forum post by its title). "# Title"
 * with a space is a heading, not a search.
 */
export function tagAtCaret(text: string, caret: number): TagAtCaret | null {
  const member = mentionAtCaret(text, caret);
  if (member) return { kind: "member", ...member };
  const before = text.slice(0, caret);
  const group = before.match(/(^|[\s(])@group\/([a-z0-9-]{0,64})$/i);
  if (group) return { kind: "group", query: group[2].toLowerCase(), start: caret - group[2].length - 7 };
  const forum = before.match(/(^|[\s(])#([a-z0-9][^\n#]{1,48})$/i);
  if (forum && /[a-z]{2}/i.test(forum[2]) && forum[2].trim().split(/\s+/).length <= 5) {
    return { kind: "forum", query: forum[2].trim(), start: caret - forum[2].length - 1 };
  }
  return null;
}

/** Put `insert` where the partial tag at `start` is, plus one space. */
export function completeTag(text: string, start: number, caret: number, insert: string): string {
  return `${text.slice(0, start)}${insert} ${text.slice(caret).replace(/^\s+/, "")}`;
}

/** Replace the @partial at `start` with the full handle plus a trailing space. */
export function completeMention(text: string, start: number, caret: number, handle: string): string {
  return completeTag(text, start, caret, `@${handle}`);
}

/** Swap one tagged name for another everywhere it is tagged ("did you mean @…?"). */
export function replaceHandle(text: string, from: string, to: string): string {
  let out = "";
  let last = 0;
  for (const m of text.matchAll(TOKEN_RE)) {
    if (m[3]?.toLowerCase() !== from.toLowerCase()) continue;
    out += `${text.slice(last, m.index)}@${to}`;
    last = (m.index ?? 0) + m[0].length;
  }
  return out + text.slice(last);
}

/** How many single-letter changes turn `a` into `b`. */
export function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

/**
 * The name in `candidates` the writer most likely meant, or null. One letter
 * off, two in a long name, or a name that starts with what they typed. Only
 * ever given people the writer can already see.
 */
export function closestHandle(name: string, candidates: string[]): string | null {
  const typed = name.toLowerCase();
  const reach = typed.length >= 8 ? 2 : 1;
  let best: { handle: string; score: number } | null = null;
  for (const c of candidates) {
    const handle = c.toLowerCase();
    if (handle === typed) return handle;
    const d = editDistance(typed, handle);
    const score = d <= reach ? d : typed.length >= 3 && handle.startsWith(typed) ? 3 : Infinity;
    if (score < Infinity && (!best || score < best.score)) best = { handle, score };
  }
  return best?.handle ?? null;
}
