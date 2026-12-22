/**
 * check-official-rosters.mjs — read every state chamber's own member list,
 * daily. The officials-turnover engine's second source and its year-round
 * census. Rules: scripts/lib/official-roster.mjs. Table: migration 0339.
 *
 * Why (2026-11-27): after the 2026 general, openstates/people had not updated
 * FL, IN, TN, SC, AL, DE, HI or OK since October, and it was the only second
 * source the handover would accept. 167 seats sat past their handover day:
 * outgoing members still got letters, new members were missing. The chambers'
 * own sites already listed the newcomers.
 *
 * For each chamber: the pages openstates/people cites as its member list, plus
 * a few seeds, fetched plainly with an honest User-Agent (a page built by
 * JavaScript, or one that refuses us, is skipped and reported). A page counts
 * only if it lists at least a fifth of the members we expect to stay, and the
 * pages together VOUCH for the chamber only when they list 85% of them.
 *
 * WHO SITS WHERE (2026-12-22). Most lists also say which district each member
 * holds. official-list.mjs learns the layout from the members we know and
 * reads the list seat by seat; official-seats.mjs decides whether the list is
 * today's (not last term's, not next term's) and what it says about each
 * seat: stays, replaced, new, left, or printed as vacant. That settles the
 * seats nobody ever stored a winner for, which until then kept their old
 * members and pulled whole chambers under the 85%. Members whose own seat is
 * past its day with no known winner no longer count toward that 85%.
 *
 * For a vouched chamber whose list has no districts (or is too short):
 *   SEATS. Each seat past its handover day whose winner is listed and whose
 *   outgoing member is not gets `official-roster:<day>` in result_sources, the
 *   page URL, and the winner's address if the page prints exactly one that is
 *   theirs. turnover-swap.mjs then retires the outgoing member and adds the
 *   new one. Winner and outgoing member both listed = the page isn't updated
 *   yet: hold.
 *   CENSUS. A member we list as active, not leaving, and missing from the
 *   page goes in official_roster_checks with a count of days in a row. A
 *   review list for /admin, never a retirement: the 15% a page may miss are
 *   mostly name spellings.
 *   VACANCIES. A member missing on 7 or more reads in a row gets a
 *   seat_elections row of kind 'vacancy', status 'vacancy_review'
 *   (migration 0342) for an admin to look at. It closes itself when the member
 *   is listed again or leaves our roster. Nobody is retired on an absence.
 *   A seat that does fall vacant is filled by its special election, which
 *   sync-seat-watch.mjs reads.
 *
 * A special-election or runoff winner (no handover day; certified on the day)
 * is checked from the day of the election.
 *
 * Which pages: those remembered in official_roster_pages (migration 0340)
 * first, then seeds in code, then what openstates/people cites. A page that
 * helps a chamber vouch is remembered; one that stops helping for 14 runs is
 * retired. With --discover (weekly), a chamber that still can't be read gets
 * its home page crawled one level for member lists, and a page that vouches
 * is remembered: the engine re-finds a moved site or a new session's URL
 * (Kansas: /b2025_26/) on its own.
 *
 * Never read: Nevada's legislature site and Ballotpedia (owner rule).
 * Dry run by default. Telemetry: scraper_runs source "official_rosters".
 *   node --env-file=.env.local scripts/check-official-rosters.mjs [--state FL,NH] [--apply] [--discover] [--verbose]
 */
import { createClient } from "@supabase/supabase-js";
import yaml from "js-yaml";
import { PEOPLE_TARBALL, collectFromTarball } from "./lib/openstates-people.mjs";
import { rosterPages, pageKey } from "./lib/roster-emails.mjs";
import { decodeCfEmails } from "./lib/page-text.mjs";
import { pageTokens, indexTokens, vouch, seatEvidence, emailFor, nameOnPage, pastSession, vacancyPlan, SEED_PAGES } from "./lib/official-roster.mjs";
import { readList, districtKey, dropElects } from "./lib/official-list.mjs";
import { feedsFor, feedText, textOfBytes } from "./lib/official-feeds.mjs";
import { seatDecisions, seatWrites, unsettledIncumbents, midTermCap } from "./lib/official-seats.mjs";
import { foldInto } from "./lib/seat-moves.mjs";
import { confirmSeen } from "./lib/official-due.mjs";

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const APPLY = args.includes("--apply");
const DISCOVER = args.includes("--discover"); // weekly: crawl the home page of each chamber we cannot read
const VERBOSE = args.includes("--verbose");
const STATES = opt("--state")?.toUpperCase().split(",");
const inState = (q) => (STATES ? q.in("state", STATES) : q);
const SOURCE = "official_rosters";
const UA = "iKratom-RosterCensus/1.0 (+https://www.ikratom.org; support@ikratom.org)";
const OFF_LIMITS = /(^|\.)(state\.nv\.us|nv\.gov|ballotpedia\.org)$/i;
const MIN_PAGE_SHARE = 0.15;  // a page that lists fewer of the chamber is not its member list (a minority caucus page lists ~20%)
const SEED_PAGE_SHARE = 0.05; // a list picked by hand can be one page of several: North Dakota's pages list 16 members each
const MAX_TAGS = 600;         // the biggest real day is a few hundred seats; more means a bad read
const OFFICE = { upper: "state_senate", legislature: "state_senate", lower: "state_house" };
const RETIRE_AFTER = 14;      // runs in a row a remembered page did not help
const LINK_WORDS = /member|legislator|senator|representative|delegate|assembl|roster|directory/i;
const t0 = Date.now();
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

