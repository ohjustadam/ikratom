/**
 * sync-state-legislator-contacts.mjs — keep state legislators' email, phone
 * and office address current from the keyless openstates/people roster.
 *
 * Why (PJ, 2026-11-11): one-click letters to Michigan Reps. DeBoyer and Neyer
 * bounced off addresses with a doubled letter. openstates/people had fixed
 * both long ago, but no job refreshed contact fields: every state legislator
 * row was last written by the one-off API seed on 2026-05-04, and the daily
 * roster diff only adds and retires people. This is the missing refresh.
 *
 * Joins on the exact `ocd-person` id (never a name). The field rules live in
 * scripts/lib/legislator-contacts.mjs: upstream never clears a field, an email
 * never steps down to a personal account, phone and address are replaced only
 * from the capitol office, a shared switchboard never replaces a direct line,
 * and an address our checkers rejected is never put back. A new email must
 * also be on a domain that accepts mail.
 *
 * The office's own word comes first (2026-12-22). Before a value is replaced,
 * the member's own page and the chamber's own list are read
 * (scripts/lib/official-contact-word.mjs):
 *   it prints ours             -> ours stays, noted on the row for 90 days
 *   it prints theirs, not ours -> replaced
 *   it prints neither          -> an email is replaced, a phone or room is not
 *   no page could be read      -> nothing changes; asked again the next run
 *
 * A new email for a member who has none always waits for the owner's yes, on
 * its own: it neither goes in under the brake nor holds the other fields up
 * (owner, 2026-12-22).
 *
 * Every change appends the old values to verified_sources_md, so it can be
 * reviewed and undone. Rows compared with the source get last_synced_at.
 *
 * Bulk brake: when more than --max-rows rows (default 25) would have a value
 * REPLACED in one run, none of those replacements is written and the run
 * reports "held" until the owner's yes (--allow-bulk). A blank phone or office
 * address is filled either way and never counts toward the limit (owner,
 * 2026-12-23: 291 new members in one night held up 9 confirmed corrections).
 *
 *   node --env-file=.env.local scripts/sync-state-legislator-contacts.mjs                 # dry run
 *   node --env-file=.env.local scripts/sync-state-legislator-contacts.mjs --apply
 *   node --env-file=.env.local scripts/sync-state-legislator-contacts.mjs --apply --only <uuid,uuid>
 *   node --env-file=.env.local scripts/sync-state-legislator-contacts.mjs --apply --state MI
 *   node --env-file=.env.local scripts/sync-state-legislator-contacts.mjs --apply --allow-bulk
 *   node --env-file=.env.local scripts/sync-state-legislator-contacts.mjs --apply --allow-bulk --fields phone,office_address
 */
import { createClient } from "@supabase/supabase-js";
import yaml from "js-yaml";
import { PEOPLE_TARBALL, collectFromTarball } from "./lib/openstates-people.mjs";
import { applyLimit, contactFromPerson, diffContacts, isReplacement, markSharedPhones, provenanceLine, waitsForYes, withKeptNote, CONTACT_FIELDS } from "./lib/legislator-contacts.mjs";
import { OFF_LIMITS, isAbout, officialWord, ownPages, readPage } from "./lib/official-contact-word.mjs";
import { decodeCfEmails } from "./lib/page-text.mjs";
import { acceptsMail } from "./check-legislator-email-domains.mjs";

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const APPLY = flag("--apply");
const ALLOW_BULK = flag("--allow-bulk");
const MAX_ROWS = Number(opt("--max-rows") ?? 25);
const ONLY = new Set((opt("--only") ?? "").split(",").map((s) => s.trim()).filter(Boolean));
const STATE = opt("--state")?.toUpperCase();
const FIELDS = new Set((opt("--fields") ?? CONTACT_FIELDS.join(",")).split(",").map((s) => s.trim())); // approve part of a held batch
const VERBOSE = flag("--verbose"); // print every change, not the first 40
const SOURCE = "state_legislator_contacts";
const TOUCH_AFTER_MS = 6 * 86_400_000; // re-stamp a checked row at most weekly

