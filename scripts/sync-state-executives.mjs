#!/usr/bin/env node
/**
 * sync-state-executives.mjs — keyless state executives (PR-K).
 *
 * Governors, lieutenant governors, attorneys general, and secretaries of
 * state for all 50 states + DC, from the openstates/people GitHub repo
 * (public YAML, clerk-grade, no key, no rate limit — one tarball download).
 * This fills the only gap 5Calls would have covered, without the manually
 * approved API key that whole effort exists to avoid.
 *
 * Sync semantics per (state, role): the YAML is truth. The current holder
 * is inserted/updated; any other active row for that seat is deactivated —
 * self-healing across elections.
 *
 * The office's own website breaks ties (scripts/lib/office-site.mjs). The
 * roster lags on changes between elections: Ohio's attorney general resigned
 * on 2026-06-07 and openstates still listed him in November, so every weekly
 * run put him back. Each seat's homepage is read; when it names someone else
 * after the title and never mentions the roster's holder, that person holds
 * the seat, the roster's holder is retired, and the seat's pending election
 * row points at the person actually leaving. More than MAX_SITE_SWAPS such
 * seats in one run means a page format broke, not the offices: none applied.
 *
 * AFTER A TERM ENDS openstates drops the office until someone enters the new
 * holder: on 2026-12-22 Alaska's governor of 12-07 was still the old one here,
 * because an office missing from the roster was never looked at. An office we
 * list and the roster does not is read from its own website too, and while
 * anyone is past their end date the job runs every night, not weekly. Changes
 * on a handover day do not count toward MAX_SITE_SWAPS (some 60 offices change
 * hands in January 2027).
 *
 * Self-gates to WEEKLY (executives change rarely; the tarball is ~50MB):
 * skips when the last successful run is younger than 6 days, so it can sit
 * in the nightly chassis. Telemetry: scraper_runs source
 * state_executives_sync.
 *
 *   node --env-file=.env.local scripts/sync-state-executives.mjs
 *   node --env-file=.env.local scripts/sync-state-executives.mjs --force --dry-run
 *   # an office whose site can't be read, confirmed by a person: two pages on different sites must name them with the title
 *   node --env-file=.env.local scripts/sync-state-executives.mjs --holder "AK|lt_governor|Zac Johnson|2026-12-07" --source <url> --source <url>
 */
import { createClient } from "@supabase/supabase-js";
import { createRequire } from "node:module";
// The tar reader and the date/role helpers were written here and now live in
// lib/openstates-people.mjs, shared with backfill-state-term-dates.mjs. One
// copy, so a fix to the tar walk reaches both consumers.
import { PEOPLE_TARBALL, collectFromTarball, toIsoDay as toIso } from "./lib/openstates-people.mjs";
import { officeAddress, officeCheck, givenNameSet, pageNamesHolder } from "./lib/office-site.mjs";
import { samePerson } from "./lib/term-calendar.mjs";
import { confirmSeen } from "./lib/official-due.mjs";

const require = createRequire(import.meta.url);
// js-yaml ships as gray-matter's engine — pinned via package-lock.
const yaml = require("js-yaml");

const PATH_RE = /\/data\/([a-z]{2})\/executive\/[^/]+\.yml$/;
// openstates/people uses "governor" / "lt_governor" / "attorney general" /
// "secretary of state" as the role `type`. lt-gov is the odd one (underscore,
// no space) — accept both spellings so a future format change can't silently
// drop all 45 lieutenant governors again.
const ROLE_MAP = new Map([
  ["governor", "governor"],
  ["lt_governor", "lt_governor"],
  ["lieutenant governor", "lt_governor"],
  ["attorney general", "attorney_general"],
  ["secretary of state", "secretary_of_state"],
]);

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const FORCE = args.includes("--force");
const UA = "iKratom-RosterCensus/1.0 (+https://www.ikratom.org; support@ikratom.org)";
const OFF_LIMITS = /(^|\.)(state\.nv\.us|nv\.gov|ballotpedia\.org)$/i; // owner rule
const MAX_SITE_SWAPS = 5;

