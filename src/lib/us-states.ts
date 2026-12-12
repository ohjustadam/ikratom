import { US_STATE_CODES } from "./state-names";

/** The 50 states + DC, as stored in profiles.state. */
export { US_STATE_CODES };

/** The form value for "Prefer not to say". Never a valid state code. */
export const PREFER_NOT_TO_SAY = "NONE";

/**
 * Parse an answer to "which state?". Returns the state to store (NULL for
 * "prefer not to say") or an error. An empty answer is an error: the question
 * is required (owner decision 2026-10-03).
 */
export function parseStateAnswer(raw: unknown): { state: string | null } | { error: string } {
  const v = String(raw ?? "").trim().toUpperCase();
  if (v === PREFER_NOT_TO_SAY) return { state: null };
  if ((US_STATE_CODES as readonly string[]).includes(v)) return { state: v };
  return { error: v ? "Choose a US state from the list." : "Choose your state, or “Prefer not to say”." };
}
