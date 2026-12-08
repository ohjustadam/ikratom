/**
 * openstates-votes.mjs — the pieces of an OpenStates roll call that the sync
 * (sync-bill-votes-via-openstates.mjs) and the repair
 * (repair-openstates-vote-members.mjs) must agree on.
 *
 * WHY (2026-12-08, PJ on Rep. Peter Egan): the key was
 * `synthesizeRollCallId(v.identifier ?? fallback)`. OpenStates sends an EMPTY
 * identifier for some states' votes; `??` keeps "", the hash of "" is null,
 * every vote on the bill got the same null key, and the members of all of
 * them were written onto one row. LA SB 154's House final passage held 393
 * member rows for 105 voters (Egan: yes, yes, other — he did not vote), and
 * SC H 4641, ND HB 1628 and MN SF 4760 were stapled the same way.
 */

/** FNV-1a 32-bit, negated: OpenStates ids are negative, LegiScan's positive. */
export function synthesizeRollCallId(key) {
  if (!key) return null;
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  const positive = (h >>> 0) % 2_000_000_000;
  return -1 * (positive + 1);
}

/**
 * The string a vote's synthetic roll-call id is made from. A non-empty
 * identifier keeps the key every existing row was written with; an empty one
 * falls back to OpenStates' own vote id ("ocd-vote/…"), which is unique.
 */
export function openStatesVoteKey(v, bill) {
  const ident = String(v?.identifier ?? "").trim();
  if (ident) return ident;
  const ocd = String(v?.id ?? "").trim();
  if (ocd) return ocd;
  const org = v?.organization?.classification ?? v?.organization?.name ?? "";
  return `${bill?.id ?? ""}-${org}-${v?.motion_text ?? ""}-${v?.start_date ?? ""}`;
}

export function optionToCode(opt) {
  switch (String(opt ?? "").toLowerCase()) {
    case "yes": return 1;
    case "no": return 2;
    case "not voting": return 3;
    case "absent": return 4;
    default: return 0;
  }
}

/**
 * A roll call whose stored members don't match its own vote list: more rows
 * than voters, or one legislator counted twice.
 */
export function isStapled(rawVotes, memberRows) {
  if (memberRows.length > rawVotes.length) return true;
  const seen = new Set();
  for (const m of memberRows) {
    if (!m.legislator_id) continue;
    if (seen.has(m.legislator_id)) return true;
    seen.add(m.legislator_id);
  }
  return false;
}

/** OpenStates' own person id for a voter ("ocd-person/…"), when it sent one. */
export function voterOcdId(m) {
  const id = String(m?.voter?.id ?? m?.voter_id ?? "").trim();
  return id.startsWith("ocd-person/") ? id : null;
}

/**
 * Who a voter is, most certain first: OpenStates' person id against
 * legislators.openstates_id (exact, and it still finds a member who has since
 * left office), then the full name, then "Last, First" turned around, then a
 * link the stored rows already held. Louisiana sends surnames only ("Egan"),
 * so for it the person id is the only exact match there is.
 *
 *   byOcd    Map ocd-person id → legislator id
 *   byName   Map lower-case full name → legislator id
 *   kept     (name) → id | null, e.g. nameMapFromRows(storedRows)
 *
 * @param {{ byOcd?: Map<string, string>, byName?: Map<string, string>, kept?: (name: string) => string | null }} [opts]
 * @returns {(name: string, m?: any) => string | null}
 */
export function voterResolver({ byOcd = new Map(), byName = new Map(), kept = (_name) => null } = {}) {
  return (name, m) => {
    const ocd = voterOcdId(m);
    if (ocd && byOcd.has(ocd)) return byOcd.get(ocd);
    const lower = String(name ?? "").trim().toLowerCase();
    if (byName.has(lower)) return byName.get(lower);
    if (lower.includes(",")) {
      const [last, first] = lower.split(",", 2).map((s) => s.trim());
      const hit = byName.get(`${first} ${last}`);
      if (hit) return hit;
    }
    return kept(name) ?? null;
  };
}

/**
 * One member row per voter in the roll call's own vote list. `resolve(name, m)`
 * names the legislator (see voterResolver); a voter it cannot place is kept
 * with a null id, exactly as the sync writes it.
 */
export function memberRowsFor(rawVotes, billVoteId, resolve) {
  const rows = [];
  for (const m of rawVotes ?? []) {
    const name = String(m?.voter_name ?? "").trim();
    if (!name) continue;
    rows.push({
      bill_vote_id: billVoteId,
      legislator_id: resolve(name, m) ?? null,
      legiscan_people_id: null,
      legislator_name: name.slice(0, 200),
      vote_text: String(m.option ?? "").slice(0, 30),
      vote_value: optionToCode(m.option),
    });
  }
  return rows;
}

/**
 * name → legislator id from the rows already stored for a roll call. Each
 * name kept the same id across every stapled copy, so the identity is sound
 * even where the vote text was not; a name seen with two different ids is
 * ambiguous and resolves to null.
 */
export function nameMapFromRows(memberRows) {
  const ids = new Map();
  for (const m of memberRows) {
    if (!m.legislator_id) continue;
    const k = String(m.legislator_name ?? "").trim().toLowerCase();
    if (!ids.has(k)) ids.set(k, new Set());
    ids.get(k).add(m.legislator_id);
  }
  return (name) => {
    const s = ids.get(String(name).trim().toLowerCase());
    return s && s.size === 1 ? [...s][0] : null;
  };
}
