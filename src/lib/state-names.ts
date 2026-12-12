/**
 * The US state table for the site: one copy, in scripts/lib/us-states.mjs, so
 * the cron scripts and every page agree (docs/DECISIONS.md, "Business rules
 * live in scripts/lib"). Never paste the table into a page.
 */
import {
  STATE_CODE_BY_NAME as CODE_BY_NAME,
  STATE_LABELS,
  STATE_NAMES as OFFICIAL,
  US_STATE_CODES as CODES,
} from "../../scripts/lib/us-states.mjs";

/** Code to display name for all 50 states + DC (DC reads "D.C."). */
export const STATE_NAMES: Record<string, string> = STATE_LABELS;

/** Code to official name (DC reads "District of Columbia"), for search queries and sentences. */
export const STATE_OFFICIAL_NAMES: Record<string, string> = OFFICIAL;

/** Official name to code. */
export const STATE_CODE_BY_NAME: Record<string, string> = CODE_BY_NAME;

/** The 51 postal codes, in the table's order. */
export const US_STATE_CODES: readonly string[] = CODES;
