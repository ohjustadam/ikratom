/**
 * The plain letter behind "Draft my response" on an alert page: what a member
 * gets when their profile has nothing for the AI to work with, or when its
 * draft is refused.
 *
 * Neutral, like the letter to a single official (owner, 2026-12-21 and
 * 2026-12-22). It uses the same which-products paragraph as the campaign
 * letters and takes a side on leaf, extracts or 7-OH only when the member's own
 * profile does (product-position.ts). It used to open with "Opposition:" on
 * every alert, including news that proposed nothing, and argue for the leaf and
 * against 7-OH for everyone.
 *
 * It says nothing about the member beyond their name, where they live and, when
 * the AI's draft was refused, a sentence or two they wrote (letter-repair.ts).
 */
import { LETTER_SCOPE } from "../../../scripts/lib/letter-scope.mjs";
import { productPosition, type ProductPrefs } from "../compose/product-position";

export type AlertTone = "formal" | "personal" | "urgent";

type LetterKind = keyof typeof LETTER_SCOPE;

const KIND: Record<string, LetterKind> = {
  fda_action: "enforcement", dea_action: "enforcement", ag_action: "enforcement", ag_enforcement: "enforcement",
  bop_hearing: "rule", rule_filed: "rule",
  city_event: "ordinance", city_ordinance: "ordinance",
};

const ASK: Record<LetterKind, string> = {
  policy: "please make sure any measure on this says which products it covers, shows the evidence behind it, and gets public comment and a recorded vote.",
  ordinance: "please make sure any local measure says which products it covers, shows the evidence behind it, and gets public comment and a recorded vote.",
  enforcement: "please say exactly which products this covers, share the evidence behind it, and explain how it was decided.",
  rule: "please say exactly which products any rule covers, share the evidence behind it, and give the public time to comment before it is final.",
};

const OPENER: Record<AlertTone, string> = {
  personal: "I'm writing about",
  formal: "I am submitting this comment on",
  urgent: "I'm writing with some urgency about",
};

/** Alert titles from our own watchers start with a siren and the state, twice. */
export function alertTopic(title: string): string {
  return title.replace(/^🚨\s*(?:[A-Z]{2} · )?/u, "").trim();
}

export function buildAlertLetter(
  alert: { title: string; kind?: string | null },
  sender: { full_name?: string | null; state?: string | null; city?: string | null } & ProductPrefs,
  tone: AlertTone,
  words = "",
): { subject: string; body: string } {
  const kind = KIND[alert.kind ?? ""] ?? "policy";
  const topic = alertTopic(alert.title);
  const name = (sender.full_name ?? "").trim() || "A concerned advocate";
  const where = [sender.city, sender.state].filter(Boolean).join(", ");
  const position = productPosition(sender);

  const body = `To whom it may concern,

${OPENER[tone] ?? OPENER.personal} "${topic}".${where ? ` I live in ${where}.` : ""}${words ? `\n\n${words}` : ""}

${LETTER_SCOPE[kind]}${position ? `\n\n${position}` : ""}

My ask: ${ASK[kind]}

Thank you for your time and consideration.

${name}${where ? `\n${where}` : ""}`;

  return { subject: `Comment on: ${topic}`.slice(0, 200), body };
}
