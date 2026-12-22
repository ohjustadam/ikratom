/**
 * Pre-written letter templates with {{placeholders}} (owner ask 2026-10-03:
 * "pre-author templates, plug in information, prompt to fill in anything
 * missing so the letter is complete").
 *
 * Rules every template follows (same as the AI drafter's system prompt): the
 * leaf and concentrated 7-OH are named as different products, and no template
 * says which should be allowed or restricted. That is {{my_position}}, filled
 * from the member's own profile and empty when they have no preference (owner,
 * 2026-12-22). No medical claims; one specific ask; respectful; nonpartisan;
 * never a street address. Placeholders the platform knows are filled
 * automatically; the rest are asked for before the letter can be sent.
 */
import { LETTER_SCOPE } from "../../../scripts/lib/letter-scope.mjs";

export type LetterTemplate = {
  id: string;
  label: string;
  /** Which composer contexts offer it. */
  for: Array<"local" | "bill" | "legislator">;
  subject: string;
  body: string;
};

/** Friendly prompts for placeholders the sender must supply themselves. */
export const PLACEHOLDER_PROMPTS: Record<string, { label: string; hint: string; optional?: boolean }> = {
  my_name: { label: "Your name", hint: "How you sign the letter" },
  my_city: { label: "Your city", hint: "Officials weigh local voices most" },
  my_state: { label: "Your state", hint: "Two letters, e.g. NY" },
  my_story: { label: "Why kratom matters to you", hint: "One or two sentences in your own words. This is what officials remember.", optional: true },
  my_position: { label: "What you'd like on leaf, extracts or 7-OH", hint: "Comes from your profile. Leave it empty and the letter takes no side.", optional: true },
  body_name: { label: "The body voting", hint: "e.g. Town Board, City Council" },
  locality: { label: "Town or county", hint: "e.g. Clifton Park, NY" },
  meeting_date: { label: "Meeting date", hint: "e.g. October 6" },
  bill_number: { label: "Bill number", hint: "e.g. HB 1649" },
  official_greeting: { label: "Who you are writing to", hint: "e.g. Members of the Town Board" },
};

export const LETTER_TEMPLATES: LetterTemplate[] = [
  {
    id: "hearing_regulate_not_ban",
    label: "Hearing: regulate, don't ban",
    for: ["local"],
    subject: "Kratom item at the {{meeting_date}} {{body_name}} meeting",
    body:
`Dear {{official_greeting}},

I'm writing about the kratom item on the {{body_name}}'s {{meeting_date}} agenda. I'm {{my_name}} from {{my_city}}, {{my_state}}.

{{my_story}}

${LETTER_SCOPE.ordinance}

{{my_position}}

A ban pushes adults toward sellers nobody checks. Clear rules do the opposite: an age limit, accurate labels, and lab testing.

Will you choose rules that say which products they cover, instead of a ban?

Sincerely,
{{my_name}}
{{my_city}}, {{my_state}}`,
  },
  {
    id: "hearing_written_comment",
    label: "Written public comment for the record",
    for: ["local"],
    subject: "Written public comment: kratom item, {{meeting_date}}",
    body:
`To the {{body_name}}:

Please enter this comment into the record for the {{meeting_date}} meeting.

My name is {{my_name}}, of {{my_city}}, {{my_state}}. {{my_story}}

${LETTER_SCOPE.ordinance}

{{my_position}}

I ask the {{body_name}} to say which products any measure covers and to show the evidence behind it. If there is a safety problem to solve, please start with an age limit, accurate labels, and lab testing.

Thank you for your time and consideration.

{{my_name}}
{{my_city}}, {{my_state}}`,
  },
  {
    id: "kcpa_support",
    label: "Support a Kratom Consumer Protection Act",
    for: ["bill", "legislator"],
    subject: "Please support kratom consumer protections{{bill_suffix}}",
    body:
`Dear {{official_greeting}},

I'm {{my_name}}, writing from {{my_city}}, {{my_state}}.

{{my_story}}

${LETTER_SCOPE.policy}

A Kratom Consumer Protection Act spells out what may be sold, and sets an age limit, accurate labels, and lab testing. It protects consumers without pushing them toward sellers nobody checks.

{{my_position}}

Will you support these protections{{bill_suffix}}?

Sincerely,
{{my_name}}
{{my_city}}, {{my_state}}`,
  },
  {
    id: "request_meeting",
    label: "Request a short meeting",
    for: ["local", "bill", "legislator"],
    subject: "Request: 15 minutes to discuss kratom policy",
    body:
`Dear {{official_greeting}},

My name is {{my_name}}, from {{my_city}}, {{my_state}}. {{my_story}}

I'd value 15 minutes, in person or by phone, to share how kratom policy affects people here, and why a law should say whether it means the leaf, concentrated 7-OH, or both.

{{my_position}}

Would you or your staff have time in the next few weeks?

Thank you,
{{my_name}}
{{my_city}}, {{my_state}}`,
  },
  {
    id: "thank_you",
    label: "Thank you for your position",
    for: ["local", "bill", "legislator"],
    subject: "Thank you for your stand on kratom",
    body:
`Dear {{official_greeting}},

Thank you for your position on kratom. I'm {{my_name}} from {{my_city}}, {{my_state}}, and it matters to me and to many people here. {{my_story}}

I'll keep following this issue. The kratom leaf and concentrated 7-OH are different products, and I hope the law keeps saying clearly which one it means.

With thanks,
{{my_name}}
{{my_city}}, {{my_state}}`,
  },
];

