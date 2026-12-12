/**
 * What a reader in one state needs to hear before they try stepping down from
 * 7-OH to plain kratom leaf. The status comes from state_status (the admin
 * override first, then the derived value), the same source as /banned and the
 * maps, so this page can never contradict them.
 *
 * Decision: docs/DECISIONS.md "The 7-OH help page leads with plain leaf"
 * (2026-12-11): in a state where leaf is banned the reader is sent to the
 * medical route instead of the leaf steps.
 */
export type LeafTone = "stop" | "caution" | "ok";

export type LeafNote = {
  tone: LeafTone;
  headline: string;
  body: string;
  /** False when the leaf steps don't apply to this reader. */
  leafRouteOpen: boolean;
};

const MEDICAL_ROUTE =
  "Go to Route 2 below: talk to a doctor about buprenorphine or non-opioid medicines, call the free SAMHSA helpline at 1-800-662-4357, or search FindTreatment.gov.";

export function leafStatusNote(stateName: string, status: string | null | undefined): LeafNote {
  switch (status) {
    case "banned":
      return {
        tone: "stop",
        headline: `Kratom leaf is banned in ${stateName}.`,
        body: `Skip Route 1. ${MEDICAL_ROUTE}`,
        leafRouteOpen: false,
      };
    case "restricted":
      return {
        tone: "caution",
        headline: `${stateName} restricts kratom.`,
        body: "The rules can cover age limits, product types or local bans. Check your state page before you buy. If leaf isn't an option for you, use Route 2.",
        leafRouteOpen: true,
      };
    case "incoming":
      return {
        tone: "caution",
        headline: `${stateName} has a new kratom law on the way.`,
        body: "The rules change soon. Check your state page before you buy.",
        leafRouteOpen: true,
      };
    case "kcpa":
    case "protected":
      return {
        tone: "ok",
        headline: `Kratom leaf is legal and regulated in ${stateName}.`,
        body: "Look for products that meet the state's lab-testing and labeling rules. Some cities and counties still ban it, so check your state page.",
        leafRouteOpen: true,
      };
    case "legal":
      return {
        tone: "ok",
        headline: `Kratom leaf is legal in ${stateName} under state law.`,
        body: "Some cities and counties ban it, so check your state page before you buy.",
        leafRouteOpen: true,
      };
    default:
      return {
        tone: "caution",
        headline: `We don't have a confirmed status for ${stateName} yet.`,
        body: "Check your state page before you buy.",
        leafRouteOpen: true,
      };
  }
}

/** The status a state's readers see: the admin's confirmed value wins. */
export function effectiveLeafStatus(row: {
  admin_leaf_status: string | null;
  derived_leaf_status: string | null;
}): string | null {
  return row.admin_leaf_status ?? row.derived_leaf_status ?? null;
}
