// Typed re-export of scripts/lib/bill-committee.mjs, the one committee rule
// (docs/DECISIONS.md "Business rules live in scripts/lib").
import {
  parseCommitteeFromAction as parse,
  normalizeCommitteeName,
  committeesMatch,
} from "../../scripts/lib/bill-committee.mjs";

export type ParsedCommittee = {
  name: string;
  chamber: "house" | "senate" | "joint" | null;
};

export const parseCommitteeFromAction: (description: string | null | undefined) => ParsedCommittee | null = parse;
export { normalizeCommitteeName, committeesMatch };
