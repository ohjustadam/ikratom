/**
 * Recent wins (PJ round 6): real outcomes advocates count, each with its source.
 *
 * Neutral by construction: every line states what a body or a bill DID, never
 * who is an ally (memory stance-neutral-tracker-decision). Only the natural-leaf
 * axis counts, because the community splits on synthetic 7-OH: a defeated
 * synthetics-only ban is not listed.
 *
 *   local_ban_failed          a local ban was voted down, and no later ban passed there;
 *   local_regulation_instead  a local body adopted rules in place of a proposed ban
 *                             (instead_of_ban, set from sources, migration 0352);
 *   state_ban_failed/vetoed   a state bill that bans the natural leaf died or was vetoed;
 *   pro_law_enacted           a bill classified pro became law (KCPAs, age-21 laws).
 *
 * The tag alone is not enough (PJ, 2026-12-19): it was once set from titles, so a
 * hemp bill (AL SB 132) and a 7-OH-only bill (KS HB 2765) were listed as defeated
 * kratom bans, and bills that only limit sales (FL H 1205) were called bans. When
 * the bill's text has been read, the reading decides.
 *
 * local_vote_outcomes.outcome='passed' is the MEASURE passing, so a passed ban is a
 * loss and never appears here. Tabled votes are left out: a deferral is not a
 * decision, and Spokane deferred before it banned.
 */
import { localityKeys } from "./local-votes";
import { displayTitle } from "./bill-title";
import { STATE_NAMES } from "./state-names";
import { stoppedWithoutLaw } from "./bill-status";
import { billTwinKey } from "../../scripts/lib/bill-status.mjs";
import { isRealBill } from "../../scripts/lib/dated-expiry.mjs";

export type WinKind = "local_ban_failed" | "local_regulation_instead" | "state_ban_failed" | "state_ban_vetoed" | "pro_law_enacted";

export type Win = {
  key: string;
  kind: WinKind;
  date: string; // YYYY-MM-DD
  place: string;
  headline: string;
  detail: string | null;
  sourceUrl: string;
  href: string | null; // our own page, when there is one
};

export const WIN_HEADLINE: Record<WinKind, string> = {
  local_ban_failed: "Proposed ban voted down",
  local_regulation_instead: "Adopted rules instead of a ban",
  state_ban_failed: "Ban bill did not pass",
  state_ban_vetoed: "Ban bill vetoed",
  pro_law_enacted: "Became law",
};

export type WinOutcomeRow = {
  id: string;
  state: string | null;
  locality: string | null;
  vote_date: string;
  outcome: string | null;
  measure: string | null;
  measure_kind: string | null;
  instead_of_ban: boolean | null;
  source_url: string | null;
};

export type WinBillRow = {
  id: string;
  state: string | null;
  bill_number: string | null;
  title: string | null;
  status: string | null;
  kratom_relevance: string | null;
  targets_natural_leaf: boolean | null;
  last_action_at: string | null;
  signed_at: string | null;
  official_url: string | null;
  source_url: string | null;
  scope: string | null;
  verification_status: string | null;
  /** What the reading of the bill's text says it does to each (null = not read yet). */
  leaf_stance?: string | null;
  mitragynine_stance?: string | null;
};

