/**
 * official-seats.mjs: what a chamber's own list says about each of its seats,
 * as decisions. Pure functions; check-official-rosters.mjs writes them down
 * and turnover-swap.mjs acts on them.
 *
 * Until 2026-12-22 the daily check could only confirm a winner somebody else
 * had already named. A seat with no stored result kept its old member for
 * good, and those members, absent from the new list, dragged the whole
 * chamber under the 85% the check asks for, so nobody in it moved (New
 * Hampshire's Senate: 9 of 24 wrong). Now the list itself answers: who sits in
 * the district.
 *
 * A LIST IS ACTED ON ONLY WHEN IT IS TODAY'S. Three things make it not:
 *   OLD    It still shows people whose seats we know changed hands (West
 *          Virginia and Hawaii, seven weeks after their handover).
 *   EARLY  It already shows the winners of a term that has not begun
 *          (Missouri's House in December). Nobody leaves before their day.
 *   SHORT  It lists fewer than nine in ten of the chamber's seats.
 *
 * NOBODY IS RETIRED ON AN ABSENCE. A member leaves when the list names someone
 * else in their seat, or prints the seat as vacant, or prints them as
 * resigned or deceased. Someone merely missing goes to the census, as before.
 */
import { compareSeats, districtKey, sameHolder } from "./official-list.mjs";

const RECENT_DAYS = 150;
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
/** "A, B" (a district that elects several) as names; "John Smith, Jr." is one. */
export const winnersOf = (s) => String(s.winner_name ?? "").split(/,(?!\s*(?:Jr|Sr|II|III|IV)\b)\s*/).map((x) => x.trim()).filter(Boolean);
const matches = (name, row) => Boolean(row?.name) && ["exact", "yes"].includes(sameHolder({ name }, row));
const dayOf = (s) => s.handover_date ?? (s.kind === "regular" ? null : s.election_date);
const OPEN = new Set(["on_ballot", "needs_review", "successor_elected"]);

/** Seats past their handover day whose holder nobody has established: they say nothing about whether a page is the chamber's list. */
export function unsettledIncumbents(seats, today) {
  return new Set(seats.filter((s) => s.kind !== "vacancy" && OPEN.has(s.status) && dayOf(s) && dayOf(s) <= today && !s.winner_name).map((s) => s.incumbent_id).filter(Boolean));
}

/**
 * Is this list today's?
 * @returns {{state:"current"|"old"|"early"|"short", fresh:number, stale:number, why:string}}
 */
export function listAge({ rows, seats, today, size, former = [], members = [] }) {
  if (rows.length < size * 0.9) return { state: "short", fresh: 0, stale: 0, why: `lists ${rows.length} of ${size} seats` };
  const at = new Map();
  for (const r of rows) (at.get(r.district) ?? at.set(r.district, []).get(r.district)).push(r);
  const here = (s, name) => (at.get(districtKey(s.district)) ?? []).some((r) => matches(name, r));
  let fresh = 0, stale = 0, early = 0, waiting = 0;
  for (const s of seats) {
    const winners = winnersOf(s), day = dayOf(s);
    if (!winners.length || !day || !s.incumbent_name || s.kind === "vacancy" || ["cancelled", "incumbent_reelected"].includes(s.status)) continue;
    if (winners.some((w) => matches(w, { name: s.incumbent_name }))) continue;
    const isIn = winners.some((w) => here(s, w)), stillIn = here(s, s.incumbent_name);
    if (day <= today) { if (daysBetween(day, today) > RECENT_DAYS) continue; if (isIn) fresh++; else if (stillIn) stale++; }
    else if (isIn && !stillIn) early++; else if (stillIn) waiting++;
  }
  // People retired by another route (openstates/people), with no seat row to say so.
  // A list that names their replacement beside them (Vermont keeps the whole biennium) is not old.
  if (!fresh) stale += former.filter((f) => {
    const there = at.get(districtKey(f.district)) ?? [];
    return there.some((r) => matches(f.name, r)) && members.some((m) => districtKey(m.district) === districtKey(f.district) && !there.some((r) => matches(m.name, r)));
  }).length;
  if (stale > Math.max(1, (fresh + stale) * 0.2)) return { state: "old", fresh, stale, why: `still shows ${stale} of ${fresh + stale} members who have left` };
  if (early >= 3 && early > waiting * 0.25) return { state: "early", fresh, stale, why: `already shows ${early} winners whose terms have not begun` };
  return { state: "current", fresh, stale, why: fresh ? `shows ${fresh} of ${fresh + stale} recent changes` : "no recent change to test it with" };
}