async function telemetry(status, notes, rows = 0) {
  if (!APPLY) return;
  try {
    await sb.from("scraper_runs").insert({ source: SOURCE, started_at: new Date(t0).toISOString(), finished_at: new Date().toISOString(), status, rows_updated: rows, notes: String(notes).slice(0, 500) });
  } catch { /* best-effort */ }
}
async function readAll(build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().order("id").range(from, from + 999);
    if (error) { await telemetry("error", `read: ${error.message}`); throw error; }
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

// 1. The pages openstates/people cites, per chamber.
const RE = /(?:^|\/)data\/(?!us\/)([a-z]{2})\/legislature\/[^/]+\.ya?ml$/i;
let files;
try { files = await collectFromTarball(PEOPLE_TARBALL, RE); } catch (e) { await telemetry("error", `tarball: ${e.message}`); throw e; }
const docs = new Map();
for (const [p, txt] of files) {
  const st = p.match(RE)[1].toUpperCase();
  if (STATES && !STATES.includes(st)) continue;
  let d; try { d = yaml.load(txt); } catch { continue; }
  const role = (d?.roles ?? []).find((r) => !r.end_date) ?? d?.roles?.at(-1);
  const office = OFFICE[role?.type];
  if (office) (docs.get(`${st}-${office}`) ?? docs.set(`${st}-${office}`, []).get(`${st}-${office}`)).push(d);
}

// 2. Ours, and the seats changing hands.
const LEGISLATURE = ["state_senate", "state_house"];
const day = (n) => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10);
const ours = await readAll(() => inState(sb.from("legislators").select("id, state, role, district, full_name, email, party, openstates_id, term_start_date")
  .eq("level", "state").in("role", LEGISLATURE).eq("active", true)));
// Who left lately: a list that still shows them is an old list.
const gone = await readAll(() => inState(sb.from("legislators").select("id, state, role, district, full_name")
  .eq("level", "state").in("role", LEGISLATURE).eq("active", false).gte("last_synced_at", day(-150))));
const allSeats = await readAll(() => inState(sb.from("seat_elections")
  .select("id, state, office, district, seat, kind, election_date, incumbent_id, incumbent_name, winner_id, winner_name, handover_date, status, result_sources, review_reason, sources_md")
  .in("office", LEGISLATURE)));
const { data: calendar, error: calErr } = await sb.from("term_calendar").select("state, office, cycle_year, total_seats, new_term_starts");
if (calErr) { await telemetry("error", `read calendar: ${calErr.message}`); throw calErr; }
const seats = allSeats.filter((s) => ["successor_elected", "needs_review"].includes(s.status) && s.winner_name && (s.handover_date || ["special", "runoff"].includes(s.kind)));
const leaving = new Set(seats.map((s) => s.incumbent_id).filter(Boolean));
// A seat past its day with no winner on record says nothing about whether a page is the chamber's list.
const unsettled = unsettledIncumbents(allSeats, today);
const taken = new Set(ours.map((r) => String(r.email ?? "").trim().toLowerCase()).filter((e) => e.includes("@")));
const byChamber = new Map();
for (const r of ours) (byChamber.get(`${r.state}-${r.role}`) ?? byChamber.set(`${r.state}-${r.role}`, []).get(`${r.state}-${r.role}`)).push(r);

