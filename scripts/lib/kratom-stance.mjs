// scripts/lib/kratom-stance.mjs
// Which side a bill takes on kratom, in one place (2026-12-12). The site reads
// it through src/lib/kratom-stance.ts. Pure: no imports.
//
// kratom_relevance is a neutral two-axis tracker, never ally/opponent labels
// (docs/DECISIONS.md, #813): "anti" restricts kratom, "pro" protects it,
// "neutral" mentions it without taking a side.

/** The stances a bill can hold. */
export const STANCE_VALUES = Object.freeze(["pro", "anti", "neutral"]);

/**
 * Bills that take a side, and so count on maps, calendars, records and the
 * home page. Neutral bills stay out of those counts.
 */
export const TRACKED_RELEVANCE = Object.freeze(["anti", "pro"]);

/** @param {unknown} v */
export function isStance(v) {
  return typeof v === "string" && STANCE_VALUES.includes(v);
}

/** @param {unknown} v */
export function isTrackedRelevance(v) {
  return typeof v === "string" && TRACKED_RELEVANCE.includes(v);
}

/**
 * A stance from model or form input, or the fallback when it isn't one.
 * @template F
 * @param {unknown} v
 * @param {F} fallback
 * @returns {"pro" | "anti" | "neutral" | F}
 */
export function normalizeStance(v, fallback) {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  return isStance(s) ? /** @type {"pro" | "anti" | "neutral"} */ (s) : fallback;
}