/**
 * Every decision one chamber's list supports.
 * @param {object} x
 * @param {{id:string,name:string,district:string,email?:string|null,aliases?:string[],start?:string|null}[]} x.members  active, this chamber
 * @param {object[]} x.seats   this chamber's seat_elections rows, vacancy rows included
 * @param {{rows:any[], left:any[]}} x.list
 * @param {(name:string)=>boolean} x.onPage   is this name printed anywhere on the chamber's pages
 * @param {{name:string,district:string}[]} [x.former]  people retired from this chamber lately
 * @param {number|null} [x.totalSeats]
 * @param {string} x.today
 */
export function seatDecisions({ members, seats, list, onPage, former = [], totalSeats = null, today }) {
  const size = totalSeats ?? members.length;
  const age = listAge({ rows: list.rows, seats, today, size, former, members });
  const out = { age, same: [], reelected: [], successor: [], added: [], left: [], twice: [], double: [], moved: [], absent: [], hold: [], unsure: [] };
  if (age.state !== "current") return out;
  // Someone who changed districts (New Hampshire's Lucius Parshall, Cheshire 8 to 16): the list names them once, elsewhere.
  members = members.map((m) => {
    const k = districtKey(m.district);
    if (list.rows.some((r) => r.district === k && matches(m.name, r))) return m;
    const away = list.rows.filter((r) => r.name && sameHolder({ name: m.name }, { name: r.name }) === "exact");
    if (away.length !== 1 || members.some((x) => x !== m && sameHolder({ name: x.name }, { name: m.name }) === "exact") || members.some((x) => x !== m && districtKey(x.district) === away[0].district && matches(x.name, away[0]))) return m;
    out.moved.push({ o: m, t: away[0], from: m.district, to: away[0].district });
    return { ...m, district: away[0].district, movedFrom: m.district };
  });
  // A list longer than the chamber still prints people who left: then a district never holds more than it elects.
  const perDistrict = new Map();
  for (const m of members) { const k = districtKey(m.district); perDistrict.set(k, (perDistrict.get(k) ?? 0) + 1); }
  const c = compareSeats(members, list.rows, list.rows.length > size * 1.01 ? (k) => perDistrict.get(k) ?? 1 : null);
  const seatsOf = (o) => seats.filter((s) => s.incumbent_id === o?.id && s.kind !== "vacancy" && !["swapped", "cancelled"].includes(s.status));
  const inDistrict = (k) => seats.filter((s) => districtKey(s.district) === k && s.kind !== "vacancy" && !["cancelled", "incumbent_reelected"].includes(s.status));
  // A list that shows this season's changes is believed when it shows someone we retired; one that shows none is not.
  const wasHere = (t, k) => age.fresh < 3 && former.some((f) => districtKey(f.district) === k && matches(f.name, t));

  for (const { o, t } of c.same) {
    out.same.push({ o, t });
    for (const s of seatsOf(o)) {
      const day = dayOf(s);
      if (!day || day > today || !OPEN.has(s.status)) continue;
      if (!s.winner_name || winnersOf(s).some((w) => matches(w, { name: o.name }) || matches(w, t))) out.reelected.push({ s, o, t });
      // The result named somebody the list has nowhere, and the list is this term's: the result was misread (Thibault, "Thibualt").
      else if (age.fresh >= 3 && !list.rows.some((r) => winnersOf(s).some((w) => matches(w, r)))) out.reelected.push({ s, o, t });
      else out.hold.push({ district: t.district, why: `the list still shows ${o.name}; the result says ${s.winner_name}` });
    }
  }
  for (const { o, t, district } of c.replaced) {
    if (wasHere(t, district)) { out.hold.push({ district, why: `the list shows ${t.name}, who left; we have ${o.name}` }); continue; }
    const mine = seatsOf(o), due = mine.find((s) => OPEN.has(s.status) && dayOf(s) && dayOf(s) <= today);
    const ahead = mine.find((s) => dayOf(s) > today);
    // The next term's winner, or someone in a seat whose result we do not have yet: their day comes first.
    if (!due && ahead && (winnersOf(ahead).some((w) => matches(w, t)) || (ahead.status !== "incumbent_reelected" && daysBetween(today, dayOf(ahead)) <= 45))) {
      out.hold.push({ district, why: `${t.name} is listed for ${o.name}'s seat before ${dayOf(ahead)}` }); continue;
    }
    out.successor.push({ s: due ?? null, o, t, district });
  }
  for (const { t, district } of c.missing) {
    if (wasHere(t, district)) { out.hold.push({ district, why: `the list shows ${t.name}, who left` }); continue; }
    const open = inDistrict(district).filter((s) => dayOf(s) && dayOf(s) <= today);
    const s = open.find((x) => x.status !== "swapped" && winnersOf(x).some((w) => matches(w, t))) ?? open.find((x) => OPEN.has(x.status) && !members.some((m) => m.id === x.incumbent_id)) ?? null;
    out.added.push({ s, t, district });
  }
  for (const { o, district, vacant } of c.gone) {
    const note = (list.left ?? []).find((l) => l.district === district && matches(o.name, l));
    if (note) { out.left.push({ o, district, why: `the chamber's list prints them as "${note.why}"` }); continue; }
    if (vacant) {
      // Just elected and not sworn in yet: the chamber prints the seat empty until the oath.
      if (o.start && daysBetween(o.start, today) <= 60) out.hold.push({ district, why: `${o.name} took the seat on ${o.start}, and the list still prints it as vacant` });
      else out.left.push({ o, district, why: "the chamber's list prints the seat as vacant" });
      continue;
    }
    // The same person under two records: "Jim Gruber" in the old district, "James Gruber" in the one the list gives.
    const again = c.same.find((x) => x.o.id !== o.id && sameHolder({ name: x.o.name }, { name: o.name }) === "exact");
    if (again && c.same.some((x) => districtKey(x.o.district) === district)) { out.double.push({ o, keep: again.o, district }); continue; }
    // Two of ours in a district the list gives to one of them.
    const other = c.same.find((x) => districtKey(x.o.district) === district && (perDistrict.get(district) ?? 0) > list.rows.filter((r) => r.district === district).length);
    if (other && !onPage(o.name)) { out.twice.push({ o, by: other.o, district }); continue; }
    if (onPage(o.name)) out.same.push({ o, t: null }); else out.absent.push({ o, district });
  }
  for (const u of c.unsure) out.unsure.push(u);
  return out;
}

