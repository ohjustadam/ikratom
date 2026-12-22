/**
 * seat-moves.mjs: the few changes the officials engine makes to a person's
 * record, in one place: they leave (retire), they take a seat (seatPerson),
 * and the day their term ends (termEnd). Used by turnover-swap.mjs,
 * check-official-rosters.mjs and settle-officials.mjs.
 *
 * THE RECORD IS KEPT. Retiring sets active = false with a dated line; it never
 * deletes. Every change says where it came from and what stood there before.
 *
 * ONE PERSON, TWO CHAMBERS. After the 2026 general, 11 Maine House members won
 * Senate seats and four senators won House seats. Each was retired from the
 * old seat and never given the new one, because openstates_id is unique and
 * their old row held it: every script that looked for the newcomer found "we
 * already have them" and stopped. seatPerson() gives the person a new row for
 * the new seat and hands it their ids, party and portrait. The old row keeps
 * its votes, letters and dates.
 */
import { applyRule, normalizeDistrict, samePerson } from "./term-calendar.mjs";
import { fullName } from "./official-list.mjs";

const dkey = (d) => normalizeDistrict(d) ?? String(d ?? "").toLowerCase();
const join = (...lines) => lines.filter(Boolean).join("\n");
/** Illinois' senators serve terms of two and four years in an order set after each census: no single rule says when one ends. */
const UNEVEN = new Set(["IL-state_senate"]);

/**
 * The day this seat's present term ends: the handover day of the next general
 * election that fills it. Read from the state's own term-start rule
 * (term_calendar), never from a person's start date plus a term length. Null
 * where the state has no proven rule.
 * @param {{state:string, office:string, district:string}} seat
 * @param {object[]} calendar  term_calendar rows
 * @param {(cycle:number)=>boolean} onBallot  was this seat on that year's regular ballot
 * @param {string} today
 */
export function termEnd({ state, office }, calendar, onBallot, today) {
  if (UNEVEN.has(`${state}-${office}`)) return null;
  const rows = calendar.filter((c) => c.state === state && c.office === office && c.seats_up > 0).sort((a, b) => a.cycle_year - b.cycle_year);
  for (const c of rows) {
    const day = c.new_term_starts ?? (c.term_start_rule ? applyRule(c.term_start_rule, c.cycle_year) : null);
    const whole = c.seats_up >= c.total_seats;
    if (day && day > today && (whole || onBallot(c.cycle_year))) return day;
    if (!c.term_start_rule || !c.term_years) continue;
    // Filled at this election: next time in term_years. Not filled then: halfway, at the chamber's other election.
    const next = c.cycle_year + (whole || onBallot(c.cycle_year) ? c.term_years : c.term_years / 2);
    const end = applyRule(c.term_start_rule, next);
    if (end > today && !rows.some((x) => x.cycle_year > c.cycle_year && x.cycle_year < next && (x.seats_up >= x.total_seats || onBallot(x.cycle_year)))) return end;
  }
  return null;
}

/** They leave: active = false, the day, and why. Returns false when they had already left. */
export async function retire(sb, id, { day, why, by, today }) {
  const { data: r, error: e0 } = await sb.from("legislators").select("active, term_end_date, verified_sources_md").eq("id", id).maybeSingle();
  if (e0) throw e0;
  if (!r?.active) return false;
  const { error } = await sb.from("legislators").update({
    active: false, last_synced_at: new Date().toISOString(),
    ...(!r.term_end_date || r.term_end_date > day ? { term_end_date: day } : {}),
    verified_sources_md: join(r.verified_sources_md, `- Left office ${day}: ${why}. Retired by ${by} ${today}; record kept.`),
  }).eq("id", id).eq("active", true);
  if (error) throw error;
  return true;
}

const PERSON = "id, state, role, district, full_name, party, email, phone, website, openstates_id, legiscan_people_id, bioguide_id, portrait_url, portrait_source, portrait_synced_at, active, last_synced_at, term_start_date, term_end_date, verified_sources_md";

const IDS = ["openstates_id", "legiscan_people_id", "bioguide_id"];
const LEGISLATURE = { state: ["state_house", "state_senate"], federal: ["us_house", "us_senate"] };

/** The row this person already has, if any: by id, else by the same name in the same state's legislature, sitting or gone since `since`. */
export async function findPerson(sb, { state, level = "state", office, district, names, ids = {}, since }) {
  for (const k of IDS) if (ids[k]) {
    const { data } = await sb.from("legislators").select(PERSON).eq(k, ids[k]).maybeSingle();
    if (data) return { ...data, sure: true };
  }
  const { data, error } = await sb.from("legislators").select(PERSON).eq("state", state).eq("level", level).in("role", LEGISLATURE[level])
    .or(`active.eq.true,last_synced_at.gte.${since}`).limit(1000);
  if (error) throw error;
  // In the same seat a shared surname and initial is enough; anywhere else the first name must agree.
  const here = (data ?? []).filter((r) => r.role === office && dkey(r.district) === dkey(district) && names.some((n) => samePerson(n, r.full_name))).sort((a, b) => Number(b.active) - Number(a.active))[0];
  const hits = (data ?? []).filter((r) => names.some((n) => fullName(n, r.full_name)));
  // Two people of one name in one legislature: neither is taken for the winner.
  return here ?? (hits.length === 1 ? hits[0] : null);
}

/**
 * This person holds this seat now.
 * @param {object} p {state, level?, office, district, name, names?, email?, phone?, party?, website?, office_address?, ids?, start, end, source, note, by, today, since}
 * @returns {Promise<{id:string, how:"already"|"returned"|"moved"|"added"|"namesake"}>}  namesake = added, and someone of
 *   the same name sits in the other chamber with nothing to say they left it: a person should look
 */
