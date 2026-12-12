// Typed re-export of scripts/lib/kratom-stance.mjs, the one stance rule
// (docs/DECISIONS.md "Business rules live in scripts/lib").
import {
  STANCE_VALUES as STANCES,
  TRACKED_RELEVANCE as TRACKED,
  isStance,
  isTrackedRelevance,
  normalizeStance,
} from "../../scripts/lib/kratom-stance.mjs";

export type KratomStance = "pro" | "anti" | "neutral";
export const STANCE_VALUES = STANCES as readonly KratomStance[];
/** Spread into PostgREST `.in()`, which wants a mutable array: `.in(col, [...TRACKED_RELEVANCE])`. */
export const TRACKED_RELEVANCE = TRACKED as readonly ("anti" | "pro")[];
export { isStance, isTrackedRelevance, normalizeStance };
