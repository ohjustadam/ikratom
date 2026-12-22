#!/usr/bin/env node
/**
 * Find out which open agenda system a place uses, and list it in `agenda_sources`
 * for scan-open-agendas.mjs. Places where kratom has come up go first: a meeting
 * ahead, a vote we are watching, then alerts and past votes, newest first.
 *
 * Keyless: the place's website from our officials or CISA's public .gov list, its
 * /AgendaCenter page, vendor links on its home page, and the usual vendor address
 * ("pekinil"). A source counts only when the page or the address names the same
 * place. A place with none is written down as `none` and asked again in 60 days.
 *
 *   node --env-file=.env.local scripts/discover-agenda-sources.mjs --dry-run --limit 20
 */
import { createClient } from "@supabase/supabase-js";
import { clientFits, fetchDoc, govHosts, openReader, parseAgendaCenter, placeKey, titlePlace, vendorsOnPage } from "./lib/open-agendas.mjs";

const args = process.argv.slice(2);
const arg = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };
const DRY = args.includes("--dry-run"), LIMIT = Number(arg("--limit")) || 60, MAX_MS = (Number(arg("--max-minutes")) || 10) * 60_000, LANES = 8, DAY = 86_400_000;
if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) { console.error("Missing Supabase env"); process.exit(1); }
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const t0 = Date.now(), iso = (d) => new Date(t0 + d * DAY).toISOString(), dayOf = (d) => iso(d).slice(0, 10);
const all = async (make) => { const out = []; for (let i = 0; ; i += 1000) { const { data, error } = await make().range(i, i + 999); if (error) throw new Error(error.message); out.push(...data); if (data.length < 1000) return out; } };