// 3. Read each chamber.
const fetched = new Map();
const headers = { "user-agent": UA, accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.5" };
const bytes = async (url) => Buffer.from(await (await fetch(url, { headers, signal: AbortSignal.timeout(30_000) })).arrayBuffer());
function getPage(spec) {
  const { url, method = "GET", as, office } = spec;
  const k = `${method} ${url} ${as ? `${as} ${office}` : ""} ${spec.seated === false}`;
  if (!fetched.has(k)) fetched.set(k, (async () => {
    try {
      const res = await fetch(url, { method, headers, redirect: "follow", signal: AbortSignal.timeout(30_000) });
      if (!res.ok) return { error: `HTTP ${res.status}` };
      const type = res.headers.get("content-type") ?? "";
      if (type && !as && !/html|text|xml|json|csv|octet-stream/i.test(type)) return { error: `not a page (${type.split(";")[0]})` };
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 24_000_000) return { error: "too big" };
      const html = decodeCfEmails((as ? await feedText(spec, buf, { office, day: today, get: bytes }) : textOfBytes(buf)).slice(0, 8_000_000));
      return { html, page: indexTokens(pageTokens(spec.seated === false ? dropElects(html) : html)) };
    } catch (e) { return { error: e.name === "TimeoutError" ? "timeout" : String(e.message ?? e).slice(0, 60) }; }
  })());
  return fetched.get(k);
}

// Pages remembered from earlier runs.
const { data: learnedRows, error: learnedErr } = await inState(sb.from("official_roster_pages").select("*").is("retired_on", null));
if (learnedErr) { await telemetry("error", `read pages: ${learnedErr.message}`); throw learnedErr; }
const learned = new Map();
for (const p of learnedRows ?? []) (learned.get(`${p.state}-${p.office}`) ?? learned.set(`${p.state}-${p.office}`, []).get(`${p.state}-${p.office}`)).push(p);

// Candidate member lists on a chamber's home pages, one level deep (--discover).
async function discover(key) {
  const origins = new Map();
  for (const d of docs.get(key) ?? []) for (const u of [...(d.links ?? []), ...(d.sources ?? [])].map((x) => x?.url)) {
    try { const o = new URL(u).origin; if (!/wikipedia\.org|ballotpedia/i.test(o)) origins.set(o, (origins.get(o) ?? 0) + 1); } catch { /* not a URL */ }
  }
  const out = new Set();
  for (const [o] of [...origins].sort((a, b) => b[1] - a[1]).slice(0, 2)) {
    if (OFF_LIMITS.test(new URL(o).hostname)) continue;
    const home = await getPage({ url: `${o}/` });
    if (home.error) continue;
    const site = new URL(o).hostname.split(".").slice(-2).join(".");
    for (const m of home.html.matchAll(/href\s*=\s*["']([^"'#]+)["']/gi)) {
      try {
        const u = new URL(m[1].replace(/&amp;/g, "&"), `${o}/`);
        if (/^https?:$/.test(u.protocol) && u.hostname.endsWith(site) && LINK_WORDS.test(u.pathname + u.search) && !/\.(pdf|jpe?g|png|docx?)$/i.test(u.pathname)) out.add(pageKey(u.href));
      } catch { /* not a URL */ }
    }
  }
  return [...out].filter(Boolean).slice(0, 12).map((url) => ({ url, found_by: "discovery" }));
}

