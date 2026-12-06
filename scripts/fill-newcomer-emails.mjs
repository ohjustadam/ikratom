/**
 * fill-newcomer-emails.mjs — the address a new legislator's own official page
 * prints, for the members turnover-swap.mjs added without one.
 *
 * Why (2026-11-28): when openstates/people lagged after the 2026 general, the
 * swap added 127 newcomers from their chamber's member list (their
 * verified_sources_md says "Added by turnover-swap <day>"). Only 19 lists
 * printed an address, so 108 new members had no email and no member could
 * write to them. Most chambers print the address only on the member's own
 * page, one click from the list.
 *
 * For each active state legislator with no email whose row turnover-swap
 * added: read the member list their row cites, then the links on it that name
 * them (link text, aria-label, title or a photo's alt; a JSON roster's URL
 * fields), and take the address that page prints when it is theirs
 * (official-roster.mjs emailFor: an official domain, their surname, nothing
 * but a title or their own first name beside it, the only such address on the
 * page, and no other member's). A chamber whose pages print none (a contact
 * form instead: the Florida House and Senate, South Carolina, Indiana's
 * caucus sites, 2026-11-28) is reported, never guessed. openstates/people
 * fills the rest when it catches up (sync-state-legislator-contacts).
 *
 * Writes only an empty email, with a dated line in verified_sources_md saying
 * where it was printed. Over BULK rows it holds for the owner's yes
 * (--allow-bulk). Newcomers of the last WINDOW_DAYS by default; --all for every
 * row. Dry run by default. Telemetry: scraper_runs source "newcomer_emails".
 *
 *   node --env-file=.env.local scripts/fill-newcomer-emails.mjs [--all] [--state FL] [--apply] [--allow-bulk]
 */
import { createClient } from "@supabase/supabase-js";
import { decodeCfEmails } from "./lib/page-text.mjs";
import { emailFor, linkIndex, profileLinks, SEED_PAGES } from "./lib/official-roster.mjs";
import { samePerson } from "./lib/term-calendar.mjs";

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const APPLY = args.includes("--apply");
const ALL = args.includes("--all");
const ALLOW_BULK = args.includes("--allow-bulk");
const STATE = opt("--state")?.toUpperCase();
const SOURCE = "newcomer_emails";
const UA = "iKratom-RosterCensus/1.0 (+https://www.ikratom.org; support@ikratom.org)";
const OFF_LIMITS = /(^|\.)(state\.nv\.us|nv\.gov|ballotpedia\.org)$/i;
const WINDOW_DAYS = 21;
const BULK = 40;
const MAX_PROFILES = 3; // links per member to try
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

const since = new Date(Date.parse(`${today}T00:00:00Z`) - WINDOW_DAYS * 86_400_000).toISOString();
const rows = await readAll(() => {
  let q = sb.from("legislators").select("id, state, role, district, full_name, verified_sources_md, created_at")
    .eq("level", "state").in("role", ["state_senate", "state_house"]).eq("active", true).is("email", null)
    .like("verified_sources_md", "%Added by turnover-swap%");
  if (!ALL) q = q.gte("created_at", since);
  return STATE ? q.eq("state", STATE) : q;
});
if (!rows.length) {
  console.log("no newcomer is missing an email");
  await telemetry("empty", "no newcomer is missing an email");
  process.exit(0);
}
// Addresses already on someone's row are never given to a second person. The
// same person's own earlier row does not count: Mara Gorman's House row (she
// moved to the Senate in 2026) still holds the address the Senate page prints.
const holders = await readAll(() => sb.from("legislators").select("id, state, full_name, email").not("email", "is", null));
const taken = new Set(holders.map((r) => String(r.email).trim().toLowerCase()));
function takenFor(r) {
  const mine = holders.filter((h) => h.state === r.state && samePerson(h.full_name, r.full_name)).map((h) => String(h.email).trim().toLowerCase());
  const theirs = new Set(holders.filter((h) => !(h.state === r.state && samePerson(h.full_name, r.full_name))).map((h) => String(h.email).trim().toLowerCase()));
  return new Set([...taken].filter((e) => !mine.includes(e) || theirs.has(e)));
}

