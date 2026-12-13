// Shared types for the in-admin "Auto-resolve queue" feature. Kept out of the
// "use server" actions file so the client panel can import them (a "use server"
// module may only export async functions).

export type QueueKind = "campaigns" | "intel";

/** keep = leave the item untouched in the queue. */
export type ProposedAction = "approve" | "reject" | "supersede" | "keep";

export type PlanItem = {
  id: string;
  title: string;
  subtitle: string; // e.g. "FL · duplicate" or "MI · bill enacted"
  action: ProposedAction; // the AI/heuristic proposal (admin can override)
  reason: string;
  confidence: "high" | "medium" | "low";
  source: "duplicate" | "published" | "bill-status" | "ai"; // how the proposal was reached
  /** supersede: the live campaign this one duplicates. */
  supersededBy?: string;
  /** intel: where the fact-check says it really happened, when that differs from its tag. */
  locality?: string;
};

/**
 * One step of a resolve. A step does the instant checks plus as many web
 * fact-checks as fit in its time budget, so no request runs into the host's
 * function timeout; the page calls again, passing `skip`, until `remaining` is 0.
 *   remaining: items not fact-checked yet (call again).
 *   waitMs: the free AI search is at its per-minute limit; wait this long first.
 */
export type StepInfo = { remaining: number; waitMs: number };

export type AnalyzeResult = ({ ok: true; items: PlanItem[] } & StepInfo) | { ok: false; error: string };

export type Decision = { id: string; action: ProposedAction; reason?: string; supersededBy?: string; locality?: string };

/** An item the checker looked at and left for a person, with why. */
export type KeptItem = { id: string; title: string; reason: string };

export type ApplyResult =
  | ({ ok: true; approved: number; rejected: number; superseded: number } & Partial<StepInfo> & { kept?: KeptItem[] })
  | { ok: false; error: string };