const PLACE_RX = /^[A-Z][A-Za-z.' -]{2,60}, [A-Z]{2}$/;
const [ahead, watches, meetings, alerts, votes, officials, known] = await Promise.all([
  all(() => sb.from("municipal_meetings").select("locality, state").in("moderation_status", ["approved", "pending_review"]).gte("meeting_at", iso(0)).order("meeting_at")),
  all(() => sb.from("local_vote_watches").select("place, state").eq("status", "pending").order("last_seen_at", { ascending: false })),
  all(() => sb.from("municipal_meetings").select("locality, state").gte("created_at", iso(-365)).order("created_at", { ascending: false })),
  all(() => sb.from("policy_alerts").select("specific_locality, locality").not("specific_locality", "is", null).gte("created_at", iso(-365)).order("created_at", { ascending: false })),
  all(() => sb.from("local_vote_outcomes").select("locality, state").order("vote_date", { ascending: false, nullsFirst: false })),
  all(() => sb.from("legislators").select("locality, website").eq("active", true).not("locality", "is", null).order("id")),
  all(() => sb.from("agenda_sources").select("state, locality, vendor, client, status, checked_at").order("id")),
]);
// Votes and watches are stored as a bare "Edmonds" with the state beside it; an
// alert's `locality` IS the state, and the town is in specific_locality.
const full = (name, state) => (!name || /, [A-Z]{2}$/.test(name) ? name : `${name}, ${state}`);
const wanted = [...[ahead, watches, votes].flatMap((rows) => rows.map((r) => full(r.locality ?? r.place, r.state))),
  ...alerts.map((r) => full(r.specific_locality, r.locality)), ...meetings.map((r) => full(r.locality, r.state)), ...officials.map((r) => r.locality)];
const idOf = (p) => `${placeKey(p)}|${p.slice(-2)}`;
const settled = new Set(known.filter((k) => k.vendor !== "none" || Date.parse(k.checked_at) > t0 - 60 * DAY).map((k) => idOf(k.locality)));
const queue = [...new Map(wanted.filter((p) => PLACE_RX.test(p ?? "") && !settled.has(idOf(p))).map((p) => [idOf(p), p]).reverse()).entries()].reverse()
  .map(([, p]) => p).sort((a, b) => wanted.indexOf(a) - wanted.indexOf(b)).slice(0, LIMIT);

const sites = new Map();
for (const o of officials) { try { const h = new URL(o.website).host.toLowerCase(); if (!/facebook|legistar|ballotpedia|wikipedia|google|\.house\.gov|\.senate\.gov/.test(h)) { const k = idOf(o.locality); sites.set(k, (sites.get(k) ?? new Map()).set(h, ((sites.get(k)?.get(h)) ?? 0) + 1)); } } catch { /* no website */ } }
const csv = await fetchDoc("https://raw.githubusercontent.com/cisagov/dotgov-data/main/current-full.csv", "text/csv,text/plain");
const gov = csv.fail ? new Map() : govHosts(csv.body.toString("utf8"));
console.log(`${queue.length} place(s) to look at · ${gov.size} official .gov addresses${csv.fail ? ` (list ${csv.fail})` : ""}${DRY ? " [DRY RUN]" : ""}\n`);

const knownClients = new Set(known.map((k) => `${k.vendor}|${k.client}`));
const n = { found: 0, none: 0, unreachable: 0 };
const save = async (row) => {
  if (knownClients.has(`${row.vendor}|${row.client}`)) return;
  knownClients.add(`${row.vendor}|${row.client}`);
  if (DRY) return;
  const { error } = await sb.from("agenda_sources").upsert({ ...row, checked_at: new Date().toISOString() }, { onConflict: "vendor,client" });
  if (error) console.log(`    ✗ ${error.message}`);
};

async function look(place) {
  const state = place.slice(-2), key = placeKey(place), tries = [];
  const own = [...(sites.get(idOf(place)) ?? new Map())].sort((a, b) => b[1] - a[1]).map(([h]) => h);
  const hosts = [...new Set([...own.slice(0, 2), gov.get(`${key}|${state}`) && `www.${gov.get(`${key}|${state}`)}`].filter(Boolean))];
  let answered = false;
  for (const host of hosts) {
    const [center, home] = await Promise.all([fetchDoc(`https://${host}/AgendaCenter`), fetchDoc(`https://${host}/`)]);
    if (!center.fail || !home.fail) answered = true;
    if (!center.fail) {
      const html = center.body.toString("utf8"), at = new URL(center.url).host, says = titlePlace(html);
      const newest = parseAgendaCenter(html, at).map((e) => e.EventDate).filter((d) => d < dayOf(200)).sort().at(-1);
      if (says && newest >= dayOf(-90)) {
        const same = placeKey(says.name) === key && (says.state ?? state) === state;
        // The site is some other place's own: worth reading, under ITS name.
        if (same || says.state) await save({ state: says.state ?? state, locality: same ? place : `${says.name}, ${says.state}`, vendor: "civicplus", client: at, status: "live", found_via: same ? "site" : `site on file for ${place}` });
        if (same) return `civicplus ${at} (newest ${newest})`;
      }
    }
    if (!home.fail) tries.push(...vendorsOnPage(home.body.toString("utf8")).filter((v) => clientFits(v.client, place)));
  }
  const bare = key.replace(/ (county|parish)$/, "").replace(/ /g, ""), slug = `${bare}${/ (county|parish)$/.test(key) ? "co" : ""}${state.toLowerCase()}`;
  for (const v of [...tries, { vendor: "civicclerk", client: slug, guess: true }, { vendor: "primegov", client: slug, guess: true }]) {
    const r = await openReader(v.vendor, v.client).meetings({ from: dayOf(-60), until: dayOf(60) });
    if (r.fail || (v.guess && r.data.length < 3)) continue; // a guessed address must be in real use
    await save({ state, locality: place, vendor: v.vendor, client: v.client, status: "live", found_via: v.guess ? "usual address" : "site" });
    return `${v.vendor} ${v.client} (${r.data.length} meetings)`;
  }
  if (hosts.length && !answered) return null; // the site refused or was down: ask again next time
  await save({ state, locality: place, vendor: "none", client: idOf(place), status: "none", found_via: hosts.join(" ").slice(0, 200) || null });
  return "";
}

const total = queue.length;
await Promise.all(Array.from({ length: LANES }, async () => {
  while (queue.length && Date.now() - t0 < MAX_MS) {
    const p = queue.shift();
    let r = null;
    try { r = await look(p); } catch (e) { console.log(`  ✗ ${p}: ${e.message}`); }
    if (r) { n.found++; console.log(`  ✓ ${p}: ${r}`); } else if (r === "") n.none++; else { n.unreachable++; console.log(`  ? ${p}: site did not answer us`); }
  }
}));
const notes = `${total} places looked at · ${n.found} with an open agenda system · ${n.none} without · ${n.unreachable} did not answer${queue.length ? ` · ${queue.length} left for next time` : ""}`;
console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(0)}s — ${notes}`);
if (!DRY) {
  const { error } = await sb.from("scraper_runs").insert({ source: "discover_agenda_sources", started_at: new Date(t0).toISOString(), finished_at: new Date().toISOString(), status: total && n.unreachable === total ? "error" : n.found ? "success" : "empty", rows_added: n.found, notes });
  if (error) console.log(`⚠ telemetry: ${error.message}`);
}
process.exit(0);