const POST = new Set(Object.values(SEED_PAGES).flat().filter((s) => typeof s === "object" && s.method === "POST").map((s) => s.url));
const pages = new Map();
function getPage(url) {
  if (!pages.has(url)) pages.set(url, (async () => {
    try {
      if (OFF_LIMITS.test(new URL(url).hostname)) return { error: "off limits" };
      const res = await fetch(url, { method: POST.has(url) ? "POST" : "GET", headers: { "user-agent": UA, accept: "text/html,application/json;q=0.9,*/*;q=0.5" }, redirect: "follow", signal: AbortSignal.timeout(30_000) });
      if (!res.ok) return { error: `HTTP ${res.status}` };
      const type = res.headers.get("content-type") ?? "";
      if (type && !/html|text|xml|json/i.test(type)) return { error: `not a page (${type.split(";")[0]})` };
      const html = decodeCfEmails((await res.text()).slice(0, 8_000_000));
      return { html, url: res.url || url };
    } catch (e) { return { error: e.name === "TimeoutError" ? "timeout" : String(e.message ?? e).slice(0, 60) }; }
  })());
  return pages.get(url);
}
const indexes = new Map();
const linksOf = (url, html) => indexes.get(url) ?? indexes.set(url, linkIndex(html, url)).get(url);

const found = [], none = [], failed = [];
async function one(r) {
  const list = /- Source: (https?:\/\/\S+)/.exec(r.verified_sources_md ?? "")?.[1];
  if (!list) { none.push({ r, why: "no member list cited" }); return; }
  const page = await getPage(list);
  if (page.error) { failed.push({ r, why: `${list}: ${page.error}` }); return; }
  const blocked = takenFor(r);
  let email = emailFor(r.full_name, page.html, list, blocked);
  let where = list;
  if (!email) {
    const site = new URL(list).hostname.split(".").slice(-2).join(".");
    const links = profileLinks(linksOf(list, page.html), r.full_name).filter((u) => {
      const h = new URL(u).hostname;
      return h.endsWith(site) || /\.(gov|us)$/i.test(h);
    }).slice(0, MAX_PROFILES);
    for (const u of links) {
      const p = await getPage(u);
      if (p.error) continue;
      email = emailFor(r.full_name, p.html, p.url, blocked);
      if (email) { where = p.url; break; }
    }
    if (!email) { none.push({ r, why: links.length ? `no address of theirs on ${links.length} page(s) (${links[0]})` : `no link names them on ${list}` }); return; }
  }
  taken.add(email.toLowerCase());
  found.push({ r, email, where });
}
// A few at a time; each chamber's site is one host.
for (let i = 0; i < rows.length; i += 4) await Promise.all(rows.slice(i, i + 4).map(one));

for (const f of found) console.log(`  ✓ ${f.r.state} ${f.r.role} ${f.r.district} ${f.r.full_name}: ${f.email} (${f.where})`);
const why = {};
for (const n of none) { const k = `${n.r.state}-${n.r.role}`; (why[k] ??= []).push(n); }
for (const [k, list] of Object.entries(why)) console.log(`  · ${k}: ${list.length} without a printed address, e.g. ${list[0].r.full_name}: ${list[0].why}`);
for (const f of failed.slice(0, 10)) console.log(`  ✗ ${f.r.state} ${f.r.full_name}: ${f.why}`);

let written = 0, writeFailed = 0;
const held = found.length > BULK && !ALLOW_BULK;
if (held) console.log(`  HELD: ${found.length} addresses exceed ${BULK}; run with --allow-bulk after the owner's yes`);
if (APPLY && !held) {
  for (const f of found) {
    const line = `- Email printed on ${f.where} ${today}: ${f.email} (fill-newcomer-emails)`;
    const { data, error } = await sb.from("legislators").update({
      email: f.email, verified_sources_md: [f.r.verified_sources_md, line].filter(Boolean).join("\n"), last_synced_at: new Date().toISOString(),
    }).eq("id", f.r.id).is("email", null).select("id");
    if (error || !data?.length) writeFailed++; else written++;
  }
}
const summary = `${APPLY ? "" : "DRY "}newcomers without an email ${rows.length} · address printed ${found.length}${APPLY ? ` (written ${written})` : ""} · none printed ${none.length} · page failed ${failed.length}${held ? " · HELD (bulk)" : ""} · write failed ${writeFailed}`;
console.log(summary);
await telemetry(writeFailed || held ? "error" : written ? "success" : "empty", summary, written);
if (writeFailed) process.exit(1);