const t0 = Date.now();
const today = new Date().toISOString().slice(0, 10);
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

async function telemetry(status, notes, rows = 0) {
  if (!APPLY) return;
  try {
    await sb.from("scraper_runs").insert({
      source: SOURCE, started_at: new Date(t0).toISOString(), finished_at: new Date().toISOString(),
      status, rows_updated: rows, notes: String(notes).slice(0, 500),
    });
  } catch { /* best-effort */ }
}

// data/us/ in the same repo is the US CONGRESS: exclude it.
const PATH_RE = /(?:^|\/)data\/(?!us\/)([a-z]{2})\/legislature\/[^/]+\.ya?ml$/i;
let files;
try {
  files = await collectFromTarball(PEOPLE_TARBALL, PATH_RE);
} catch (e) {
  await telemetry("error", `tarball: ${e.message}`);
  throw e;
}
const entries = [];
for (const [path, text] of files) {
  const m = PATH_RE.exec(path);
  if (!m) continue;
  let doc;
  try { doc = yaml.load(text); } catch { continue; }
  if (doc?.id) entries.push({ id: doc.id, state: m[1].toUpperCase(), contact: contactFromPerson(doc), links: (doc.links ?? []).map((l) => l?.url) });
}
markSharedPhones(entries);
const upstream = new Map(entries.map((e) => [e.id, e.contact]));
const linksOf = new Map(entries.map((e) => [e.id, e.links]));
console.log(`openstates/people: ${upstream.size} current state legislators`);

// Ours. Page with .order(), or pages overlap (supabase-postgrest-1000-row-cap).
const ours = [];
for (let from = 0; ; from += 1000) {
  let q = sb.from("legislators")
    .select("id, state, role, full_name, website, openstates_id, email, phone, office_address, verified_sources_md, last_synced_at")
    .eq("level", "state").in("role", ["state_senate", "state_house"]).eq("active", true).not("openstates_id", "is", null);
  if (STATE) q = q.eq("state", STATE);
  const { data, error } = await q.order("id").range(from, from + 999);
  if (error) { await telemetry("error", `read: ${error.message}`); throw error; }
  ours.push(...(data ?? []));
  if (!data || data.length < 1000) break;
}
const scope = ONLY.size ? ours.filter((r) => ONLY.has(r.id)) : ours;

// Diff, then drop any new email whose domain cannot receive mail.
const planned = [];
const matched = [];
const newEmails = []; // held for the owner's yes, whatever the size of the run
for (const r of scope) {
  const up = upstream.get(r.openstates_id);
  if (!up) continue;
  matched.push(r);
  const asks = diffContacts(r, up, today).filter((c) => FIELDS.has(c.field));
  const changes = ALLOW_BULK ? asks : asks.filter((c) => !waitsForYes(c));
  if (changes.length < asks.length) newEmails.push(...asks.filter(waitsForYes).map((c) => `${r.state} ${r.full_name}: ${c.to}`));
  if (changes.length) planned.push({ row: r, changes });
}
const newDomains = [...new Set(planned.flatMap((p) => p.changes.filter((c) => c.field === "email").map((c) => c.to.split("@").pop().toLowerCase())))];
const mailOk = new Map();
for (const d of newDomains) mailOk.set(d, await acceptsMail(d));
let deadDropped = 0;
for (const p of planned) {
  const before = p.changes.length;
  p.changes = p.changes.filter((c) => c.field !== "email" || mailOk.get(c.to.split("@").pop().toLowerCase()) === true);
  deadDropped += before - p.changes.length;
}

