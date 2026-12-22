/**
 * Deterministic constituent letter — the compose modal's instant prefill AND
 * the fallback when the free-tier AI router is exhausted. Every email surface
 * (briefing, bill pages, directories, dashboard) prefills from here so the
 * baseline experience is identical platform-wide.
 *
 * Content rules:
 *  - Neutral on products (owner, 2026-12-21). It uses the same which-products
 *    paragraph as the campaign letters, and takes a side on leaf, extracts or
 *    7-OH only when the member's own profile does (product-position.ts).
 *  - One concrete ask, no medical claims, respectful tone.
 *  - PRIVACY: signature is name + city/state only. Street and ZIP never
 *    enter an email body (profiles.street exists solely for district
 *    matching — see templates.ts).
 */
import { LETTER_SCOPE } from "../../../scripts/lib/letter-scope.mjs";
import { productPosition, type ProductPrefs } from "./product-position";

export type OfficialLite = {
  full_name: string;
  role?: string | null;
  title?: string | null; // 'Mayor' | 'Council Member, District 4' (local officials)
  state?: string | null;
};

export type LetterContext = {
  kind: "legislator" | "bill" | "stakeholder" | "local";
  billNumber?: string | null;
  billTitle?: string | null;
  committeeName?: string | null;
  /** Posture toward the bill — shapes the ask sentence. */
  stance?: "oppose" | "support" | "improve" | "neutral" | null;
  /** Extra recipient-specific instruction (e.g. a chair's scheduling ask). */
  ask?: string | null;
};

export type SenderLite = {
  fullName?: string | null;
  city?: string | null;
  state?: string | null;
} & ProductPrefs;

/**
 * Bill-cluster posture → the composer's stance hint. Lives here (a pure,
 * server+client-safe module) rather than in a "use client" component so the
 * Operation server page can read it without dotting into a client export
 * (which throws under React Server Components).
 */
export const POSTURE_STANCE: Record<string, LetterContext["stance"]> = {
  restrictive: "oppose",
  protective: "support",
  regulatory: "improve",
  mixed: "neutral",
};

/** 'Governor Landry', 'Sen. Smith', 'Rep. Jones', 'Mayor Adams', or the raw name. */
export function officialGreeting(o: OfficialLite): string {
  const last = lastName(o.full_name);
  const prefix = ROLE_GREETING[o.role ?? ""] ?? titlePrefix(o.title);
  return prefix ? `${prefix} ${last}` : o.full_name;
}

const ROLE_GREETING: Record<string, string> = {
  us_senate: "Senator",
  us_house: "Rep.",
  state_senate: "Senator",
  state_house: "Rep.",
  governor: "Governor",
  lt_governor: "Lt. Governor",
  attorney_general: "Attorney General",
  secretary_of_state: "Secretary",
  mayor: "Mayor",
};

function titlePrefix(title?: string | null): string {
  if (!title) return "";
  // 'Council Member, District 4' → 'Council Member'
  return title.split(",")[0].trim();
}

function lastName(fullName: string): string {
  const cleaned = fullName.replace(/,?\s+(Jr\.?|Sr\.?|II|III|IV)$/i, "").trim();
  const parts = cleaned.split(/\s+/);
  return parts[parts.length - 1] || fullName;
}

/**
 * Build the default subject + body. Deterministic — no AI, works signed-out
 * (falls back to 'A concerned advocate' and omits the locality line).
 */
export function buildDefaultLetter(input: {
  official: OfficialLite;
  context?: LetterContext | null;
  sender: SenderLite;
  /** The member's own sentence or two (letter-repair.ts), when the AI couldn't write it for them. */
  words?: string;
}): { subject: string; body: string } {
  const { official, sender } = input;
  const ctx = input.context ?? { kind: "legislator" as const };
  const greeting = officialGreeting(official);

  // Honest constituency line — only claim "constituent" when states match.
  const sameState =
    !!sender.state && !!official.state && sender.state === official.state;
  const where = [sender.city, sender.state].filter(Boolean).join(", ");
  const from = where ? ` from ${where}` : "";
  const bill = ctx.kind === "bill" && ctx.billNumber ? ctx.billNumber : null;
  const topic = bill
    ? `${bill}${ctx.billTitle ? ` (${truncate(ctx.billTitle, 90)})` : ""}`
    : "kratom policy";
  const intro = `I'm writing as ${sameState ? "your constituent" : "a kratom advocate"}${from} about ${topic}.`;

  const scope = ctx.kind === "local" ? LETTER_SCOPE.ordinance : LETTER_SCOPE.policy;
  const position = productPosition(sender);

  // The ask follows what the member chose to do about the bill. It never picks
  // between products: that is the position line's job, and only if they have one.
  const billRef = ctx.billNumber ?? "this measure";
  const askLine =
    ctx.stance === "oppose"
      ? `My ask: please oppose ${billRef}. If there is a safety problem to solve, please start with rules that say which products they cover and show the evidence behind them.`
      : ctx.stance === "support"
        ? `My ask: please support ${billRef}. Clear rules, backed by evidence, are better for everyone than guesswork.`
        : ctx.stance === "improve"
          ? `My ask: as ${billRef} moves, please make sure it says exactly which products it covers and shows the evidence behind each new requirement.`
          : `My ask: ${bill ? `as you consider ${bill}` : "if a measure affecting kratom reaches you"}, will you commit to making sure it says which products it covers, shows the evidence behind it, and gets public comment and a recorded vote?`;
  const askExtra = ctx.ask ? `\n\n${ctx.ask.trim()}` : "";

  const subject = bill
    ? ctx.stance === "oppose"
      ? `Please oppose ${bill} (kratom)`
      : ctx.stance === "support"
        ? `Please support ${bill} (kratom)`
        : `Comments on ${bill} (kratom)`
    : `Question about kratom policy${official.state ? ` in ${official.state}` : ""}`;

  const name = (sender.fullName ?? "").trim() || "A concerned advocate";

  const body = `Dear ${greeting},

${intro}${input.words ? `\n\n${input.words}` : ""}

${scope}${position ? `\n\n${position}` : ""}

${askLine}${askExtra}

I'd welcome even a brief reply on where you stand.

Thank you for your time and your service.

Sincerely,
${name}${where ? `\n${where}` : ""}`;

  return { subject, body: body.slice(0, 4000) };
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