const results = [];
const learnedWrites = [];
let discovered = 0;
async function readChamber(key) {
  const members = byChamber.get(key);
  const office = key.slice(3), cal = calendar.find((c) => c.state === key.slice(0, 2) && c.office === office && c.cycle_year === Math.floor(Number(today.slice(0, 4)) / 2) * 2);
  // The term began within 90 days: "Representative-Elect" on the page is the member. Any other day it is someone still waiting.
  const seated = Boolean(cal?.new_term_starts && cal.new_term_starts <= today && cal.new_term_starts >= day(-90));
  const continuing = members.filter((r) => !leaving.has(r.id) && !unsettled.has(r.id));
  // openstates/people keeps second spellings (Omar, Jawaharial): one person, two names.
  const byOcd = new Map((docs.get(key) ?? []).map((d) => [d.id, d]));
  const people = members.map((r) => {
    const d = byOcd.get(r.openstates_id);
    const aliases = d ? [...new Set([d.name, `${d.given_name ?? ""} ${d.family_name ?? ""}`, ...(d.other_names ?? []).map((n) => n?.name)].map((n) => String(n ?? "").trim()).filter((n) => n.includes(" ") && n !== r.full_name))] : [];
    return { id: r.id, name: r.full_name, district: r.district, email: r.email, party: r.party, start: r.term_start_date, aliases };
  });
  const known = people.filter((p) => !leaving.has(p.id) && !unsettled.has(p.id));
  const list = { rows: [], left: [], url: null, kinds: [] };
  const names = continuing.map((r) => r.full_name);
  const year = Number(today.slice(0, 4));
  const seen = new Set();
  const norm = (list) => list
    .map((s) => ({ ...s, method: s.method ?? "GET", url: s.method === "POST" || s.found_by === "feed" ? s.url : pageKey(s.url) }))
    .filter((s) => s.url && !seen.has(`${s.method} ${s.url}`) && seen.add(`${s.method} ${s.url}`))
    .filter((s) => { try { return !OFF_LIMITS.test(new URL(s.url).hostname) && !pastSession(s.url, year); } catch { return false; } });
  const mine = (learned.get(key) ?? []).sort((a, b) => (b.coverage ?? 0) - (a.coverage ?? 0));
  const specs = norm([
    ...feedsFor(key, today, cal?.new_term_starts).map((s) => ({ ...s, office, found_by: "feed" })),
    ...mine.map((p) => ({ url: p.url, method: p.method, found_by: p.found_by })),
    ...(SEED_PAGES[key] ?? []).map((s) => (typeof s === "string" ? { url: s, found_by: "seed" } : { ...s, found_by: "seed" })),
    ...rosterPages(docs.get(key) ?? [], { max: 4 }).map((url) => ({ url, found_by: "openstates" })),
  ]);
  const used = [], tried = [];
  let tokens = [], best = null;
  const tryAll = async (candidates) => {
    for (const spec of candidates) {
      if (best?.coverage >= 0.97 && (list.rows.length >= members.length * 0.97 || used.length >= 4)) break;
      const got = await getPage({ ...spec, seated });
      if (got.error) { tried.push({ spec, why: got.error }); continue; }
      // Names kept in a script or an attribute (Oklahoma, Texas) are on the page too: what the list reader found counts.
      const read = readList(got.html, spec.url, known, { seated });
      const page = read ? indexTokens([...got.page.tokens, "|", ...pageTokens(read.rows.filter((r) => r.name).map((r) => `<li>${r.name}</li>`).join(""))]) : got.page;
      const own = vouch(names, page);
      if (own.coverage < (["seed", "feed"].includes(spec.found_by) ? SEED_PAGE_SHARE : MIN_PAGE_SHARE)) { tried.push({ spec, why: `lists ${Math.round(own.coverage * 100)}%${got.page.tokens.length < 400 ? ", JS-built?" : ""}` }); continue; }
      used.push({ ...spec, ...got, page, coverage: own.coverage });
      if (read) {
        const have = new Set(list.rows.map((r) => `${r.district}|${r.name}`));
        list.rows.push(...read.rows.filter((r) => !have.has(`${r.district}|${r.name}`)).map((r) => ({ ...r, url: spec.url })));
        list.left.push(...read.left); list.url ??= spec.url; list.kinds.push(read.kind);
      }
      tokens = tokens.length ? [...tokens, "|", ...page.tokens] : page.tokens;
      best = vouch(names, indexTokens(tokens));
    }
  };
  await tryAll(specs);
  if (DISCOVER && !best?.vouches) {
    await tryAll(norm(await discover(key)));
    if (best?.vouches) discovered += used.filter((u) => u.found_by === "discovery").length;
  }
  // Remember what helped a vouched chamber; count a miss for a remembered page that did not.
  if (best?.vouches) for (const u of used.filter((x) => x.found_by !== "feed")) learnedWrites.push({ state: key.slice(0, 2), office: key.slice(3), url: u.url, method: u.method, found_by: u.found_by, coverage: Math.min(0.999, Number(u.coverage.toFixed(3))), last_vouched_on: today, last_checked_on: today, misses: 0, retired_on: null });
  for (const p of mine) {
    if (best?.vouches && used.some((u) => u.url === p.url && u.method === p.method)) continue;
    if (!tried.some((x) => x.spec.url === p.url) && !used.some((u) => u.url === p.url)) continue; // not reached this run
    const misses = p.misses + 1;
    learnedWrites.push({ state: p.state, office: p.office, url: p.url, method: p.method, found_by: p.found_by, coverage: p.coverage, last_vouched_on: p.last_vouched_on, last_checked_on: today, misses, retired_on: misses >= RETIRE_AFTER ? today : null });
  }
  const union = tokens.length ? indexTokens(tokens) : null;
  const mySeats = allSeats.filter((s) => s.state === key.slice(0, 2) && s.office === office);
  // A list of next term's members (Missouri in December) cannot vouch by the members who stay; it is still read, to say so.
  const d = (best?.vouches || list.rows.length >= members.length * 0.9) && list.rows.length ? seatDecisions({
    members: people, seats: mySeats, list, onPage: (n) => nameOnPage(n, union), today, totalSeats: cal?.total_seats ?? null,
    former: gone.filter((g) => g.state === key.slice(0, 2) && g.role === office).map((g) => ({ name: g.full_name, district: g.district })),
  }) : null;
  results.push({ key, members, continuing, used, d, list, mySeats, cal, tried: tried.map((x) => `${x.spec.url} (${x.why})`), union, check: best });
}
const keys = [...byChamber.keys()].filter((k) => !k.startsWith("NV")).sort();
{
  // Twelve chambers at a time; each host is still asked for one page at a time.
  const queue = [...keys];
  await Promise.all(Array.from({ length: 12 }, async () => { while (queue.length) await readChamber(queue.shift()); }));
  results.sort((a, b) => (a.key < b.key ? -1 : 1));
}

