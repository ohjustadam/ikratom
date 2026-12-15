#!/usr/bin/env node
/**
 * Add or update one live event (/live/<slug>) and, optionally, the committee
 * roster its call list reads.
 *
 *   node --env-file=.env.local scripts/live-event-upsert.mjs scripts/live-events/<file>.json          # dry run
 *   node --env-file=.env.local scripts/live-event-upsert.mjs scripts/live-events/<file>.json --apply  # write
 *
 * The JSON file:
 *   { "event": { slug, title, summary, body_md, starts_at, ends_at, embed_url, watch_url,
 *                host_body, location, jurisdiction, committee_name, official_role,
 *                campaign_slug, call_script, feature_until, source, source_key },
 *     "committee": { "name", "chamber", "session_id", "official_role",
 *                    "members": [{ "last": "Grassley", "state": "IA", "role": "chair" }, ...] } }
 *
 * Each member must match exactly ONE active legislator of official_role in that
 * state by last name, or the run stops before writing anything. Writes are
 * additive upserts (event by slug, roster by legislator + committee + session).
 */
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const file = process.argv[2];
const APPLY = process.argv.includes("--apply");
if (!file) {
  console.error("usage: live-event-upsert.mjs <json> [--apply]");
  process.exit(2);
}
const spec = JSON.parse(readFileSync(file, "utf8"));
const ev = spec.event;
if (!ev?.slug || !/^[a-z0-9][a-z0-9-]{2,80}$/.test(ev.slug)) throw new Error("event.slug missing or malformed");
if (!ev.title || !ev.starts_at) throw new Error("event.title and event.starts_at are required");

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const VALID_ROLES = new Set(["chair", "vice_chair", "ranking_member", "member"]);
const rosterRows = [];
if (spec.committee) {
  const c = spec.committee;
  if (!c.name || !c.official_role || !Array.isArray(c.members)) throw new Error("committee needs name, official_role, members");
  const problems = [];
  for (const m of c.members) {
    if (!VALID_ROLES.has(m.role)) problems.push(`${m.last}: bad role ${m.role}`);
    const { data, error } = await sb
      .from("legislators")
      .select("id, full_name, state")
      .eq("role", c.official_role)
      .eq("state", m.state)
      .eq("active", true)
      .ilike("full_name", `%${m.last}%`);
    if (error) throw error;
    if ((data ?? []).length !== 1) {
      problems.push(`${m.last} (${m.state}): ${data?.length ?? 0} matches`);
      continue;
    }
    rosterRows.push({
      legislator_id: data[0].id,
      committee_name: c.name,
      chamber: c.chamber ?? null,
      role: m.role,
      is_kratom_relevant: true,
      session_id: c.session_id ?? null,
      _name: data[0].full_name,
    });
  }
  if (problems.length) {
    console.error("Roster did not resolve, nothing written:\n  " + problems.join("\n  "));
    process.exit(1);
  }
  console.log(`roster: ${rosterRows.length} members of ${c.name}`);
  for (const r of rosterRows) console.log(`  ${r.role.padEnd(15)} ${r._name}`);
}

console.log(`event: ${ev.slug} · ${ev.title} · starts ${ev.starts_at}`);
if (!APPLY) {
  console.log("dry run: add --apply to write");
  process.exit(0);
}

if (rosterRows.length) {
  const { error } = await sb
    .from("legislator_committees")
    .upsert(rosterRows.map(({ _name, ...r }) => r), { onConflict: "legislator_id,committee_name,session_id" });
  if (error) throw error;
}
const row = { ...ev, updated_at: new Date().toISOString() };
const { data, error } = await sb.from("live_events").upsert(row, { onConflict: "slug" }).select("id, slug");
if (error) throw error;
console.log("written:", JSON.stringify(data));