const sb = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } },
);
const t0 = Date.now();
const NOW = () => new Date().toISOString();

const ROLES = [...new Set(ROLE_MAP.values())];
const todayEastern = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const { data: listed, error: listedError } = await sb.from("legislators").select("id, state, role, full_name, website, term_end_date, verify_by")
  .eq("level", "state").eq("active", true).in("role", ROLES);
if (listedError) throw listedError;
const overdue = listed.filter((r) => r.verify_by <= todayEastern); // due a check (migration 0371)

const TITLE = { governor: "Governor", lt_governor: "Lieutenant Governor", attorney_general: "Attorney General", secretary_of_state: "Secretary of State" };
let inserted = 0, updated = 0, deactivated = 0, siteSwapped = 0;
const today = NOW().slice(0, 10);
const { data: everyone, error: everyoneError } = await sb.from("legislators").select("id, state, role, full_name, active, email, phone, term_end_date").eq("level", "state").in("role", ROLES).limit(1000);
if (everyoneError || everyone.length >= 1000) throw everyoneError ?? new Error("over 1,000 statewide rows: page this read");

if (args.includes("--holder")) {
  const [state, role, name, start] = args[args.indexOf("--holder") + 1].split("|");
  const urls = args.flatMap((a, i) => (args[i - 1] === "--source" ? [a] : []));
  if (!ROLES.includes(role) || !name || !/^\d{4}-\d{2}-\d{2}$/.test(start ?? "") || start > todayEastern) throw new Error("--holder ST|role|Full Name|YYYY-MM-DD, a day that has come");
  if (new Set(urls.map((u) => new URL(u).hostname.split(".").slice(-2).join("."))).size < 2) throw new Error("two --source pages on different sites");
  if (urls.some((u) => OFF_LIMITS.test(new URL(u).hostname))) throw new Error("not a source we read");
  for (const u of urls) {
    const res = await fetch(u, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(20000) });
    if (!res.ok || !pageNamesHolder(await res.text(), role, name)) throw new Error(`${u} (${res.status}) does not name ${name} as ${TITLE[role]}`);
  }
  const mine = listed.find((r) => r.state === state && r.role === role);
  await officeHolder({ state, role, full_name: mine?.full_name ?? "nobody", website: mine?.website && !/member/i.test(mine.website) ? mine.website : null, term_end_date: null, lapsed: true, start, line: `- Took office ${start}: ${urls.join(" and ")} (read ${todayEastern}).`, office: { name, url: urls[0] } }, TITLE[role], everyone.filter((r) => r.state === state && r.role === role));
  console.log(`${state} ${role}: ${name}. added ${inserted}, retired ${deactivated}${DRY ? " [dry-run]" : ""}`);
  process.exit(0);
}

// Weekly self-gate — lives in the nightly chassis but only works Sundays-ish,
// or any night someone is due a check.
if (!FORCE && !overdue.length) {
  // Exclude dry-run rows from the gate — a dry-run must never count as a real
  // sync (it would defer the next real run by the weekly window).
  const { data } = await sb.from("scraper_runs")
    .select("finished_at").eq("source", "state_executives_sync").eq("status", "success")
    .not("notes", "ilike", "%[dry-run]%")
    .order("finished_at", { ascending: false }).limit(1);
  const last = data?.[0]?.finished_at ? new Date(data[0].finished_at).getTime() : 0;
  if (last && Date.now() - last < 6 * 864e5) {
    console.log(`state-executives: last sync ${((Date.now() - last) / 864e5).toFixed(1)}d ago — weekly gate, skipping (--force overrides).`);
    process.exit(0);
  }
}