// Ask the office before replacing anything. Fills need no such check: there is
// nothing of ours to lose.
const UA = "iKratom-RosterCensus/1.0 (+https://www.ikratom.org; support@ikratom.org)";
const { data: lists, error: listErr } = await sb.from("official_roster_pages").select("state, office, url, method").is("retired_on", null).gte("last_vouched_on", new Date(t0 - 30 * 86_400_000).toISOString().slice(0, 10));
if (listErr) { await telemetry("error", `read lists: ${listErr.message}`); throw listErr; }
const pages = new Map(), perHost = new Map(), refused = new Set();
/** One page, read once; two at a time per site. Null when it can't be read. */
function getPage(url, method = "GET") {
  if (pages.has(url)) return pages.get(url);
  const host = new URL(url).host;
  const lanes = perHost.get(host) ?? perHost.set(host, [Promise.resolve(), Promise.resolve()]).get(host);
  const lane = pages.size % 2;
  const job = lanes[lane].then(async () => {
    if (refused.has(host)) return null; // it said no once this run: don't knock again
    try {
      const res = await fetch(url, { method, headers: { "user-agent": UA, accept: "text/html,application/json;q=0.9,*/*;q=0.5" }, redirect: "follow", signal: AbortSignal.timeout(20_000) });
      if ([401, 403, 429].includes(res.status)) refused.add(host);
      return res.ok ? readPage(decodeCfEmails((await res.text()).slice(0, 8_000_000))) : null;
    } catch { return null; }
  });
  lanes[lane] = job;
  pages.set(url, job);
  return job;
}
const MAX_ASKED = Number(opt("--max-asked") ?? 300); // rows per run; the rest wait for the next
const toAsk = planned.filter((p) => p.changes.some(isReplacement));
await Promise.all(toAsk.map(async (p, i) => {
  const { row } = p;
  const asked = p.changes.filter(isReplacement);
  const word = new Map(asked.map((c) => [c, { word: "unread" }]));
  if (i < MAX_ASKED) {
    const own = ownPages([row.website, ...(linksOf.get(row.openstates_id) ?? [])], row.role, new Date(t0).getUTCFullYear());
    const list = (lists ?? []).filter((l) => l.state === row.state && l.office === row.role && !OFF_LIMITS.test(new URL(l.url).hostname)).slice(0, 3);
    for (const { url, method, whole } of [...own.map((url) => ({ url })), ...list.map((l) => ({ ...l, whole: true }))]) {
      const open = asked.filter((c) => word.get(c).word !== "ours" && (!whole || c.field === "email"));
      if (!open.length) continue;
      const page = await getPage(url, method);
      if (!page || (!whole && !isAbout(page, row.full_name))) continue; // a list proves only what it prints
      // Every page is read: if any of them prints ours, ours stays.
      for (const c of open) {
        const w = officialWord(c, page), had = word.get(c).word;
        if (w === "ours" || (w === "theirs" && had !== "theirs") || (w === "neither" && had === "unread" && !whole)) word.set(c, { word: w, url });
      }
    }
  }
  p.kept = [];
  p.waiting = [];
  p.changes = p.changes.filter((c) => {
    if (!word.has(c)) return true;
    Object.assign(c, word.get(c));
    if (c.word === "theirs" || (c.word === "neither" && c.field === "email")) return true;
    (c.word === "ours" ? p.kept : p.waiting).push(c);
    return false;
  });
}));
const changed = planned.filter((p) => p.changes.length);
const keptRows = planned.filter((p) => p.kept?.length);