export async function seatPerson(sb, p) {
  const now = new Date().toISOString();
  const level = p.level ?? "state";
  let old = await findPerson(sb, { ...p, names: p.names ?? [p.name] }), how = "added";
  const sameSeat = old && old.role === p.office && dkey(old.district) === dkey(p.district);
  const upd = async (id, patch) => { const { error } = await sb.from("legislators").update({ ...patch, last_synced_at: now }).eq("id", id); if (error) throw error; };
  if (sameSeat) {
    // Added earlier from a list with no ids: this source knows them, so later runs can match by id.
    const learnt = Object.fromEntries(IDS.filter((k) => p.ids?.[k] && old[k] == null).map((k) => [k, p.ids[k]]));
    if (old.active) { if (Object.keys(learnt).length) await upd(old.id, learnt); return { id: old.id, how: "already" }; }
    await upd(old.id, { ...learnt,
      active: true, term_start_date: p.start ?? old.term_start_date, term_end_date: p.end ?? null, email: p.email ?? old.email, phone: p.phone ?? old.phone,
      verified_sources_md: join(old.verified_sources_md, `- Back in the seat: ${p.note} (${p.source}). Restored by ${p.by} ${p.today}.`),
    });
    return { id: old.id, how: "returned" };
  }
  // Sitting in another seat, found by name alone: the same person only if that seat is changing hands too.
  if (old?.active && !old.sure) {
    const { data: seat } = await sb.from("seat_elections").select("id").eq("incumbent_id", old.id).in("status", ["successor_elected", "swapped", "needs_review"]).limit(1);
    if (!seat?.length) { old = null; how = "namesake"; }
  }
  const row = {
    state: p.state, level, role: p.office, district: p.district, full_name: p.name, active: true,
    email: p.email ?? null, phone: p.phone ?? null, website: p.website ?? null, office_address: p.office_address ?? null, party: p.party ?? old?.party ?? null,
    term_start_date: p.start ?? null, term_end_date: p.end ?? null, last_synced_at: now,
    verified_sources_md: join(`- Source: ${p.source}`, `- Added by ${p.by} ${p.today}: ${p.note}.`, p.email ? `- Email printed there: ${p.email}` : null,
      old ? `- Moved from ${old.role} ${old.district ?? ""}, record ${old.id}, which keeps their earlier votes and letters.` : null),
  };
  if (!old) {
    const { data, error } = await sb.from("legislators").insert({ ...row, ...(p.ids ?? {}) }).select("id").single();
    if (error) throw error;
    return { id: data.id, how };
  }
  // Their ids are unique, so the old row lets go of them first. If the new row then fails, they go back.
  const ids = Object.fromEntries(IDS.filter((k) => old[k] != null).map((k) => [k, old[k]]));
  if (Object.keys(ids).length) await upd(old.id, Object.fromEntries(Object.keys(ids).map((k) => [k, null])));
  const { data, error } = await sb.from("legislators").insert({
    ...row, ...(p.ids ?? {}), ...ids,
    portrait_url: old.portrait_url, portrait_source: old.portrait_source, portrait_synced_at: old.portrait_synced_at,
  }).select("id").single();
  if (error) { await upd(old.id, ids); throw error; }
  const moved = `- Moved to ${p.office} ${p.district} (record ${data.id}) by ${p.by} ${p.today}, taking ${Object.entries(ids).map(([k, v]) => `${k} ${v}`).join(", ") || "no ids"}.`;
  await upd(old.id, { verified_sources_md: join(old.verified_sources_md, moved) });
  if (old.active) await retire(sb, old.id, { day: p.start ?? p.today, why: `took the ${/senate/.test(p.office) ? "Senate" : "House"} seat for ${p.district ?? p.state}`, by: p.by, today: p.today });
  return { id: data.id, how: "moved" };
}

/**
 * Two active records of one person: `keep` gets the ids, portrait and any
 * contact it lacks, `drop` is retired with a line saying where they went.
 */
export async function foldInto(sb, { drop, keep, why, by, today }) {
  const read = async (id) => { const { data, error } = await sb.from("legislators").select(`${PERSON}, office_address`).eq("id", id).single(); if (error) throw error; return data; };
  const [from, to] = await Promise.all([read(drop), read(keep)]);
  const ids = Object.fromEntries(IDS.filter((k) => from[k] != null && to[k] == null).map((k) => [k, from[k]]));
  const fill = Object.fromEntries(["email", "phone", "website", "office_address", "party", "portrait_url", "portrait_source", "portrait_synced_at"].filter((k) => !to[k] && from[k]).map((k) => [k, from[k]]));
  const set = async (id, patch) => { const { error } = await sb.from("legislators").update(patch).eq("id", id); if (error) throw error; };
  if (Object.keys(ids).length) await set(drop, Object.fromEntries(Object.keys(ids).map((k) => [k, null])));
  try {
    await set(keep, { ...ids, ...fill, verified_sources_md: join(to.verified_sources_md, `- Same person as record ${drop} (${from.full_name}, ${from.role} ${from.district ?? ""}): ${why}. Taken from it by ${by} ${today}: ${[...Object.entries(ids).map(([k, v]) => `${k} ${v}`), ...Object.keys(fill)].join(", ") || "nothing"}.`) });
  } catch (e) { if (Object.keys(ids).length) await set(drop, ids); throw e; }
  const { error } = await sb.from("legislators").update({ active: false, last_synced_at: new Date().toISOString(), verified_sources_md: join(from.verified_sources_md, `- Second record of the same person: ${why}. They are record ${keep} now (${by} ${today}).`) }).eq("id", drop).eq("active", true);
  if (error) throw error;
}