/** People who leave outside an election: more than this from one list in one day is a misread, not news. */
export const midTermCap = (size) => Math.max(4, Math.ceil(size * 0.06));

const seatTag = (today) => `official-roster:${today}`;
export const VACANT_TAG = /^official-vacant:(\d{4}-\d{2}-\d{2})$/;
const titled = (k) => k.replace(/(^|[\s-])([a-z])/g, (_, a, b) => a + b.toUpperCase());

/**
 * The decisions as seat_elections writes. turnover-swap.mjs is the only script
 * that changes who is on the roster; this says what it should find.
 *   A seat past its day  gets its winner, or "re-elected", on its own row.
 *   A change outside an election  gets a row of kind 'vacancy' dated today: a
 *     successor (the old member and the new), a newcomer (no old member), or an
 *     empty seat (tag official-vacant:<day>, no winner).
 * @param {ReturnType<typeof seatDecisions>} d
 * @param {{state:string, office:string, url:string, today:string, termDay?:string|null, seats:object[], districtText:(k:string)=>string|undefined, cap:number}} x
 *   termDay = the day this chamber's present term began, when that was in the last two months: the start for a newcomer we had missed
 * @returns {{updates:{id:string,from:string,patch:object,say:string}[], inserts:{row:object,say:string}[], held:string[]}}
 */