console.log("state-executives: downloading openstates/people tarball…");
let files;
try {
  files = await collectFromTarball(PEOPLE_TARBALL, PATH_RE);
} catch (e) {
  console.error(`✗ tarball fetch/parse failed: ${e.message}`);
  try {
    await sb.from("scraper_runs").insert({
      source: "state_executives_sync", started_at: new Date(t0).toISOString(), finished_at: NOW(),
      status: "fail", rows_updated: 0, notes: `tarball: ${e.message}`.slice(0, 300),
    });
  } catch { /* best-effort */ }
  process.exit(1);
}
console.log(`  ${files.size} executive YAML file(s) found`);

const current = []; // { state, role, full_name, party, phone, website, term_end_date, sourcePath }
for (const [path, text] of files) {
  const st = path.match(PATH_RE)?.[1]?.toUpperCase();
  let doc;
  try { doc = yaml.load(text); } catch { continue; }
  if (!st || !doc?.name || !Array.isArray(doc.roles)) continue;
  const activeRole = doc.roles.find((r) => {
    if (!ROLE_MAP.has(String(r?.type ?? "").toLowerCase())) return false;
    const end = toIso(r.end_date);
    const start = toIso(r.start_date);
    if (end && end < today) return false;       // term ended
    if (start && start > today) return false;    // elected but not yet sworn in
    return true;
  });
  if (!activeRole) continue;
  const office = (doc.offices ?? []).find((o) => o?.voice) ?? (doc.offices ?? [])[0] ?? {};
  // Contact channel (the LA-campaign gap: every executive used to sync with
  // email=NULL because we never read these fields). Precedence:
  //   1. a real inbox from the YAML `email` field (or an office email)
  //   2. an explicit contact-page/webform link from `links` — stored in the
  //      email column as an http URL (the sync-congress convention; all send
  //      paths detect `startsWith('http')` and render a contact-form flow)
  // A bare homepage is NOT treated as a contact form — the UI falls back to
  // `website` with honest labeling instead.
  const rawEmail = String(doc.email ?? office.email ?? "").trim();
  // Only accept a link that clearly means "reach the official". Deliberately
  // NOT matching bare "feedback"/"write"/"forms" — those hit gov-site footer
  // links like "Website feedback" or "disclosure forms" and would be stored as
  // the office's contact channel (a wrong destination for advocates). Matches
  // real patterns: '…/contact/', note 'webform', '…/contact-form', '…/email-the-governor'.
  const contactLink = (doc.links ?? []).find((l) => {
    const hay = `${l?.note ?? ""} ${l?.url ?? ""}`.toLowerCase();
    return /^https?:\/\//i.test(String(l?.url ?? ""))
      && /\bcontact\b|contact-?(us|the|form)|webform|constituent|email-?(the|us|your)|share-?your-?(views|opinion|story)/i.test(hay)
      && !/website.?feedback|report.?a.?(problem|bug)|technical|disclosure/i.test(hay);
  })?.url ?? null;
  current.push({
    state: st,
    role: ROLE_MAP.get(String(activeRole.type).toLowerCase()),
    full_name: String(doc.name).trim(),
    party: (Array.isArray(doc.party) ? doc.party[0]?.name : null) ?? null,
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) ? rawEmail : contactLink,
    phone: office.voice ?? null,
    website: (doc.links ?? [])[0]?.url ?? null,
    term_end_date: toIso(activeRole.end_date),
    sourcePath: path.replace(/^[^/]+\//, ""), // strip the tarball root dir
  });
}
// Dedup by (state, role): a person can carry two overlapping role entries
// (consecutive terms) → two parse hits for the same seat. Keep the one with
// the latest term_end_date (null = current/open-ended = wins).
const bySeat = new Map();
const termRank = (d) => (d ? Date.parse(d) || 0 : Infinity);
for (const ex of current) {
  const key = `${ex.state}|${ex.role}`;
  const prev = bySeat.get(key);
  if (!prev || termRank(ex.term_end_date) > termRank(prev.term_end_date)) bySeat.set(key, ex);
}
const seats = [...bySeat.values()];
console.log(`  ${current.length} parsed → ${seats.length} unique seat(s) after dedup`);