const RX = /\{\{([a-z_]+)\}\}/g;

/** Placeholders a text uses, in order of first appearance. */
export function placeholdersIn(...texts: string[]): string[] {
  const seen: string[] = [];
  for (const t of texts) for (const m of t.matchAll(RX)) if (!seen.includes(m[1])) seen.push(m[1]);
  return seen;
}

/** Required placeholders that still have no value (optional ones never block). */
export function missingRequired(names: string[], values: Record<string, string | null | undefined>): string[] {
  return names.filter((n) => !(values[n] ?? "").trim() && !PLACEHOLDER_PROMPTS[n]?.optional);
}

/**
 * Banned-state safe mode: the same template without the sender's home. Blanking
 * the values isn't enough, because the form would then ask for the city.
 */
export function withoutHome(text: string): string {
  const place = String.raw`(?:\{\{my_city\}\}(?:,? *\{\{my_state\}\})?|\{\{my_state\}\})`;
  return text
    .replace(new RegExp(String.raw`^[ \t]*${place}[ \t]*(?:\n|$)`, "gm"), "")
    .replace(new RegExp(String.raw`\bas an? ${place} resident\b`, "gi"), (m) => `${m[0]}s an advocate`)
    .replace(new RegExp(String.raw`\bI live in ${place}`, "gi"), "I follow kratom policy")
    .replace(new RegExp(String.raw`,? (?:writing from|who lives in|living in|from|in|of) ${place}`, "gi"), "")
    .replace(new RegExp(String.raw`,? ?${place}`, "g"), "")
    .trimEnd();
}

/** Fill placeholders; an empty optional one collapses with its blank line. */
export function fillTemplate(text: string, values: Record<string, string | null | undefined>): string {
  return text
    .replace(RX, (_, k: string) => (values[k] ?? "").trim())
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

/**
 * A group's own template (migration 0293): fill what we know about the sender
 * and the official, collapse an empty optional line, and leave a visible ___
 * for anything else, so the member sees what to fill in before sending.
 */
export function fillGroupTemplate(text: string, values: Record<string, string | null | undefined>): string {
  const marked = text.replace(RX, (m, k: string) => (values[k] ?? "").trim() || (PLACEHOLDER_PROMPTS[k]?.optional ? m : "___"));
  return fillTemplate(marked, values);
}

export function templatesFor(kind: "local" | "bill" | "legislator"): LetterTemplate[] {
  return LETTER_TEMPLATES.filter((t) => t.for.includes(kind));
}
