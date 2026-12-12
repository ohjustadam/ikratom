/**
 * successor-votes.mjs — the two tests repair-successor-vote-links.mjs needs
 * BOTH of before it takes a vote off an official (see that script's WHY).
 */

import { givenNamesMatch } from "./legiscan-people.mjs";

const strip = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const TITLES = new Set(["representative", "rep", "senator", "sen", "mr", "mrs", "ms", "dr", "delegate", "del", "assemblymember"]);

/** A voter or official name's first given name: "Johnson, Jarvis D." → "jarvis". Null for a bare surname. */
export function givenName(name) {
  const s = strip(name).replace(/[^a-z, ]/g, " ");
  if (s.includes(",")) {
    const rest = s.split(",").slice(1).join(" ").trim().split(/\s+/).filter((t) => t && !TITLES.has(t));
    return rest[0] ?? null;
  }
  const t = s.trim().split(/\s+/).filter((x) => x && !TITLES.has(x));
  return t.length > 1 ? t[0] : null;
}

/** Whether a voter's first name can be the official's: same name, initial or standard nickname. Unknown → fits. */
export function firstNameFits(voterName, officialName) {
  const a = givenName(voterName);
  const b = givenName(officialName);
  if (!a || !b) return true;
  return givenNamesMatch(a, b);
}

/** Whether a vote was cast more than `slackDays` before the official's term began. */
export function predatesTerm(voteDate, termStart, slackDays = 30) {
  if (!voteDate || !termStart) return false;
  const v = Date.parse(String(voteDate).slice(0, 10));
  const t = Date.parse(String(termStart).slice(0, 10));
  if (Number.isNaN(v) || Number.isNaN(t)) return false;
  return v < t - slackDays * 86_400_000;
}