// 4. Seats and census, vouched chambers only.
const tags = [], holds = [], notYet = [], absent = [], present = [];
const updates = [], inserts = [], moves = [], doubles = [], mails = [], unsure = [], notToday = [];
const unreadable = [];
for (const r of results) {
  if (!r.check?.vouches && r.d && ["old", "early"].includes(r.d.age.state)) {
    notToday.push(`${r.key} ${r.d.age.state}`);
    console.log(`  · ${r.key}: list held: ${r.d.age.why}`);
    continue;
  }
  if (!r.check?.vouches) {
    unreadable.push(`${r.key}${r.check ? ` ${Math.round(r.check.coverage * 100)}%` : ""}`);
    if (VERBOSE) console.log(`  · ${r.key}: not vouched${r.check ? ` (${r.check.listed}/${r.continuing.length})` : ""}; ${[...r.used.map((u) => u.url), ...r.tried].join(" · ") || "no pages"}`);
    continue;
  }
  const [st, office] = [r.key.slice(0, 2), r.key.slice(3)];
  console.log(`  ✓ ${r.key}: ${r.check.listed}/${r.continuing.length} listed (${Math.round(r.check.coverage * 100)}%) on ${r.used.map((u) => u.url).join(" + ")}`);
  if (r.d && ["old", "early"].includes(r.d.age.state)) {
    notToday.push(`${r.key} ${r.d.age.state}`);
    console.log(`    list held: ${r.d.age.why}`);
    continue; // last term's list, or next term's: it says nothing about today
  }
  if (r.d?.age.state === "current") {
    const text = new Map();
    for (const x of [...r.mySeats, ...gone.filter((g) => g.state === st && g.role === office), ...r.members]) if (x.district) text.set(districtKey(x.district), String(x.district));
    const w = seatWrites(r.d, { state: st, office, url: r.list.url, today, termDay: r.cal?.new_term_starts, seats: r.mySeats, districtText: (k) => text.get(k), cap: midTermCap(r.members.length) });
    updates.push(...w.updates.map((u) => ({ ...u, key: r.key }))); inserts.push(...w.inserts.map((u) => ({ ...u, key: r.key })));
    holds.push(...w.held, ...r.d.hold.map((h) => `${r.key} ${h.district}: ${h.why}`));
    unsure.push(...r.d.unsure.map((u) => `${r.key} ${u.district}: ours ${u.o?.name ?? "nobody"}, theirs ${u.t.name}`));
    doubles.push(...r.d.double.map((x) => ({ ...x, key: r.key, url: r.list.url })));
    moves.push(...r.d.moved.map((m) => ({ ...m, key: r.key, to: text.get(m.to) ?? m.to, url: r.list.url })));
    // The chamber's own address for a member, when its list prints one for nearly everyone.
    const printed = r.d.same.filter((x) => x.t?.email);
    if (printed.length >= r.d.same.length * 0.7) for (const { o, t } of printed) {
      const now = String(o.email ?? "").trim().toLowerCase(), new_ = t.email.toLowerCase();
      if (now === new_ || (taken.has(new_) && now !== new_)) continue;
      mails.push({ o, email: t.email, url: t.url ?? r.list.url, key: r.key }); taken.add(new_);
    }
    const byId = new Map(r.members.map((m) => [m.id, m]));
    // Seen in office on the chamber's own list, unless something else about the seat disagrees.
    const argued = new Set(r.d.hold.map((h) => h.district));
    for (const x of r.d.same) present.push({ m: byId.get(x.o.id), url: r.list.url, seen: argued.has(districtKey(x.o.district)) ? null : r.list.url });
    for (const x of r.d.absent) absent.push({ m: byId.get(x.o.id), url: r.list.url });
    continue;
  }
  // No districts on this page. Its names still settle a seat with no stored winner whose member is listed, once the page is shown to be this term's.
  const settled = r.mySeats.filter((s) => s.handover_date && s.handover_date <= today && s.handover_date >= day(-150) && s.incumbent_name && s.winner_name && ["swapped", "successor_elected"].includes(s.status) && !String(s.winner_name).includes(","));
  const shown = settled.filter((s) => seatEvidence(s, r.union) === "in").length, stale = settled.filter((s) => nameOnPage(s.incumbent_name, r.union)).length;
  if (shown >= 3 && stale <= shown * 0.1) for (const s of r.mySeats) {
    if (s.kind === "vacancy" || !s.handover_date || s.handover_date > today || s.winner_name || !["on_ballot", "needs_review"].includes(s.status)) continue;
    const m = r.members.find((x) => x.id === s.incumbent_id);
    if (!m || !nameOnPage(m.full_name, r.union)) continue;
    const where = r.used.find((u) => nameOnPage(m.full_name, u.page)) ?? r.used[0];
    updates.push(...seatWrites({ reelected: [{ s, o: { id: m.id, name: m.full_name, district: m.district } }], successor: [], added: [], twice: [], left: [] }, { state: st, office, url: where.url, today, seats: r.mySeats, districtText: () => m.district, cap: 0 }).updates.map((u) => ({ ...u, key: r.key })));
  }
  // A special's or runoff's winner has no fixed day: from the election on, the list decides.
  for (const s of seats.filter((x) => x.state === st && x.office === office && (x.handover_date ?? x.election_date) <= today)) {
    if ((s.result_sources ?? []).some((t) => t.startsWith("official-roster:"))) continue;
    if (s.status === "needs_review" && !/no second source/.test(s.review_reason ?? "")) continue;
    const ev = seatEvidence(s, r.union);
    if (ev === "both") { holds.push(`${st} ${office} ${s.district}: ${s.winner_name} and ${s.incumbent_name} both listed`); continue; }
    if (ev === "absent") { notYet.push(`${st} ${office} ${s.district}: ${s.winner_name}`); continue; }
    const single = !String(s.winner_name).includes(",");
    const where = r.used.find((u) => String(s.winner_name).split(/,\s*/).every((w) => nameOnPage(w, u.page))) ?? r.used[0];
    const email = single ? emailFor(s.winner_name, where.html, where.url, taken) : null;
    if (email) taken.add(email.toLowerCase());
    tags.push({ s, url: where.url, email });
  }
  for (const m of r.continuing) (nameOnPage(m.full_name, r.union, { loose: true }) ? present : absent).push({ m, url: r.used[0].url, seen: `names only: ${r.used[0].url}` });
}

