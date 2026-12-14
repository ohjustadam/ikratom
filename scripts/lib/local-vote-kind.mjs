/**
 * What a local kratom vote was about, read from its headline (migration 0352).
 *
 *   'ban'        the measure bans or prohibits something;
 *   'regulation' the measure sets rules (licences, age limits, display rules);
 *   null         the headline doesn't say.
 *
 * A headline that names both ("bans synthetic 7-OH, regulates kratom") is a
 * ban: it bans something. The SQL backfill in 0352 uses the same two patterns.
 * Whether a regulation replaced a proposed ban (instead_of_ban) is never read
 * from a headline; it is set by hand from the sources.
 */
const BAN = /\b(ban|bans|banned|banning|prohibit\w*|outlaw\w*)\b/i;
const REGULATION = /\b(regulat\w*|rules|licens\w*|permit\w*|age limit|minimum age)\b/i;

export function measureKind(text) {
  const t = String(text ?? "");
  if (BAN.test(t)) return "ban";
  if (REGULATION.test(t)) return "regulation";
  return null;
}