// Report: per field, how many replace a value and how many fill an empty one.
const tally = Object.fromEntries(CONTACT_FIELDS.map((f) => [f, { replace: 0, fill: 0 }]));
const byState = new Map();
for (const p of changed) {
  byState.set(p.row.state, (byState.get(p.row.state) ?? 0) + 1);
  for (const c of p.changes) tally[c.field][c.from ? "replace" : "fill"]++;
}
console.log(`compared ${matched.length} of ${scope.length} rows · ${changed.length} would change · ${deadDropped} email(s) dropped (domain takes no mail)`);
for (const f of CONTACT_FIELDS) console.log(`  ${f.padEnd(15)} replace ${tally[f].replace} · fill ${tally[f].fill}`);
console.log(`  by state: ${[...byState].sort((a, b) => b[1] - a[1]).map(([s, n]) => `${s} ${n}`).join(", ") || "none"}`);
const words = {};
for (const p of toAsk) for (const c of [...p.changes, ...p.kept, ...p.waiting]) if (c.word) { const k = `${c.field} ${c.word}`; words[k] = (words[k] ?? 0) + 1; }
const wordNote = Object.entries(words).sort().map(([k, n]) => `${k} ${n}`).join(", ") || "nothing to ask";
console.log(`  the office's own page on ${toAsk.length} rows (${pages.size} pages): ${wordNote}`);
const heldNote = `${newEmails.length} new emails wait for the owner's yes`;
console.log(`  ${heldNote}`);
if (VERBOSE) for (const e of newEmails) console.log(`  [held] ${e}`);
if (VERBOSE) for (const p of toAsk) for (const c of [...p.kept, ...p.waiting]) console.log(`  [${c.word}] ${p.row.state} ${p.row.full_name}: ${c.field} ${c.from} | openstates ${c.to} | ${c.url ?? "no page read"}`);
for (const p of VERBOSE ? changed : changed.slice(0, 40)) {
  for (const c of p.changes) console.log(`  ${p.row.state} ${p.row.full_name}: ${c.field} ${c.from ?? "(empty)"} -> ${c.to}${c.word ? ` [${c.word}] ${c.url}` : ""}`);
}

const fieldNote = CONTACT_FIELDS.map((f) => `${f} ${tally[f].replace}+${tally[f].fill}`).join(", ");
// The brake. Blank phones and offices go in either way; the rest waits if it's a lot.
const { limited, held, write } = applyLimit(changed, MAX_ROWS, ALLOW_BULK);
const limitNote = `${limited} of ${changed.length} rows count toward the ${MAX_ROWS}-row limit`;
if (!APPLY) {
  console.log(`\nDRY RUN: nothing written. ${limitNote}${held ? ": --apply would hold those without --allow-bulk, and fill the blanks" : ""}.`);
  process.exit(0);
}
// Note what the office's page confirmed, held or not: no contact value changes,
// and the page isn't opened again for 90 days.
for (const p of keptRows) {
  p.row.verified_sources_md = withKeptNote(p.row.verified_sources_md, p.kept, today);
  const { error } = await sb.from("legislators").update({ verified_sources_md: p.row.verified_sources_md }).eq("id", p.row.id);
  if (error) console.error(`  ! note on ${p.row.full_name}: ${error.message}`);
}

let updated = 0, failed = 0;
const nowIso = new Date().toISOString();
for (const p of write) {
  const patch = Object.fromEntries(p.changes.map((c) => [c.field, c.to]));
  const md = [p.row.verified_sources_md, provenanceLine(p.changes, p.row.openstates_id, today)].filter(Boolean).join("\n");
  const { error } = await sb.from("legislators").update({ ...patch, verified_sources_md: md, last_synced_at: nowIso }).eq("id", p.row.id);
  if (error) { failed++; console.error(`  ! ${p.row.full_name}: ${error.message}`); } else updated++;
}

// Stamp the unchanged rows we compared, in chunks, at most once a week each.
const changedIds = new Set(changed.map((p) => p.row.id));
const stale = matched.filter((r) => !changedIds.has(r.id) && (!r.last_synced_at || Date.parse(r.last_synced_at) < t0 - TOUCH_AFTER_MS)).map((r) => r.id);
let stamped = 0;
for (let i = 0; i < stale.length; i += 150) {
  const ids = stale.slice(i, i + 150);
  const { error } = await sb.from("legislators").update({ last_synced_at: nowIso }).in("id", ids);
  if (error) { failed++; console.error(`  ! stamp: ${error.message}`); } else stamped += ids.length;
}

const brakeNote = held ? `HELD: ${limitNote}; owner yes, then --allow-bulk. Blanks filled. ` : "";
const summary = `${brakeNote}${updated} rows changed (${held ? "asked: " : ""}${fieldNote} replace+fill) · ${heldNote} · office pages: ${wordNote} · ${stamped} confirmed unchanged · ${deadDropped} dead-domain emails skipped · ${failed} failed · ${Math.round((Date.now() - t0) / 1000)}s`;
console.log(summary);
await telemetry(failed || held ? "error" : updated + stamped > 0 ? "success" : "empty", summary, updated);