for (const t of tags) console.log(`  ⇢ ${t.s.state} ${t.s.office} ${t.s.district}: ${t.s.winner_name} in office, ${t.s.incumbent_name ?? "(open seat)"} gone${t.email ? ` · ${t.email}` : ""}`);
for (const u of updates) console.log(`  ⇢ ${u.key} ${u.say}`);
for (const u of inserts) console.log(`  + ${u.key} ${u.say}`);
for (const m of doubles) console.log(`  ⊕ ${m.key} ${m.o.name} (${m.o.district}) is our ${m.keep.name} (${m.keep.district})`);
for (const m of moves) console.log(`  ↦ ${m.key} ${m.o.name}: ${m.from} → ${m.to}`);
for (const h of holds.slice(0, 30)) console.log(`  = ${h}`);
for (const u of unsure) console.log(`  ~ ${u}`);
{ const by = new Map(); for (const m of mails) by.set(m.key, [(by.get(m.key)?.[0] ?? 0) + (m.o.email ? 0 : 1), (by.get(m.key)?.[1] ?? 0) + (m.o.email ? 1 : 0)]); for (const [k, [a, b]] of by) console.log(`  @ ${k}: ${a} addresses missing here, ${b} different`); }
if (VERBOSE) for (const m of mails) if (m.o.email) console.log(`    @ ${m.key} ${m.o.name}: ${m.o.email} → ${m.email}`);
if (VERBOSE) for (const a of absent) console.log(`  ? ${a.m.state} ${a.m.role} ${a.m.district}: ${a.m.full_name} not on ${a.url}`);

const marked = tags.length + updates.length + inserts.length;
if (marked > MAX_TAGS) {
  await telemetry("error", `held: ${marked} seats would be marked in office, over ${MAX_TAGS}`);
  throw new Error("too many seats in one run, held for review");
}

