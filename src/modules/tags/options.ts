import type { TagAtCaret, TagWord } from "@/lib/mentions";
import type { TagContext } from "./types";

/** One line in the suggestion list. `insert` is what goes into the text. */
export type TagOption = { key: string; insert: string; label: string; hint?: string };

const WORD_HINT: Record<TagWord, { site: string; group: string }> = {
  everyone: { site: "every member", group: "everyone in this group" },
  leaders: { site: "the advocate leaders", group: "leaders in this group" },
  admins: { site: "the admins", group: "admins in this group" },
};

/** Names that start with the typed letters first, then names that contain them. */
function matchNames(names: string[], query: string, limit: number): string[] {
  const starts = names.filter((n) => n.startsWith(query));
  const holds = query.length >= 2 ? names.filter((n) => !n.startsWith(query) && n.includes(query)) : [];
  return [...starts, ...holds].slice(0, limit);
}

/** No list for a tag already typed out in full: Enter then sends, and nothing covers the page. */
export function unlessTyped(options: TagOption[], typed: string): TagOption[] {
  return options.length === 1 && options[0].insert === typed.toLowerCase() ? [] : options;
}

/**
 * What the list offers for the tag being typed. `people` is only ever names
 * already on the page, or a group's own members; nothing here searches.
 */
export function tagOptions(
  typing: TagAtCaret,
  people: string[],
  ctx: TagContext,
  inGroup: boolean,
): TagOption[] {
  const q = typing.query;
  const group = (g: { slug: string; name: string }): TagOption => ({
    key: `group:${g.slug}`, insert: `@group/${g.slug}`, label: g.name, hint: "alerts the whole group, once a day",
  });
  if (typing.kind === "group") {
    return ctx.groups.filter((g) => g.slug.includes(q) || g.name.toLowerCase().includes(q)).slice(0, 5).map(group);
  }
  if (typing.kind !== "member") return [];
  const names = matchNames([...new Set([...people, ...ctx.people])], q, 5)
    .map((h) => ({ key: `member:${h}`, insert: `@${h}`, label: `@${h}` }));
  const words = ctx.words.filter((w) => w.startsWith(q))
    .map((w) => ({ key: `word:${w}`, insert: `@${w}`, label: `@${w}`, hint: WORD_HINT[w][inGroup ? "group" : "site"] }));
  const groups = ctx.groups
    .filter((g) => q === "" || "group".startsWith(q) || g.slug.startsWith(q) || (q.length >= 2 && g.name.toLowerCase().includes(q)))
    .slice(0, 3).map(group);
  return [...names, ...words, ...groups];
}
