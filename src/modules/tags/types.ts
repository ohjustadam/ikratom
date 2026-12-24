import type { TagWord } from "@/lib/mentions";

/** Where a text box sits. Decides who can be suggested, and who a tag may reach. */
export type TagPlace =
  | { kind: "lounge" }
  | { kind: "forum" }
  /** `chat` = the group's live chat, which holds fewer names than a post. */
  | { kind: "group"; slug: string; chat?: boolean };

/** What the member should know before the post goes out. Empty lists = nothing to say. */
export type TagCheck = {
  /** Tagged names that will alert nobody. `closest` = the name they most likely meant. */
  unknown: { name: string; closest: string | null }[];
  /** The owner's crowd words, with how many people each one alerts. */
  crowds: { word: TagWord; people: number; who: string }[];
  /** Group tags that will alert nobody, or can't be used here. */
  groups: { slug: string; name: string | null; state: "used" | "unknown" | "private" }[];
  /** Set when more names are tagged than get an alert. */
  overLimit: number | null;
};

export type TagContext = {
  /** The crowd words this member may use: all three for the owner, none for anyone else. */
  words: TagWord[];
  /** The member's own groups that may be tagged here. */
  groups: { slug: string; name: string }[];
  /** In a group: its members' usernames. Elsewhere empty; the box offers people already on the page. */
  people: string[];
};

export const EMPTY_CHECK: TagCheck = { unknown: [], crowds: [], groups: [], overLimit: null };
export const EMPTY_CONTEXT: TagContext = { words: [], groups: [], people: [] };

/** True when there is something to show before posting. */
export function needsAnswer(c: TagCheck): boolean {
  return c.unknown.length > 0 || c.crowds.length > 0 || c.groups.length > 0 || c.overLimit !== null;
}