// 5. The census as it stands after today's read, and what it means for vacancy rows.
const open = new Map();
{
  const ids = [...absent, ...present].map((x) => x.m.id);
  for (let i = 0; i < ids.length; i += 300) {
    const { data } = await sb.from("official_roster_checks").select("legislator_id, first_missed_on, last_missed_on, misses, cleared_on, url").in("legislator_id", ids.slice(i, i + 300));
    for (const c of data ?? []) open.set(c.legislator_id, c);
  }
}
const after = [];
for (const { m, url } of absent) {
  const c = open.get(m.id);
  const cont = c && !c.cleared_on;
  after.push({ legislator_id: m.id, url, cleared_on: null, first_missed_on: cont ? c.first_missed_on : today, misses: cont ? (c.last_missed_on === today ? c.misses : c.misses + 1) : 1 });
}
for (const { m } of present) {
  const c = open.get(m.id);
  if (c && !c.cleared_on) after.push({ legislator_id: m.id, url: c.url, cleared_on: today, first_missed_on: c.first_missed_on, misses: c.misses });
}
const memberMap = new Map();
for (const [key, list] of byChamber) {
  const per = new Map();
  for (const r of list) per.set(r.district ?? "", (per.get(r.district ?? "") ?? 0) + 1);
  const multi = [...per.values()].some((n) => n > 1);
  for (const r of list) memberMap.set(r.id, { ...r, active: true, multi, key });
}
// Every vacancy row, closed ones too: a streak an admin already dismissed is not raised again.
const vacancyRows = allSeats.filter((s) => s.kind === "vacancy"), decided = new Set(updates.map((u) => u.id));
const vacancyOpen = vacancyRows.filter((r) => r.status === "vacancy_review" && !decided.has(r.id));
const raised = new Set(vacancyRows.map((r) => `${r.incumbent_id}|${r.election_date}`));
const vplan = vacancyPlan(after, memberMap, vacancyOpen);
vplan.open = vplan.open.filter((v) => !raised.has(`${v.incumbent_id}|${v.election_date}`));
for (const v of vplan.open) console.log(`  ⚑ vacancy? ${v.state} ${v.office} ${v.district}: ${v.incumbent_name}: ${v.review_reason}`);
for (const v of vplan.close) console.log(`  ⚐ vacancy row closed: ${v.id.slice(0, 8)} (${v.why})`);

