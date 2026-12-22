#!/usr/bin/env node
/**
 * settle-officials.mjs: every official who is due a check today is settled as
 * staying, replaced, left (seat empty), or not confirmed with the reason.
 *
 * WHY (owner, 2026-12-22): officials must be as close to 100% right as
 * possible, "with an end date on everyone that triggers a check, old officials
 * off the lists and new ones added automatically". `legislators.verify_by`
 * (migration 0371) says when each person is due; this job is what the date
 * triggers.
 *
 * It runs LAST in cron-daily's roster-diff job, because the readers before it
 * do the reading and the swapping under the proof rule (two sources, or the
 * body's own list): sync-state-roster-diff, sync-congress-roster-diff,
 * check-official-rosters, turnover-swap; sync-state-executives runs nightly.
 * Each stamps who it saw in office (official-due.mjs confirmSeen). Here:
 *
 *   1. City and county officials who are due have their own page read. Listed:
 *      confirmed. Absent on three reads over a week, from a page that names
 *      most of their colleagues: left, record kept, and the place goes back in
 *      the roster queue so the new person is added. Otherwise not confirmed.
 *   2. Everyone due gets a verdict and the next check date. Past the end date
 *      only an own list or office page counts. Not confirmed: they stay
 *      listed, the profile says we are confirming the seat, and the reason is
 *      kept in official_followups. Nobody is dropped for being unconfirmed.
 *   3. A member's "write to this address instead" report makes its official
 *      due that day.
 *   4. People who left come off committees, saved letter lists and letters
 *      still waiting to go out. On a list that holds a whole legislature,
 *      whoever took the seat takes their place.
 *   5. Someone new in the last 30 days: party, website and photo filled from
 *      openstates/people when empty (address and phone have their own daily
 *      jobs, with their own brakes); what is still missing goes on the retry
 *      list until found or 30 days are up.
 *
 * Dry run by default; --apply writes. Telemetry: scraper_runs "settle_officials".
 *
 *   node --env-file=.env.local scripts/settle-officials.mjs [--apply] [--verbose]
 */
import { createClient } from "@supabase/supabase-js";
import yaml from "js-yaml";
import { addDays } from "./lib/term-calendar.mjs";
import { indexTokens, nameOnPage, pageTokens } from "./lib/official-roster.mjs";
import { PEOPLE_TARBALL, collectFromTarball } from "./lib/openstates-people.mjs";
import { retire } from "./lib/seat-moves.mjs";
import { OVERDUE, WHOLE_LIST, eastern, missingDetails, ownWord, pageVerdict, savedList, settleOne } from "./lib/official-due.mjs";

const APPLY = process.argv.includes("--apply"), VERBOSE = process.argv.includes("--verbose");
const MAX_PAGES = 150;   // city and county pages read in one run, the longest overdue first
const MAX_LEFT = 25;     // more than this many leaving their own page at once is a page change, not a turnover
const MAX_QUEUE = 20;    // places sent back to the roster queue in one run
const ABSENT_READS = 3, ABSENT_DAYS = 7;
const NEW_DAYS = 30;
const UA = "Mozilla/5.0 (compatible; iKratomBot/1.0; +contact@ikratom.org)";
const LOCAL = ["municipal", "county"];

const t0 = Date.now(), startedAt = new Date().toISOString(), today = eastern(startedAt);
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const must = ({ data, error, count }) => { if (error) throw new Error(error.message); return data ?? count; };
async function readAll(q) {
  const out = [];
  for (let from = 0; ; from += 1000) { const rows = must(await q().order("id").range(from, from + 999)); out.push(...rows); if (rows.length < 1000) return out; }
}
async function byIds(ids, q, n = 150) {
  const out = [];
  for (let i = 0; i < ids.length; i += n) out.push(...must(await q(ids.slice(i, i + n))));
  return out;
}
async function pool(items, n, fn) { const queue = [...items]; await Promise.all(Array.from({ length: n }, async () => { while (queue.length) await fn(queue.shift()); })); }
const errors = [];
const attempt = async (what, fn) => { try { return await fn(); } catch (e) { errors.push(`${what}: ${e.message}`); return null; } };
const telemetry = (status, notes, rows = 0) => APPLY && sb.from("scraper_runs").insert({ source: "settle_officials", started_at: startedAt, finished_at: new Date().toISOString(), status, rows_updated: rows, notes: notes.slice(0, 2000) });