export function seatWrites(d, { state, office, url, today, termDay = null, seats, districtText, cap }) {
  const updates = [], inserts = [], held = [];
  const text = (k) => districtText(k) ?? titled(k);
  const note = (s, line) => [s?.sources_md, `- On ${url} ${today}: ${line}.`].filter(Boolean).join("\n");
  const tags = (s, tag) => [...new Set([...(s?.result_sources ?? []).filter((t) => !/^official-(roster|vacant):/.test(t)), tag])];
  const contact = (t) => (t.email ? { winner_email: t.email } : {});
  for (const { s, o } of d.reelected) {
    updates.push({ id: s.id, from: s.status, say: `${text(o.district)}: ${o.name} stays`, patch: {
      status: "incumbent_reelected", winner_name: o.name, winner_id: o.id, winner_source_url: url, review_reason: null,
      result_sources: tags(s, seatTag(today)), sources_md: note(s, `${o.name} listed in the seat after ${dayOf(s)}`),
    } });
  }
  const won = (s, t) => (winnersOf(s).length === 1 && winnersOf(s).some((w) => matches(w, t)) ? s.winner_name : t.name);
  const named = [...d.successor.filter((x) => x.s), ...d.added.filter((x) => x.s)];
  for (const { s, o, t } of named) {
    if (s.status === "successor_elected" && (s.result_sources ?? []).includes(seatTag(today))) continue;
    updates.push({ id: s.id, from: s.status, say: `${s.district}: ${o?.name ?? s.incumbent_name ?? "(open seat)"} → ${t.name}`, patch: {
      status: "successor_elected", winner_name: won(s, t), winner_source_url: url, ...contact(t), review_reason: null,
      result_sources: tags(s, seatTag(today)), sources_md: note(s, `${t.name} listed in the seat${o ? `, ${o.name} not` : ""}${t.email ? ` (address printed there: ${t.email})` : ""}`),
    } });
  }
  // Outside an election. Too many from one list in one day is a misread.
  const mid = [
    ...d.successor.filter((x) => !x.s).map(({ o, t, district }) => ({ o, t, district })),
    ...d.twice.map(({ o, by, district }) => ({ o, by, district })),
    ...d.left.map(({ o, district, why }) => ({ o, why, district })),
  ];
  if (mid.length > cap) { held.push(`${mid.length} members would leave ${state} ${office} outside an election, over ${cap}: ${mid.slice(0, 5).map((m) => m.o.name).join(", ")}…`); mid.length = 0; }
  for (const x of [...mid, ...d.added.filter((a) => !a.s).map(({ t, district }) => ({ t, district }))]) {
    const old = x.o && seats.find((s) => s.kind === "vacancy" && s.incumbent_id === x.o.id && ["vacancy_review", "successor_elected"].includes(s.status));
    const line = x.t ? `${x.t.name} listed in ${text(x.district)}${x.o ? `, ${x.o.name} not` : ", where we had nobody"}${x.t.email ? ` (address printed there: ${x.t.email})` : ""}`
      : x.by ? `the seat for ${text(x.district)} is ${x.by.name}'s; ${x.o.name} is not listed` : `${x.o.name}: ${x.why}`;
    const patch = {
      handover_date: !x.o && termDay && termDay <= today && daysBetween(termDay, today) <= 60 ? termDay : today, winner_name: x.t?.name ?? x.by?.name ?? null, winner_id: x.by?.id ?? null, winner_email: x.t?.email ?? null, winner_source_url: url,
      status: x.why ? "vacancy_review" : "successor_elected", review_reason: x.why ? `${x.why} (${today}); the daily job takes them off the roster` : null,
      result_sources: tags(old, x.why ? `official-vacant:${today}` : seatTag(today)), sources_md: note(old, line),
    };
    if (old) {
      if ((old.result_sources ?? []).some((t) => t === patch.result_sources.at(-1))) continue;
      updates.push({ id: old.id, from: old.status, say: line, patch });
    } else inserts.push({ say: line, row: { state, office, district: x.o ? String(x.o.movedFrom ?? x.o.district) : text(x.district), seat: x.o?.id ?? x.t.name, kind: "vacancy", election_date: today, incumbent_id: x.o?.id ?? null, incumbent_name: x.o?.name ?? null, ...patch } });
  }
  return { updates, inserts, held };
}
