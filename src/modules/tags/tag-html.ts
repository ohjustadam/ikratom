import { splitMentions } from "@/lib/mentions";

const NAME = "font-semibold text-emerald-300";
/** Text inside these stays as it is: a link is already a link, and code is code. */
const LEAVE = new Set(["a", "code", "pre"]);

/**
 * Show the tags in a forum post. Takes the HTML our markdown renderer already
 * made safe (src/lib/markdown.ts) and touches only the text between its tags:
 * a member's name is highlighted, @group/slug becomes a link to the group. The
 * only things written into the page are names and slugs, which the tag parser
 * limits to letters, digits, _ and -, so nothing a member types can add markup.
 */
export function tagHtml(html: string): string {
  if (!html.includes("@")) return html;
  let depth = 0;
  return html.split(/(<[^>]*>)/).map((piece) => {
    const tag = /^<(\/?)([a-z][a-z0-9]*)/i.exec(piece);
    if (tag) {
      if (LEAVE.has(tag[2].toLowerCase())) depth = Math.max(0, depth + (tag[1] ? -1 : 1));
      return piece;
    }
    if (depth > 0 || !piece.includes("@")) return piece;
    return splitMentions(piece).map((p) => {
      if (p.mention) return `<span class="${NAME}">${p.text}</span>`;
      if (p.group) return `<a href="/coalitions/${p.group}" class="${NAME} underline decoration-dotted">${p.text}</a>`;
      return p.text;
    }).join("");
  }).join("");
}