// 6. Writes.
let seatsMarked = 0, moved = 0, mailed = 0, confirmed = 0;
let tagged = 0, opened = 0, counted = 0, cleared = 0, failed = 0, remembered = 0, vacOpened = 0, vacClosed = 0;
if (APPLY) {
  for (const { s, url, email } of tags) {
    const line = `- On ${url} ${today}: ${s.winner_name} listed${s.incumbent_name ? `, ${s.incumbent_name} not` : ""}${email ? ` (address printed there: ${email})` : ""}.`;
    const { error } = await sb.from("seat_elections").update({
      result_sources: [...new Set([...(s.result_sources ?? []), `official-roster:${today}`])],
      winner_source_url: url, ...(email ? { winner_email: email } : {}),
      sources_md: [s.sources_md, line].filter(Boolean).join("\n"), updated_at: new Date().toISOString(),
    }).eq("id", s.id).eq("status", s.status);
    if (error) failed++; else tagged++;
  }
  const now = new Date().toISOString();
  for (const u of updates) {
    const { error } = await sb.from("seat_elections").update({ ...u.patch, updated_at: now }).eq("id", u.id).eq("status", u.from);
    if (error) { failed++; console.log(`  ! ${u.key} ${u.say}: ${error.message}`); } else seatsMarked++;
  }
  for (const u of inserts) {
    const { error } = await sb.from("seat_elections").upsert(u.row, { onConflict: "state,office,district,seat,election_date,kind", ignoreDuplicates: true });
    if (error) { failed++; console.log(`  ! ${u.key} ${u.say}: ${error.message}`); } else seatsMarked++;
  }
  // Two facts about people we already list: a new district, and the address their chamber prints. What stood there before is in the note.
  const noted = async (id, patch, line) => {
    const { data: r } = await sb.from("legislators").select("verified_sources_md").eq("id", id).maybeSingle();
    const { error } = await sb.from("legislators").update({ ...patch, verified_sources_md: [r?.verified_sources_md, line].filter(Boolean).join("\n") }).eq("id", id).eq("active", true);
    if (error) failed++;
    return !error;
  };
  for (const m of doubles) {
    try { await foldInto(sb, { drop: m.o.id, keep: m.keep.id, why: `${m.url} lists them once, in ${m.keep.district}`, by: "check-official-rosters", today }); moved++; } catch (e) { failed++; console.log(`  ! ${m.o.name}: ${e.message}`); }
  }
  for (const m of moves) if (await noted(m.o.id, { district: m.to }, `- District ${m.from} → ${m.to} (${m.url}, ${today}).`)) moved++;
  {
    const queue = [...mails];
    await Promise.all(Array.from({ length: 6 }, async () => { while (queue.length) { const m = queue.shift(); if (await noted(m.o.id, { email: m.email }, `- Email ${m.o.email ? `${m.o.email} → ` : ""}${m.email}: printed on ${m.url} (check-official-rosters ${today}).`)) mailed++; } }));
  }
  for (const { m, url } of absent) {
    const c = open.get(m.id);
    if (c && !c.cleared_on && c.last_missed_on === today) continue;
    const row = c && !c.cleared_on
      ? { misses: c.misses + 1, last_missed_on: today, url, updated_at: now }
      : { first_missed_on: today, last_missed_on: today, misses: 1, cleared_on: null, url, updated_at: now };
    const { error } = c
      ? await sb.from("official_roster_checks").update(row).eq("legislator_id", m.id)
      : await sb.from("official_roster_checks").insert({ legislator_id: m.id, state: m.state, office: m.role, ...row });
    if (error) failed++; else if (c && !c.cleared_on) counted++; else opened++;
  }
  for (const p of learnedWrites) {
    const { error } = await sb.from("official_roster_pages").upsert({ ...p, updated_at: now }, { onConflict: "state,office,url,method" });
    if (error) failed++; else remembered++;
  }
  // Who was seen in office today: settle-officials.mjs reads this at the end of the job.
  {
    const by = new Map();
    for (const { m, seen } of present) if (seen) (by.get(seen) ?? by.set(seen, []).get(seen)).push(m.id);
    for (const [url, ids] of by) confirmed += await confirmSeen(sb, ids, url, today);
  }
  for (const { m } of present) {
    const c = open.get(m.id);
    if (!c || c.cleared_on) continue;
    const { error } = await sb.from("official_roster_checks").update({ cleared_on: today, updated_at: now }).eq("legislator_id", m.id);
    if (error) failed++; else cleared++;
  }
  // Vacancy rows: a review item, never a retirement (seat_elections kind 'vacancy', migration 0342).
  for (const v of vplan.open) {
    const { error } = await sb.from("seat_elections").upsert(v, { onConflict: "state,office,district,seat,election_date,kind", ignoreDuplicates: true });
    if (error) failed++; else vacOpened++;
  }
  for (const v of vplan.close) {
    const row = vacancyOpen.find((r) => r.id === v.id);
    const { error } = await sb.from("seat_elections").update({
      status: "cancelled", review_reason: null, updated_at: now,
      sources_md: [row?.sources_md, `- Closed ${today}: ${v.why}.`].filter(Boolean).join("\n"),
    }).eq("id", v.id).eq("status", "vacancy_review");
    if (error) failed++; else vacClosed++;
  }
}

const vouched = results.filter((r) => r.check?.vouches).length;
const summary = `${APPLY ? "" : "DRY "}chambers ${results.length} · vouched ${vouched} · seats in office ${tags.length}${APPLY ? ` (tagged ${tagged})` : ""} · by district: marked ${updates.length + inserts.length}${APPLY ? ` (written ${seatsMarked})` : ""}, moved ${moves.length}, second records ${doubles.length}, addresses ${mails.length}${APPLY ? ` (written ${mailed})` : ""}, unsure ${unsure.length} · not today's list: ${notToday.join(", ") || "none"} · confirmed in office ${confirmed} · addresses found ${tags.filter((t) => t.email).length} · both listed ${holds.length} · winner not listed yet ${notYet.length} · missing members ${absent.length}${APPLY ? ` (new ${opened}, again ${counted}, cleared ${cleared})` : ""} · vacancy rows +${APPLY ? vacOpened : vplan.open.length} -${APPLY ? vacClosed : vplan.close.length} · pages remembered ${learnedWrites.filter((p) => !p.misses).length}${DISCOVER ? ` (discovered ${discovered})` : ""} · failed ${failed} · unreadable: ${unreadable.join(", ") || "none"}`;
console.log(summary);
await telemetry(failed ? "error" : vouched ? "success" : "error", summary, tagged + seatsMarked + moved + mailed + opened + counted + cleared + vacOpened + vacClosed);
if (failed) process.exit(1);