// Offices we list that the roster has dropped: only the office's own website can say who holds them.
for (const r of listed) if (!bySeat.has(`${r.state}|${r.role}`)) {
  const ex = { state: r.state, role: r.role, full_name: r.full_name, website: r.website, term_end_date: null, lapsed: true };
  bySeat.set(`${r.state}|${r.role}`, ex);
  seats.push(ex);
}
const lapsed = seats.filter((ex) => ex.lapsed);
if (lapsed.length) console.log(`  ${lapsed.length} office(s) the roster no longer lists: ${lapsed.map((ex) => `${ex.state} ${ex.role}`).join(", ")}`);
// Offices whose handover day came in the last 60 days: a new name there is expected.
const { data: handed } = await sb.from("seat_elections").select("state, office").in("office", ROLES)
  .lte("handover_date", todayEastern).gte("handover_date", new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10));
const dueSeats = new Set((handed ?? []).map((x) => `${x.state}|${x.office}`));

// ── The office's own website: who does it name? ────────────────────────────
const givenNames = await (async () => {
  const names = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from("legislators").select("full_name").range(from, from + 999);
    if (error || !data?.length) break;
    names.push(...data.map((r) => r.full_name));
    if (data.length < 1000) break;
  }
  return givenNameSet(names);
})();
let siteRead = 0, siteUnread = 0;
async function readOffice(ex) {
  let host = "";
  try { host = new URL(ex.website).hostname; } catch { return; }
  if (!/^https?:/i.test(ex.website) || OFF_LIMITS.test(host)) return;
  try {
    const read = (url) => fetch(url, { headers: { "user-agent": UA }, redirect: "follow", signal: AbortSignal.timeout(15000) });
    // A stored inner page that is gone: the office's front page.
    const res = await read(ex.website).catch((e) => { if (new URL(ex.website).pathname === "/") throw e; return read(`https://${host}/`); });
    if (!res.ok) { siteUnread++; return; }
    const html = (await res.text()).slice(0, 2_000_000);
    siteRead++;
    ex.office = { ...officeCheck({ rosterName: ex.full_name, html, role: ex.role, givenNames }), url: res.url || ex.website };
  } catch { siteUnread++; }
}
const queue = [...seats]; // each is a different office's server
await Promise.all(Array.from({ length: 16 }, async () => { for (let ex; (ex = queue.shift());) await readOffice(ex); }));
const others = seats.filter((ex) => ex.office?.verdict === "names-other");
const unexpected = others.filter((ex) => !dueSeats.has(`${ex.state}|${ex.role}`));
const siteBroke = unexpected.length > MAX_SITE_SWAPS;
console.log(`  office sites read ${siteRead}, unread ${siteUnread}; naming someone else: ${others.length}${siteBroke ? ` (over ${MAX_SITE_SWAPS}: a format break, none applied)` : ""}`);
for (const ex of others) console.log(`    [${ex.state}] ${ex.role}: roster ${ex.full_name} · office site names ${ex.office.name} (${ex.office.url})`);

// Seen in office: the office's own page gives them the title, or openstates/people lists them (good until the term's end only).
if (!DRY) {
  const by = new Map();
  for (const ex of seats) {
    // The site naming somebody else confirms them, if they are the one we list by now.
    const other = ex.office?.verdict === "names-other", name = other ? ex.office.name : ex.full_name;
    const mine = everyone.find((r) => r.active && r.state === ex.state && r.role === ex.role && samePerson(r.full_name, name));
    const word = (other && !siteBroke) || ex.office?.titled ? ex.office.url : ex.lapsed || other ? null : "openstates/people";
    if (mine && word) (by.get(word) ?? by.set(word, []).get(word)).push(mine.id);
  }
  let seen = 0;
  for (const [word, ids] of by) seen += await confirmSeen(sb, ids, word, todayEastern);
  console.log(`  confirmed ${seen} who were due`);
}

