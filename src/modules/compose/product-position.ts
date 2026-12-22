/**
 * What a member's own profile says about leaf, extracts and 7-OH, in a
 * sentence or two for their letters. Nothing on the profile means nothing in
 * the letter: it stays neutral (owner, 2026-12-21).
 *
 * It says what the member wants, never what they use, so a letter to an
 * official can't disclose that by accident.
 */

export const KRATOM_FOCUS = ["leaf", "extract", "seven_oh"] as const;
export type KratomFocus = (typeof KRATOM_FOCUS)[number];

export function isKratomFocus(v: unknown): v is KratomFocus {
  return (KRATOM_FOCUS as readonly unknown[]).includes(v);
}

export type ProductPrefs = {
  /** profiles.seven_oh_stance: 'pro' | 'anti' | 'neutral' | null */
  sevenOhStance?: string | null;
  /** profiles.kratom_focus: 'leaf' | 'extract' | 'seven_oh' | null */
  kratomFocus?: string | null;
};

export function productPosition({ sevenOhStance, kratomFocus }: ProductPrefs = {}): string | null {
  const lines: string[] = [];
  if (kratomFocus === "leaf") {
    lines.push("Plain kratom leaf matters most to me, and I'd like adults to still be able to buy it.");
  }
  if (kratomFocus === "extract") {
    lines.push("Extracts made from the kratom leaf matter most to me, and I'd like adults to still be able to buy them, honestly labeled.");
  }
  // The direct answer about 7-OH wins over "7-OH matters most to me".
  const sevenOh = sevenOhStance || (kratomFocus === "seven_oh" ? "pro" : null);
  if (sevenOh === "pro") {
    lines.push("I'd like 7-OH products to stay available to adults, with sensible rules.");
  }
  if (sevenOh === "anti") {
    const spare = kratomFocus === "extract" ? "the plain leaf or extracts made from it" : "the plain leaf";
    lines.push(`I support restricting concentrated 7-OH products. Please make sure those limits don't reach ${spare}.`);
  }
  return lines.length ? lines.join(" ") : null;
}
