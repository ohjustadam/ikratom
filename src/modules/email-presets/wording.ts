import { officialGreeting, type OfficialLite } from "@/modules/compose/default-letter";
import { renderTemplate, unfilledPlaceholders, type TemplateVars } from "@/modules/campaigns/templates";

/**
 * A member's saved wording, put into a letter (PJ, 2026-12-19: "can't figure out
 * what this does or where it applies"; until then the only way to use one was to
 * copy it by hand). Client-safe, no server imports.
 */
export type SavedWording = { id: string; name: string; text: string };

/** What one saved entry puts in the letter: the words, then its sign-off. */
export function wordingText(p: { body: string; signature: string | null }): string {
  return p.signature?.trim() ? `${p.body.trim()}\n\n${p.signature.trim()}` : p.body.trim();
}

const SIGN_OFF = /^(?:sincerely|respectfully(?: yours| submitted)?|thank you(?: for .{0,60})?|thanks|(?:best|kind|warm) regards|regards|best|yours truly)[,.!]?$/i;

/** Add words to a letter: above the sign-off when there is one, otherwise at the end. */
export function addToLetter(letter: string, text: string): string {
  const body = letter.replace(/\s+$/, "");
  if (!body.trim()) return text;
  const lines = body.split("\n");
  // Only near the end, so a "Thank you." halfway up is not taken for the sign-off.
  let at = -1;
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 8); i--) if (SIGN_OFF.test(lines[i].trim())) at = i;
  if (at < 0) return `${body}\n\n${text}`;
  const before = lines.slice(0, at).join("\n").replace(/\s+$/, "");
  return `${before ? `${before}\n\n` : ""}${text}\n\n${lines.slice(at).join("\n")}`;
}

/** Fill the official's name in, for a composer that writes to one known person. */
export function fillForOfficial(text: string, o: OfficialLite): string {
  const greeting = officialGreeting(o); // "Governor Landry", or the full name
  const cut = greeting.lastIndexOf(" ");
  return renderTemplate(text, {
    recipient_title: cut > 0 ? greeting.slice(0, cut) : "",
    recipient_last_name: cut > 0 ? greeting.slice(cut + 1) : greeting,
    legislator_name: o.full_name,
    legislator_role: o.title ?? "",
  });
}

/** The same for one letter to a whole group ("Members of the Town Board"). */
export function fillForGroup(text: string, greeting: string): string {
  const all: Partial<TemplateVars> = { recipient_title: greeting, recipient_last_name: "", legislator_name: greeting, legislator_role: "" };
  return renderTemplate(text, all);
}

/** "{{my_dog}}": fields nobody can fill in, to fix before sending. */
export const leftoverFields = (text: string): string[] => unfilledPlaceholders(text).map((f) => `{{${f}}}`);