for (const ex of seats) {
  const title = TITLE[ex.role];
  const rows = everyone.filter((r) => r.state === ex.state && r.role === ex.role);
  if (ex.office?.verdict === "names-other" && !siteBroke) {
    await officeHolder(ex, title, rows ?? []);
    continue;
  }
  if (ex.lapsed) { // nobody new named: the person we list stays listed
    if (DRY) console.log(`  · [${ex.state}] ${title}: ${ex.full_name} (not on the roster; office site: ${ex.office ? `${ex.office.verdict}${ex.office.why ? `, ${ex.office.why}` : ""}` : "unread"})`);
    continue;
  }
  const matching = (rows ?? []).find((r) => r.full_name.toLowerCase() === ex.full_name.toLowerCase());
  const stale = (rows ?? []).filter((r) => r.active && r.full_name.toLowerCase() !== ex.full_name.toLowerCase());

  if (DRY) {
    const channel = !ex.email ? "no contact channel" : ex.email.startsWith("http") ? `form: ${ex.email}` : `email: ${ex.email}`;
    console.log(`  · [${ex.state}] ${title}: ${ex.full_name}${matching ? " (update)" : " (insert)"}${stale.length ? ` + deactivate ${stale.length}` : ""} — ${channel}`);
    continue;
  }
  const sources = `- openstates/people (clerk-grade public roster): https://github.com/openstates/people/blob/main/${ex.sourcePath}`;
  if (matching) {
    const { error } = await sb.from("legislators").update({
      party: ex.party, phone: ex.phone, website: ex.website,
      // openstates often drops the end date when it lists the new term: the one we worked out stays.
      term_end_date: ex.term_end_date ?? (matching.term_end_date > todayEastern ? matching.term_end_date : null), title, active: true,
      verified_sources_md: sources, last_synced_at: NOW(),
      // Only write email when the YAML yielded a channel — never clobber a
      // manually-entered address with null.
      ...(ex.email ? { email: ex.email } : {}),
    }).eq("id", matching.id);
    if (error) { console.log(`  ✗ [${ex.state}] ${title} update: ${error.message.slice(0, 80)}`); continue; }
    updated++;
  } else {
    const { error } = await sb.from("legislators").insert({
      full_name: ex.full_name, state: ex.state, role: ex.role, level: "state",
      title, party: ex.party, phone: ex.phone, website: ex.website,
      email: ex.email ?? null,
      term_end_date: ex.term_end_date, active: true,
      verified_sources_md: sources, last_synced_at: NOW(),
    });
    if (error) { console.log(`  ✗ [${ex.state}] ${title} insert: ${error.message.slice(0, 80)}`); continue; }
    inserted++;
  }
  if (stale.length) {
    await sb.from("legislators").update({ active: false, last_synced_at: NOW() }).in("id", stale.map((r) => r.id));
    deactivated += stale.length;
  }
}

/**
 * The office's site names someone the roster doesn't. That person holds the
 * seat: activate their row (or add one), retire every other active row for the
 * seat, and point the seat's pending election at the person really leaving.
 */