const SYNTHETIC = /\b(synthetic|7-?oh|7-hydroxy\w*|hydroxymitragynine)\b/i;
const isUrl = (u: string | null | undefined): u is string => !!u && /^https?:\/\//i.test(u);
// A legislature's API, a data file or a bare search page is not a page a reader can use.
const MACHINE_URL = /\/api\/|\.(?:json|xml)(?:[?#]|$)|\/(?:bill-search|leg-databases)\/?$/i;
/** The first readable link: the legislature's page, else Open States, else whatever there is. */
export function pickSourceUrl(...urls: (string | null | undefined)[]): string | null {
  const ok = urls.filter(isUrl);
  return ok.find((u) => !MACHINE_URL.test(u)) ?? ok[0] ?? null;
}
// Google News titles end " - Publisher"; the publisher is not part of the measure.
const stripPublisher = (s: string) => s.replace(/\s+[-–|]\s+[^-–|]{2,60}$/, "").trim();

function placeKeyOf(r: WinOutcomeRow): string {
  return `${r.state ?? ""}|${localityKeys(r.locality).join("+")}`;
}

export function localWins(rows: WinOutcomeRow[]): Win[] {
  const lastBan = new Map<string, string>();
  for (const r of rows) {
    if (r.outcome !== "passed" || r.measure_kind !== "ban") continue;
    const k = placeKeyOf(r);
    if ((lastBan.get(k) ?? "") < r.vote_date) lastBan.set(k, r.vote_date);
  }
  const best = new Map<string, Win>();
  for (const r of [...rows].sort((a, b) => a.vote_date.localeCompare(b.vote_date))) {
    if (!isUrl(r.source_url) || !r.locality) continue;
    let kind: WinKind | null = null;
    if (r.outcome === "failed" && r.measure_kind === "ban" && !SYNTHETIC.test(r.measure ?? "")) kind = "local_ban_failed";
    if (r.outcome === "passed" && r.measure_kind === "regulation" && r.instead_of_ban) kind = "local_regulation_instead";
    if (!kind) continue;
    const pk = placeKeyOf(r);
    if (kind === "local_ban_failed" && (lastBan.get(pk) ?? "") > r.vote_date) continue; // a ban passed there later
    const key = `${kind}|${pk}`;
    if (best.has(key)) continue; // syndicated copies of one vote: keep the earliest report
    best.set(key, {
      key: `local:${r.id}`, kind, date: r.vote_date,
      place: r.state ? `${r.locality}, ${r.state}` : r.locality,
      headline: WIN_HEADLINE[kind], detail: r.measure ? stripPublisher(r.measure) : null,
      sourceUrl: r.source_url, href: null,
    });
  }
  return [...best.values()];
}

// One key per bill number, across action dates: billTwinKey without its date part.
const billNumberKey = (b: WinBillRow): string => billTwinKey({ ...b, last_action_at: null });

const NAMES_KRATOM = /\b(?:kratom|mitragyn\w*)\b/i;
const stancesOf = (b: WinBillRow) => [b.leaf_stance, b.mitragynine_stance].filter((s): s is string => !!s);
/** The text reading says the leaf or its main alkaloid is banned or scheduled. Unread: the title must name kratom. */
const readsAsBan = (b: WinBillRow) =>
  stancesOf(b).length ? stancesOf(b).some((s) => s === "bans" || s === "schedules") : NAMES_KRATOM.test(b.title ?? "");
/** Not about kratom at all: read, nothing touched, and the title doesn't name it. */
const notAboutKratom = (b: WinBillRow) =>
  !NAMES_KRATOM.test(b.title ?? "") && stancesOf(b).every((s) => s === "unaddressed");

// One twin may not have been classified yet (null); a twin that says the bill
// leaves the leaf alone (false) wins over one that says it bans it.
const leafBan = (twins: WinBillRow[]) =>
  twins.some((t) => t.targets_natural_leaf === true && readsAsBan(t)) && !twins.some((t) => t.targets_natural_leaf === false);

export function billWins(rows: WinBillRow[]): Win[] {
  // Twin rows of one bill (two syncs, reused numbers) are judged together, and
  // dead never beats terminal (#1129): a twin that is law, vetoed, or still
  // moving after the "dead" row's last action cancels the claim.
  // Retired rows count (active=false is how a bill that died with its session is
  // stored); a stub a news story created, or one hidden as unverified, does not.
  const real = rows.filter((b) => isRealBill(b) && b.scope === "state" && b.verification_status !== "unverified");
  const groups = new Map<string, WinBillRow[]>();
  for (const b of real) groups.set(billNumberKey(b), [...(groups.get(billNumberKey(b)) ?? []), b]);
  const wins: Win[] = [];
  const isDead = (b: WinBillRow) => stoppedWithoutLaw(b.status) && b.status !== "vetoed";
  for (const group of groups.values()) {
    const twins = [...group].sort((x, y) => (y.last_action_at ?? "").localeCompare(x.last_action_at ?? ""));
    const enacted = twins.find((b) => b.status === "enacted");
    const vetoed = twins.find((b) => b.status === "vetoed");
    const dead = twins.find(isDead); // the latest dead twin
    let b: WinBillRow | undefined;
    let kind: WinKind | null = null;
    if (enacted) {
      if (enacted.kratom_relevance === "pro" && !notAboutKratom(enacted)) { b = enacted; kind = "pro_law_enacted"; }
    } else if (vetoed) {
      if (vetoed.kratom_relevance === "anti" && leafBan(twins)) { b = vetoed; kind = "state_ban_vetoed"; }
    } else if (dead && dead.kratom_relevance === "anti" && leafBan(twins)) {
      const movedOn = twins.some((t) => !isDead(t) && (t.last_action_at ?? "") > (dead.last_action_at ?? ""));
      if (!movedOn) { b = dead; kind = "state_ban_failed"; }
    }
    if (!b || !kind || !b.state) continue;
    const date = (kind === "pro_law_enacted" ? b.signed_at ?? b.last_action_at : b.last_action_at)?.slice(0, 10);
    const sourceUrl = pickSourceUrl(b.official_url, b.source_url);
    if (!date || !sourceUrl) continue;
    wins.push({
      key: `bill:${b.id}`, kind, date, place: STATE_NAMES[b.state] ?? b.state,
      headline: WIN_HEADLINE[kind], detail: `${b.bill_number}: ${displayTitle(b.title, 90)}`,
      sourceUrl, href: `/bills/${b.id}`,
    });
  }
  return wins;
}

/** "Dec 3", or "Dec 3, 2025" outside the current year. */
export function winDate(ymd: string, thisYear = new Date().getFullYear()): string {
  const d = new Date(ymd + "T12:00:00Z");
  const sameYear = d.getUTCFullYear() === thisYear;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: sameYear ? undefined : "numeric", timeZone: "UTC" });
}

/** Newest first, inside the window. `today` is an Eastern YYYY-MM-DD. */
export function recentWins(outcomes: WinOutcomeRow[], bills: WinBillRow[], today: string, days = 365): Win[] {
  const from = new Date(Date.parse(today + "T12:00:00Z") - days * 86_400_000).toISOString().slice(0, 10);
  return [...localWins(outcomes), ...billWins(bills)]
    .filter((w) => w.date >= from && w.date <= today)
    .sort((a, b) => b.date.localeCompare(a.date) || a.key.localeCompare(b.key));
}