async function main() {
  // Who is due: the date has come, or a member reported their address.
  const reports = must(await sb.from("official_address_corrections").select("legislator_id, reported_email").eq("status", "pending"));
  const COLS = "id, full_name, state, role, level, locality, district, term_end_date, verify_by, last_confirmed_at, last_synced_at, confirmed_by, website";
  const due = await readAll(() => sb.from("legislators").select(COLS).eq("active", true).or(`verify_by.is.null,verify_by.lte.${today}`));
  const have = new Set(due.map((r) => r.id));
  due.push(...await byIds([...new Set(reports.map((r) => r.legislator_id))].filter((id) => !have.has(id)), (ids) => sb.from("legislators").select(COLS).eq("active", true).in("id", ids)));
  // City and county rows are only stamped as read when their own page or directory was read (the seeders and the roster batch).
  for (const r of due) if (LOCAL.includes(r.level) && r.last_synced_at > (r.last_confirmed_at ?? "")) r.last_confirmed_at = r.last_synced_at;
  const first = new Map(due.map((r) => [r.id, settleOne(r, today)]));

  // 1. City and county pages, for those the readers did not already see.
  const localDue = due.filter((r) => LOCAL.includes(r.level) && first.get(r.id).verdict === "not_confirmed").sort((a, b) => ((a.verify_by ?? "") < (b.verify_by ?? "") ? -1 : 1));
  const reasons = new Map(), left = [], misses = [], listed = [], requeue = new Map();
  if (localDue.length) {
    const places = [...new Set(localDue.map((r) => r.locality).filter(Boolean))];
    const mates = [];
    for (let i = 0; i < places.length; i += 40) mates.push(...must(await sb.from("legislators").select("id, full_name, locality, level, website, verified_sources_md").eq("active", true).in("level", LOCAL).in("locality", places.slice(i, i + 40)).limit(1000)));
    const pageOf = (r) => String(r.verified_sources_md ?? "").match(/https?:\/\/[^ )\]>"\s]+/)?.[0]?.replace(/[.,;]+$/, "") ?? r.website ?? null;
    const byId = new Map(mates.map((m) => [m.id, m]));
    const jobs = new Map(); // page → the people due on it
    for (const r of localDue) {
      const peers = mates.filter((m) => m.locality === r.locality && m.level === r.level);
      const url = pageOf(byId.get(r.id) ?? r) ?? peers.map(pageOf).find(Boolean);
      if (!url) { reasons.set(r.id, "no official page on file for this place"); requeue.set(`${r.state}|${r.locality}|${r.level}`, r); continue; }
      (jobs.get(url) ?? jobs.set(url, []).get(url)).push({ r, peers });
    }
    const checks = new Map((await byIds(localDue.map((r) => r.id), (ids) => sb.from("official_roster_checks").select("legislator_id, first_missed_on, last_missed_on, misses, cleared_on").in("legislator_id", ids))).map((c) => [c.legislator_id, c]));
    const urls = [...jobs.keys()];
    for (const u of urls.slice(MAX_PAGES)) for (const { r } of jobs.get(u)) reasons.set(r.id, "their page is in line to be read");
    await pool(urls.slice(0, MAX_PAGES), 10, async (url) => {
      let page = null, why = "";
      try {
        const res = await fetch(url, { headers: { "user-agent": UA }, redirect: "follow", signal: AbortSignal.timeout(12_000) });
        if (res.ok) page = indexTokens(pageTokens((await res.text()).slice(0, 3_000_000))); else why = `answered ${res.status}`;
      } catch (e) { why = e.name === "TimeoutError" ? "did not answer in time" : "could not be reached"; }
      for (const { r, peers } of jobs.get(url)) {
        if (!page) { reasons.set(r.id, `their page ${why} (${url})`); if (/40[04]|410/.test(why)) requeue.set(`${r.state}|${r.locality}|${r.level}`, r); continue; }
        const verdict = pageVerdict({ onPage: nameOnPage(r.full_name, page, { loose: true }), colleagues: peers.filter((m) => m.id !== r.id).map((m) => nameOnPage(m.full_name, page, { loose: true })) });
        if (verdict === "listed") { r.last_confirmed_at = startedAt; r.confirmed_by = url; listed.push(r); first.set(r.id, settleOne(r, today)); continue; }
        requeue.set(`${r.state}|${r.locality}|${r.level}`, r);
        if (verdict === "unreadable") { reasons.set(r.id, `their page does not show the names we can read (${url})`); continue; }
        const c = checks.get(r.id), on = c && !c.cleared_on;
        const row = { legislator_id: r.id, state: r.state, office: r.role, url, cleared_on: null, first_missed_on: on ? c.first_missed_on : today, last_missed_on: today, misses: on ? c.misses + (c.last_missed_on === today ? 0 : 1) : 1, updated_at: startedAt };
        misses.push(row);
        if (row.misses >= ABSENT_READS && row.first_missed_on <= addDays(today, -ABSENT_DAYS)) left.push({ r, url, row });
        else reasons.set(r.id, `their own page no longer names them (read ${row.misses} time${row.misses > 1 ? "s" : ""}, ${url})`);
      }
    });
  }
  const heldLeft = left.length > MAX_LEFT;
  if (heldLeft) for (const { r, url } of left) reasons.set(r.id, `their own page no longer names them, held with ${left.length} others for a look (${url})`);
  const leaving = heldLeft ? [] : left;
  const gone = new Set(leaving.map((x) => x.r.id));

  // 2. Verdicts. For those not confirmed: why, from the seat ledger and from whether their chamber's list was readable this week.
  const open = due.filter((r) => !gone.has(r.id) && first.get(r.id).verdict === "not_confirmed");
  const seatOf = new Map();
  for (const s of await byIds(open.map((r) => r.id), (ids) => sb.from("seat_elections").select("incumbent_id, handover_date, status, winner_name, review_reason, kind").in("incumbent_id", ids).in("status", ["on_ballot", "needs_review", "successor_elected", "vacancy_review"]))) {
    if (s.kind === "vacancy" || (s.handover_date && s.handover_date <= today)) seatOf.set(s.incumbent_id, s);
  }
  const chambers = [...new Set(open.filter((r) => !LOCAL.includes(r.level)).map((r) => `${r.state}|${r.role}`))], readable = new Set();
  await pool(chambers, 6, async (k) => {
    const [state, role] = k.split("|");
    const rows = must(await sb.from("legislators").select("confirmed_by").eq("active", true).eq("state", state).eq("role", role).gte("last_confirmed_at", `${addDays(today, -7)}T00:00:00Z`).limit(300));
    if (rows.some((x) => ownWord(x.confirmed_by))) readable.add(k);
  });
  for (const r of open) {
    if (reasons.has(r.id)) continue;
    const s = seatOf.get(r.id);
    reasons.set(r.id, s?.kind === "vacancy" ? `the seat may be empty: ${s.review_reason ?? "missing from the chamber's own list"}`
      : s?.winner_name ? `${s.winner_name} won this seat; waiting for official word that they are in office${s.review_reason ? ` (${s.review_reason})` : ""}`
      : s ? `the ${s.handover_date} change of hands has no confirmed result yet`
      : readable.has(`${r.state}|${r.role}`) ? "the official list we read this week does not settle this seat"
      : /^(governor|lt_governor|attorney_general|secretary_of_state)$/.test(r.role) ? "the office's own website does not name the holder where we can read it"
      : "the chamber's own list cannot be read right now");
  }
  const staying = due.filter((r) => !gone.has(r.id) && first.get(r.id).verdict === "staying");
  const waited = (r) => (r.verify_by ? (Date.parse(today) - Date.parse(r.verify_by)) / 86_400_000 : 0);
  const overdue = open.filter((r) => waited(r) > OVERDUE);

  // 3. Retired since yesterday, by the readers or here: replaced, or the seat stands empty.
  const retired = await readAll(() => sb.from("legislators").select("id, full_name, state, role, district, locality").eq("active", false).gte("last_synced_at", new Date(t0 - 26 * 3_600_000).toISOString()));
  let replaced = 0;
  await pool(retired, 6, async (r) => {
    let q = sb.from("legislators").select("id", { count: "exact", head: true }).eq("active", true).eq("state", r.state).eq("role", r.role);
    if (r.district) q = q.eq("district", r.district);
    if (r.locality) q = q.eq("locality", r.locality);
    const { count, error } = await q;
    if (!error && count) replaced++;
  });

  // 4. Off the letters: saved lists, letters waiting to go out, committees.
  const lists = must(await sb.from("campaigns").select("id, slug, target_legislator_ids").eq("active", true).not("target_legislator_ids", "is", null));
  const waiting = must(await sb.from("campaign_send_batch_items").select("id, legislator_id").eq("status", "pending").limit(1000));
  const named = [...new Set([...lists.flatMap((c) => c.target_legislator_ids), ...waiting.map((w) => w.legislator_id)])];
  const inactive = new Map((await byIds(named, (ids) => sb.from("legislators").select("id, state, role, district, locality").eq("active", false).in("id", ids))).map((r) => [r.id, r]));
  for (const { r } of leaving) inactive.set(r.id, r);
  const seatKey = (r) => `${r.state}|${r.role}|${r.district ?? ""}|${r.locality ?? ""}`, holders = new Map();
  const wide = [...new Set(lists.filter((c) => c.target_legislator_ids.length >= WHOLE_LIST).flatMap((c) => c.target_legislator_ids).map((id) => inactive.get(id)).filter((r) => r?.district).map((r) => `${r.state}|${r.role}`))];
  await pool(wide, 6, async (k) => {
    const [state, role] = k.split("|");
    // The newest first: in a district with several seats, the newcomer is the one who took the empty one.
    for (const r of must(await sb.from("legislators").select("id, state, role, district, locality").eq("active", true).eq("state", state).eq("role", role).order("created_at", { ascending: false }).limit(1000))) (holders.get(seatKey(r)) ?? holders.set(seatKey(r), []).get(seatKey(r))).push(r.id);
  });
  const lines = lists.map((c) => ({ ...c, keep: savedList(c.target_legislator_ids, inactive, (r) => (r.district && holders.get(seatKey(r))) || []) }));
  const trims = lines.filter((c) => c.keep.some((id) => !c.target_legislator_ids.includes(id)) || c.keep.length !== c.target_legislator_ids.length);
  const stopped = waiting.filter((w) => inactive.has(w.legislator_id));
  const offCommittees = [...new Set([...retired.map((r) => r.id), ...gone])];

  // 5. New people and what their records still lack.
  const fresh = await readAll(() => sb.from("legislators").select("id, full_name, role, district, email, phone, office_address, website, portrait_url, party, openstates_id").eq("active", true).in("level", ["state", "federal"]).gte("created_at", new Date(t0 - NEW_DAYS * 86_400_000).toISOString()));
  const seated = new Set((await byIds(fresh.map((r) => r.id), (ids) => sb.from("legislator_committees").select("legislator_id").in("legislator_id", ids).limit(1000), 50)).map((c) => c.legislator_id));
  const fills = [];
  const wants = new Map(fresh.filter((r) => r.openstates_id && (!r.website || !r.portrait_url || !r.party)).map((r) => [r.openstates_id, r]));
  if (wants.size) await attempt("openstates/people", async () => {
    const files = await collectFromTarball(PEOPLE_TARBALL, /\/data\/[a-z]{2}\/legislature\/.*\.yml$/i);
    for (const text of files.values()) {
      const id = text.match(/^id:\s*(\S+)/m)?.[1];
      const r = wants.get(id);
      if (!r) continue;
      const doc = yaml.load(text), patch = {};
      const party = Array.isArray(doc.party) ? (doc.party.find((p) => !p.end_date) ?? doc.party[0])?.name : null;
      const site = (doc.links ?? []).map((l) => l?.url).find((u) => { try { return /\.gov$|\.us$|legis|senate|house|assembly/i.test(new URL(u).hostname); } catch { return false; } });
      if (!r.party && party) patch.party = party;
      if (!r.website && site) patch.website = site;
      if (!r.portrait_url && /^https:\/\//.test(doc.image ?? "")) Object.assign(patch, { portrait_url: doc.image, portrait_source: "openstates", portrait_synced_at: startedAt });
      if (Object.keys(patch).length) { fills.push({ r, patch }); Object.assign(r, patch); }
    }
  });
  const missing = new Map(fresh.map((r) => [r.id, missingDetails(r, { committees: seated.has(r.id) })]).filter(([, m]) => m.length));

  // Follow-ups: one open row per person and kind, changed only when what it says changes.
  const followups = await readAll(() => sb.from("official_followups").select("id, legislator_id, kind, detail, first_on, closed_on"));
  const was = new Map(followups.map((f) => [`${f.kind}|${f.legislator_id}`, f]));
  const notes = [];
  const say = (kind, id, detail) => {
    const f = was.get(`${kind}|${id}`), going = f && !f.closed_on;
    if (!going || f.detail !== detail) notes.push({ legislator_id: id, kind, detail, first_on: going ? f.first_on : today, last_on: today, closed_on: null });
  };
  for (const r of open) say("not_confirmed", r.id, reasons.get(r.id));
  for (const [id, m] of missing) say("missing_details", id, m.join(", "));
  for (const p of reports) if (!missing.has(p.legislator_id)) say("missing_details", p.legislator_id, "a member says to write to another address (see Address reports)");
  const stillOpen = new Set([...open.map((r) => `not_confirmed|${r.id}`), ...missing.keys().map((id) => `missing_details|${id}`), ...reports.map((p) => `missing_details|${p.legislator_id}`)]);
  const closing = followups.filter((f) => !f.closed_on && !stillOpen.has(`${f.kind}|${f.legislator_id}`)).map((f) => f.id);

  // Report.
  const why = new Map();
  for (const r of open) { const k = reasons.get(r.id).replace(/\s*\(.*$/, "").replace(/^.* won this seat;/, "a winner is known;").replace(/the \S+ change/, "the change"); why.set(k, (why.get(k) ?? 0) + 1); }
  const ended = open.filter((r) => r.term_end_date && r.term_end_date <= today);
  console.log(`due ${due.length}: staying ${staying.length}, not confirmed ${open.length} (${ended.length} past their end date) · left their own page ${leaving.length}${heldLeft ? ` (held: ${left.length} at once)` : ""} · retired since yesterday ${retired.length}, ${replaced} with someone in the seat`);
  for (const [k, n] of [...why].sort((a, b) => b[1] - a[1])) console.log(`  ? ${n} × ${k}`);
  for (const r of VERBOSE ? open : ended) console.log(`    ${r.state} ${r.role} ${r.locality ?? r.district ?? ""} ${r.full_name} (end ${r.term_end_date ?? "none"}): ${reasons.get(r.id)}`);
  for (const { r, url } of left) console.log(`  - ${r.locality} ${r.full_name}: not on ${url}`);
  for (const c of trims) console.log(`  ✉ ${c.slug}: ${c.target_legislator_ids.length} → ${c.keep.length} (off ${c.target_legislator_ids.filter((id) => inactive.has(id)).length}, new in those seats ${c.keep.filter((id) => !c.target_legislator_ids.includes(id)).length})`);
  const lack = new Map(); for (const m of missing.values()) for (const k of m) lack.set(k, (lack.get(k) ?? 0) + 1);
  console.log(`new in ${NEW_DAYS} days ${fresh.length}: ${fills.length} filled, ${missing.size} still missing something (${[...lack].map(([k, n]) => `${k} ${n}`).join(", ") || "nothing"})`);
  console.log(`letters waiting for people who left ${stopped.length} · follow-ups to write ${notes.length}, to close ${closing.length}`);

  let wrote = 0;
  if (APPLY) {
    const byPatch = new Map(), pageSeen = new Set(listed.map((r) => r.id));
    for (const r of staying) {
      const patch = { ...first.get(r.id).patch };
      if (pageSeen.has(r.id)) Object.assign(patch, { last_confirmed_at: startedAt, last_synced_at: startedAt, confirmed_by: r.confirmed_by });
      const k = JSON.stringify(patch);
      (byPatch.get(k) ?? byPatch.set(k, []).get(k)).push(r.id);
    }
    const writes = [...byPatch].flatMap(([k, ids]) => Array.from({ length: Math.ceil(ids.length / 150) }, (_, i) => [JSON.parse(k), ids.slice(i * 150, i * 150 + 150)]));
    await pool(writes, 6, ([patch, ids]) => attempt("next check", async () => { wrote += must(await sb.from("legislators").update(patch, { count: "exact" }).in("id", ids).eq("active", true)) ?? 0; }));
    if (misses.length) await attempt("page misses", async () => must(await sb.from("official_roster_checks").upsert(misses, { onConflict: "legislator_id" })));
    const back = listed.map((r) => r.id);
    for (let i = 0; i < back.length; i += 150) await attempt("listed again", async () => must(await sb.from("official_roster_checks").update({ cleared_on: today, updated_at: startedAt }).in("legislator_id", back.slice(i, i + 150)).is("cleared_on", null)));
    for (const { r, url, row } of leaving) await attempt(r.full_name, () => retire(sb, r.id, { day: r.term_end_date && r.term_end_date <= today ? r.term_end_date : row.first_missed_on, why: `their own official page no longer names them (${url}, ${row.misses} reads since ${row.first_missed_on})`, by: "settle-officials", today }));
    if (requeue.size) await attempt("roster queue", async () => {
      const owner = must(await sb.from("profiles").select("id").eq("is_owner", true).single());
      let sent = 0;
      for (const r of [...requeue.values()].filter((x) => x.locality)) {
        if (sent >= MAX_QUEUE) break;
        const mine = must(await sb.from("local_rep_requests").select("id, status").eq("user_id", owner.id).eq("state", r.state).eq("locality", r.locality).eq("level", r.level).limit(1))[0];
        if (mine?.status === "pending") continue;
        sent++;
        must(mine ? await sb.from("local_rep_requests").update({ status: "pending", resolved_at: null, source: "roster_refresh" }).eq("id", mine.id)
          : await sb.from("local_rep_requests").insert({ user_id: owner.id, state: r.state, locality: r.locality, level: r.level, status: "pending", source: "roster_refresh" }));
      }
    });
    for (const c of trims) await attempt(c.slug, async () => must(await sb.from("campaigns").update({ target_legislator_ids: c.keep }).eq("id", c.id)));
    if (stopped.length) await attempt("waiting letters", async () => must(await sb.from("campaign_send_batch_items").update({ status: "skipped", error: "No longer in office" }).in("id", stopped.map((w) => w.id)).eq("status", "pending")));
    for (let i = 0; i < offCommittees.length; i += 150) await attempt("committees", async () => must(await sb.from("legislator_committees").delete().in("legislator_id", offCommittees.slice(i, i + 150))));
    await pool(fills, 6, ({ r, patch }) => attempt(r.full_name, async () => { must(await sb.from("legislators").update(patch).eq("id", r.id)); wrote++; }));
    for (let i = 0; i < notes.length; i += 500) await attempt("follow-ups", async () => must(await sb.from("official_followups").upsert(notes.slice(i, i + 500), { onConflict: "legislator_id,kind" })));
    for (let i = 0; i < closing.length; i += 150) await attempt("follow-ups closed", async () => must(await sb.from("official_followups").update({ closed_on: today }).in("id", closing.slice(i, i + 150))));
  }
  for (const e of errors.slice(0, 10)) console.log(`  ! ${e}`);
  const summary = `due ${due.length} · staying ${staying.length} · replaced ${replaced} · left, seat empty ${retired.length - replaced + leaving.length} · not confirmed ${open.length} (${ended.length} past their end date, ${overdue.length} waiting over ${OVERDUE} days: ${[...why].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, n]) => `${n} ${k}`).join("; ") || "none"}) · saved lists updated ${trims.length} · letters stopped ${stopped.length} · new people ${fresh.length}, ${missing.size} missing details · ${errors.length} failed · ${Math.round((Date.now() - t0) / 1000)}s`;
  console.log(`${APPLY ? "" : "DRY RUN, nothing written. "}${summary}`);
  await telemetry(errors.length || heldLeft ? "error" : wrote ? "success" : "empty", errors.length ? `${summary} | ${errors.slice(0, 5).join(" | ")}` : summary, wrote);
}

try { await main(); } catch (e) { await telemetry("error", `stopped: ${e.message}`); throw e; }