async function officeHolder(ex, title, rows) {
  const name = ex.office.name;
  const line = ex.line ?? `- The office's own website names ${name} (${ex.office.url}, read ${today}); openstates/people ${ex.lapsed ? "no longer lists the office" : `still lists ${ex.full_name}`}`;
  const holder = rows.find((r) => samePerson(r.full_name, name));
  const leaving = rows.filter((r) => r.active && r.id !== holder?.id);
  if (DRY) {
    console.log(`  · [${ex.state}] ${title}: ${name}${holder ? (holder.active ? " (keep)" : " (re-activate)") : " (insert)"} + retire ${leaving.map((r) => r.full_name).join(", ") || "nobody"} (office site)`);
    return;
  }
  // The office's inbox and phone stay with the office.
  const before = leaving[0], email = officeAddress(before?.email, before?.full_name ?? "");
  let holderId = holder?.id;
  if (holder && !holder.active) {
    const { data: cur } = await sb.from("legislators").select("verified_sources_md").eq("id", holder.id).maybeSingle();
    const { error } = await sb.from("legislators").update({
      active: true, last_synced_at: NOW(),
      verified_sources_md: [cur?.verified_sources_md, line].filter(Boolean).join("\n"),
    }).eq("id", holder.id);
    if (error) { console.log(`  ✗ [${ex.state}] ${title} re-activate: ${error.message.slice(0, 80)}`); return; }
    updated++;
  } else if (!holder) {
    const { data, error } = await sb.from("legislators").insert({
      full_name: name, state: ex.state, role: ex.role, level: "state", title,
      website: ex.website, term_start_date: ex.start ?? null, term_end_date: ex.term_end_date, active: true, email, phone: before?.phone ?? null,
      verified_sources_md: [line, before?.phone || email ? `- Phone${email ? " and inbox" : ""}: the office's, as listed for ${before.full_name}` : null].filter(Boolean).join("\n"), last_synced_at: NOW(),
    }).select("id").single();
    if (error) { console.log(`  ✗ [${ex.state}] ${title} insert: ${error.message.slice(0, 80)}`); return; }
    holderId = data.id;
    inserted++;
  }
  for (const r of leaving) {
    const { data: cur } = await sb.from("legislators").select("verified_sources_md").eq("id", r.id).maybeSingle();
    await sb.from("legislators").update({
      active: false, last_synced_at: NOW(),
      verified_sources_md: [cur?.verified_sources_md, ex.line ? `- Left office; ${name} holds it now. ${ex.line.slice(2)}` : `- Left office: the office's own website names ${name} (${ex.office.url}, read ${today})`].filter(Boolean).join("\n"),
    }).eq("id", r.id).eq("active", true);
    deactivated++;
  }
  if (holderId && leaving.length) {
    await sb.from("seat_elections").update({ incumbent_id: holderId, incumbent_name: name, updated_at: NOW() })
      .eq("state", ex.state).eq("office", ex.role).in("incumbent_id", leaving.map((r) => r.id))
      .in("status", ["on_ballot", "needs_review", "successor_elected"]).gt("handover_date", todayEastern);
    // The handover this swap completes.
    const { data: done } = await sb.from("seat_elections").select("id, result_sources").eq("state", ex.state).eq("office", ex.role)
      .in("incumbent_id", leaving.map((r) => r.id)).in("status", ["on_ballot", "needs_review", "successor_elected"]).lte("handover_date", todayEastern);
    for (const s of done ?? []) await sb.from("seat_elections").update({
      status: "swapped", winner_id: holderId, winner_name: name, review_reason: null, updated_at: NOW(),
      result_sources: [...new Set([...(s.result_sources ?? []), `office-site:${todayEastern}`])],
    }).eq("id", s.id);
  }
  siteSwapped++;
}

console.log(`\nDone. inserted=${inserted} updated=${updated} deactivated=${deactivated} office-site=${siteSwapped}${DRY ? " [dry-run]" : ""}`);
// A dry-run writes NO telemetry — otherwise it poisons the weekly gate above
// (a [dry-run] success row would defer the next real sync). Belt + braces:
// the gate also excludes [dry-run] notes.
if (!DRY) {
  try {
    await sb.from("scraper_runs").insert({
      source: "state_executives_sync",
      started_at: new Date(t0).toISOString(),
      finished_at: NOW(),
      status: seats.length === 0 ? "fail" : "success",
      rows_updated: inserted + updated,
      notes: `seats=${seats.length} inserted=${inserted} updated=${updated} deactivated=${deactivated} · office sites read ${siteRead}/${seats.length}, naming someone else ${others.length}${lapsed.length ? `, off the roster ${lapsed.length}` : ""}${siteBroke ? " (format break, none applied)" : `, applied ${siteSwapped}`}`,
    });
  } catch { /* best-effort */ }
}
process.exit(0);
