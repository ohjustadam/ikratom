#!/usr/bin/env node
/**
 * discover-live-hearings.mjs: find kratom hearings before they happen and give
 * each one its live page (/live/<slug>), so it plays on iKratom while it runs.
 * Owner, 2026-12-15: "we need to have all lives live on our site when they happen."
 *
 *   node --env-file=.env.local scripts/discover-live-hearings.mjs --dry-run
 *   node --env-file=.env.local scripts/discover-live-hearings.mjs
 *   node --env-file=.env.local scripts/discover-live-hearings.mjs --match "aviation"
 *     (tries the pipeline on any title; always a dry run)
 *
 * Sources and formats: scripts/lib/live-hearing-sources.mjs.
 *   - Senate schedule XML: title filter, the Senate's own player (embedded), and
 *     the full committee roster from senate.gov for the call list.
 *   - House day calendar: title filter; the committee's own YouTube stream,
 *     found in its channel feed by title, or the official notice if none yet.
 *   - bill_hearings (states, time known): one page per committee meeting.
 *
 * Writes: live_events (insert new; on a known row only the timing, player and
 * links follow the source, never the text, and never a row a person made,
 * source='manual'); legislator_committees for Senate rosters (upsert). A meeting
 * the Senate drops or marks postponed is set inactive, not deleted. Each new
 * page sends the owner and admins one notice; members are never messaged from
 * here (a mass send needs the owner's yes).
 */
import { createClient } from "@supabase/supabase-js";
import {
  KRATOM_RE,
  parseSenateMeetings,
  isvpFilename,
  easternToUtcIso,
  senateTitle,
  parseHouseDay,
  parseHouseEvent,
  houseDayId,
  parseSenateRoster,
  slugify,
  autoBody,
  houseChannelFor,
  parseYoutubeFeed,
  matchHearingVideo,
} from "./lib/live-hearing-sources.mjs";

const MATCH_AT = process.argv.indexOf("--match");
const MATCH = MATCH_AT > 0 ? new RegExp(process.argv[MATCH_AT + 1] ?? "^$", "i") : null;
// --match tries the pipeline on any title, so it never writes.
const DRY = process.argv.includes("--dry-run") || MATCH !== null;
const isKratomTitle = (s) => (MATCH ?? KRATOM_RE).test(String(s ?? ""));
const DAYS = 14;
const SOURCE = "discover_live_hearings";
const UA = "iKratom hearing schedule reader (+https://www.ikratom.org; support@ikratom.org)";
const SENATE_XML = "https://www.senate.gov/general/committee_schedules/hearings.xml";
const SENATE_SCHEDULE = "https://www.senate.gov/committees/hearings_meetings.htm";
const HOUSE_DAY = "https://docs.house.gov/Committee/Calendar/ByDay.aspx?DayID=";
const HOUSE_EVENT = "https://docs.house.gov/Committee/Calendar/ByEvent.aspx?EventID=";
const FEATURE_DAYS = 3;
const SITE = "https://www.ikratom.org";
const CF_ZONE = process.env.CLOUDFLARE_ZONE_ID || "6f054a2b237f9b7ec10d525ec7e99d05"; // ikratom.org

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const t0 = Date.now();
const stats = { found: 0, inserted: 0, updated: 0, deactivated: 0, roster: 0, errors: [] };
const log = (...a) => console.log(...a);

async function fetchText(url) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } catch (e) {
      if (attempt === 2) throw new Error(`${url}: ${e.message}`);
      await new Promise((s) => setTimeout(s, 2000));
    }
  }
}

function congressFor(iso) {
  const d = new Date(iso);
  const y = d.getUTCFullYear() - (d.getUTCMonth() === 0 && d.getUTCDate() < 3 ? 1 : 0);
  return `${Math.floor((y - 1789) / 2) + 1}th-congress`;
}

const fmtEt = (iso) =>
  new Date(iso).toLocaleString("en-US", {
    timeZone: "America/New_York",
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }) + " Eastern";

let federalCampaign;
async function getFederalCampaign() {
  if (federalCampaign !== undefined) return federalCampaign;
  const { data } = await sb
    .from("campaigns")
    .select("slug")
    .eq("active", true)
    .is("state", null)
    .overlaps("target_roles", ["us_senate", "us_house"])
    .order("created_at", { ascending: false })
    .limit(1);
  federalCampaign = data?.[0]?.slug ?? null;
  return federalCampaign;
}

/** Insert a new page, or let the source move a known one's timing and links. */
const EVENT_COLS = "id, slug, source, source_key, starts_at, ends_at, embed_url, watch_url, location, feature_until, active";

/** The page we already have for this meeting: same source key, or (for a page a
 *  person made first) the same body meeting within three hours of the same start. */
async function findExisting(ev) {
  const { data: byKey, error } = await sb.from("live_events").select(EVENT_COLS).eq("source_key", ev.source_key).maybeSingle();
  if (error) throw error;
  if (byKey) return byKey;
  const t = Date.parse(ev.starts_at);
  const { data: near, error: e2 } = await sb
    .from("live_events")
    .select(`${EVENT_COLS}, host_body`)
    .eq("jurisdiction", ev.jurisdiction)
    .gte("starts_at", new Date(t - 3 * 3_600_000).toISOString())
    .lte("starts_at", new Date(t + 3 * 3_600_000).toISOString())
    .limit(10);
  if (e2) throw e2;
  const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z]/g, "");
  return (near ?? []).find((r) => norm(r.host_body) === norm(ev.host_body)) ?? null;
}

async function upsertEvent(ev) {
  stats.found++;
  const existing = await findExisting(ev);

  if (existing) {
    if (existing.source === "manual") {
      log(`  = ${existing.slug} (made by a person; left alone)`);
      return existing.source_key;
    }
    const patch = {};
    // A later run may not see a stream it found before (a feed holds 15 videos).
    const keepPlayer = !ev.embed_url && existing.embed_url;
    for (const k of ["source_key", "starts_at", "ends_at", "embed_url", "watch_url", "location", "feature_until"]) {
      const a = existing[k] ? new Date(existing[k]).getTime() || existing[k] : null;
      const b = ev[k] ? new Date(ev[k]).getTime() || ev[k] : null;
      if (keepPlayer && (k === "embed_url" || k === "watch_url")) continue;
      if (a !== b) patch[k] = ev[k] ?? null;
    }
    if (!existing.active) patch.active = true;
    if (Object.keys(patch).length === 0) {
      log(`  = ${existing.slug} (no change)`);
      return ev.source_key;
    }
    log(`  ~ ${existing.slug}: ${Object.keys(patch).join(", ")}`);
    if (!DRY) {
      const { error: e2 } = await sb.from("live_events").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", existing.id);
      if (e2) throw e2;
    }
    stats.updated++;
    return ev.source_key;
  }

  // A new page. Keep the readable slug unless another meeting already has it.
  let slug = ev.slug;
  const { data: taken } = await sb.from("live_events").select("id").eq("slug", slug).maybeSingle();
  if (taken) slug = `${ev.slug}-${slugify(ev.source_key.split(":").pop(), 20)}`.slice(0, 80);
  log(`  + ${slug} · ${ev.title}`);
  if (DRY) {
    stats.inserted++;
    return ev.source_key;
  }
  const { error: e3 } = await sb.from("live_events").insert({ ...ev, slug });
  if (e3) throw e3;
  stats.inserted++;
  await tellAdmins(ev.title, `/live/${slug}`, ev.starts_at);
  return ev.source_key;
}

async function tellAdmins(title, link, startsAt) {
  const { data: admins } = await sb.from("profiles").select("id").or("is_admin.eq.true,is_owner.eq.true");
  const rows = (admins ?? []).map((a) => ({
    user_id: a.id,
    kind: "admin_live_event",
    title: "New hearing page made",
    body: `${title} (${fmtEt(startsAt)}). It shows on the home page from the day before. Members have not been told: announce it if it matters.`,
    link,
  }));
  if (rows.length) await sb.from("notifications").insert(rows);
}

async function writeSenateRoster(cmteCode, committeeName, startsAt) {
  const code = cmteCode.slice(0, 4).toUpperCase();
  if (!/^SS[A-Z]{2}$/.test(code)) return false;
  const html = await fetchText(`https://www.senate.gov/general/committee_membership/committee_memberships_${code}.htm`);
  const roster = parseSenateRoster(html);
  if (roster.length < 5) throw new Error(`${code} roster: only ${roster.length} names parsed`);
  const rows = [];
  const misses = [];
  for (const m of roster) {
    const { data } = await sb
      .from("legislators")
      .select("id")
      .eq("role", "us_senate")
      .eq("state", m.state)
      .eq("active", true)
      .ilike("full_name", `%${m.last}%`);
    if ((data ?? []).length === 1) {
      rows.push({
        legislator_id: data[0].id,
        committee_name: committeeName,
        chamber: "senate",
        role: m.role,
        is_kratom_relevant: true,
        session_id: congressFor(startsAt),
      });
    } else misses.push(`${m.last} (${m.state}): ${data?.length ?? 0}`);
  }
  if (misses.length) stats.errors.push(`${code} roster unmatched: ${misses.join("; ")}`);
  log(`  roster ${code}: ${rows.length}/${roster.length} matched`);
  if (!DRY && rows.length) {
    const { error } = await sb.from("legislator_committees").upsert(rows, { onConflict: "legislator_id,committee_name,session_id" });
    if (error) throw error;
  }
  stats.roster += rows.length;
  return rows.length > 0;
}

async function senate() {
  const xml = await fetchText(SENATE_XML);
  const meetings = parseSenateMeetings(xml);
  if (meetings.length === 0) throw new Error("Senate XML parsed to 0 meetings");
  const today = new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10);
  const horizon = new Date(Date.now() + DAYS * 86_400_000).toISOString().slice(0, 10);
  const hits = meetings.filter((m) => isKratomTitle(m.matter) && m.date >= today && m.date <= horizon);
  log(`Senate: ${meetings.length} meetings scheduled, ${hits.length} on kratom`);
  const liveKeys = new Set();

  for (const m of hits) {
    const startsAt = easternToUtcIso(m.date, m.time || "10:00:00");
    if (!startsAt) continue;
    if (/postpone|cancel/i.test(`${m.type} ${m.matter}`)) continue;
    const filename = isvpFilename(m.videoUrl);
    const sourceKey = filename ? `senate-isvp:${filename}` : `senate-meeting:${m.id}`;
    liveKeys.add(sourceKey);
    const host = `U.S. Senate ${m.committee} Committee`;
    const hasRoster = await writeSenateRoster(m.cmteCode, host, startsAt).catch((e) => {
      stats.errors.push(`roster ${m.cmteCode}: ${e.message}`);
      return false;
    });
    const campaign = await getFederalCampaign();
    await upsertEvent({
      slug: `senate-${slugify(m.committee, 30)}-${m.date}`,
      title: senateTitle(m.matter, m.committee),
      summary: `The Senate ${m.committee} Committee meets on kratom. Watch it here live, then call the senators on the committee.`.slice(0, 600),
      jurisdiction: "US",
      host_body: host,
      location: m.room ? `Senate room ${m.room}` : null,
      starts_at: startsAt,
      ends_at: null,
      embed_url: filename ? `https://www.senate.gov/isvp/?auto_play=false&comm=${encodeURIComponent(new URL(m.videoUrl).searchParams.get("comm") ?? "")}&filename=${filename}&stt=0` : null,
      watch_url: SENATE_SCHEDULE,
      committee_name: hasRoster ? host : null,
      official_role: "us_senate",
      campaign_slug: campaign,
      call_script: null,
      feature_until: new Date(Date.parse(startsAt) + FEATURE_DAYS * 86_400_000).toISOString(),
      source: "senate_schedule",
      source_key: sourceKey,
      body_md: autoBody({
        kind: m.type,
        when: fmtEt(startsAt),
        where: m.room ? `Senate room ${m.room}, Washington, D.C.` : null,
        agenda: m.matter,
        noticeUrl: SENATE_SCHEDULE,
        isFederal: true,
      }),
    });
  }

  // Meetings the Senate dropped from its schedule, or marked postponed.
  const { data: ours } = await sb
    .from("live_events")
    .select("id, slug, source_key")
    .eq("source", "senate_schedule")
    .eq("active", true)
    .gte("starts_at", new Date().toISOString());
  for (const r of ours ?? []) {
    if (liveKeys.has(r.source_key)) continue;
    log(`  - ${r.slug} (dropped or postponed by the Senate)`);
    if (!DRY) await sb.from("live_events").update({ active: false, updated_at: new Date().toISOString() }).eq("id", r.id);
    stats.deactivated++;
  }
}

const feeds = new Map();
/** The committee's YouTube stream for this hearing, or null. One feed read per channel per run. */
async function houseStream(committeeLine, title, startsAt) {
  const channel = houseChannelFor(committeeLine);
  if (!channel) return null;
  if (!feeds.has(channel)) {
    feeds.set(
      channel,
      await fetchText(`https://www.youtube.com/feeds/videos.xml?channel_id=${channel}`)
        .then(parseYoutubeFeed)
        .catch((e) => {
          stats.errors.push(`youtube feed: ${e.message}`);
          return [];
        }),
    );
  }
  return matchHearingVideo(feeds.get(channel), title, startsAt);
}

async function house() {
  let days = 0;
  const hits = [];
  for (let i = 0; i <= DAYS; i++) {
    const d = new Date(Date.now() + i * 86_400_000);
    const html = await fetchText(HOUSE_DAY + houseDayId(d)).catch((e) => {
      stats.errors.push(`house day: ${e.message}`);
      return null;
    });
    if (html === null) continue;
    days++;
    for (const ev of parseHouseDay(html)) if (isKratomTitle(ev.title)) hits.push(ev);
  }
  log(`House: ${days} days read, ${hits.length} meetings on kratom`);
  for (const h of hits) {
    const page = await fetchText(HOUSE_EVENT + h.eventId).catch((e) => {
      stats.errors.push(`house event ${h.eventId}: ${e.message}`);
      return null;
    });
    const p = page && parseHouseEvent(page);
    if (!p?.date) continue;
    if (/postpone|cancel/i.test(`${p.title} ${h.title}`)) continue;
    const startsAt = easternToUtcIso(p.date, p.startTime ?? "10:00:00");
    const endsAt = p.endTime ? easternToUtcIso(p.date, p.endTime) : null;
    const committee = p.committee || "House committee";
    const notice = HOUSE_EVENT + h.eventId;
    const video = await houseStream(committee, p.title || h.title, startsAt);
    if (video) log(`  video: youtube ${video}`);
    await upsertEvent({
      slug: `house-${slugify(committee.replace(/^(Committee|Subcommittee) on /i, ""), 30)}-${p.date}`,
      title: `House ${committee.replace(/^Committee on /i, "")}: ${p.title || h.title}`.slice(0, 200),
      summary: `A U.S. House ${p.kind} on kratom. ${video ? "Watch it here live" : "Follow it here"}, then call your representative.`,
      jurisdiction: "US",
      host_body: `U.S. House ${committee}`.slice(0, 200),
      location: p.room ? `House room ${p.room}` : null,
      starts_at: startsAt,
      ends_at: endsAt,
      embed_url: video ? `https://www.youtube-nocookie.com/embed/${video}` : null,
      watch_url: video ? `https://www.youtube.com/watch?v=${video}` : notice,
      committee_name: null,
      official_role: "us_house",
      campaign_slug: await getFederalCampaign(),
      call_script: null,
      feature_until: new Date(Date.parse(startsAt) + FEATURE_DAYS * 86_400_000).toISOString(),
      source: "house_calendar",
      source_key: `house-event:${h.eventId}`,
      body_md: autoBody({
        kind: p.kind,
        when: fmtEt(startsAt),
        where: p.room ? `${p.room}, Washington, D.C.` : null,
        agenda: p.title || h.title,
        noticeUrl: notice,
        isFederal: true,
      }),
    });
  }
}

/** State committee name variants: "Senate Judiciary Committee" → "Judiciary". */
function committeeVariants(name) {
  const base = String(name ?? "").trim();
  const bare = base.replace(/^(House|Senate|Assembly|Joint)\s+/i, "").replace(/\s+Committee$/i, "").replace(/^Committee on\s+/i, "").trim();
  return [...new Set([base, bare, `${bare} Committee`].filter((s) => s.length >= 3))];
}

async function states() {
  const now = Date.now();
  const { data: rows, error } = await sb
    .from("bill_hearings")
    .select("bill_id, state, bill_number, starts_at, committee, location, source_url")
    .eq("time_known", true)
    .gte("starts_at", new Date(now - 6 * 3_600_000).toISOString())
    .lte("starts_at", new Date(now + DAYS * 86_400_000).toISOString())
    .limit(200);
  if (error) throw error;
  const groups = new Map();
  for (const r of rows ?? []) {
    if (!r.state || !r.starts_at) continue;
    const key = `${r.state}|${slugify(r.committee || "committee", 50)}|${r.starts_at}`;
    const g = groups.get(key) ?? { ...r, bills: new Set(), billIds: new Set() };
    if (r.bill_number) g.bills.add(r.bill_number);
    if (r.bill_id) g.billIds.add(r.bill_id);
    groups.set(key, g);
  }
  log(`States: ${(rows ?? []).length} hearings with a time, ${groups.size} meetings`);
  if (groups.size === 0) return;
  const { data: st } = await sb.from("states").select("abbr, name");
  const stateName = new Map((st ?? []).map((s) => [s.abbr, s.name]));

  for (const [key, g] of groups) {
    const name = stateName.get(g.state) ?? g.state;
    const chamber = /^senate/i.test(g.committee ?? "") ? "state_senate" : /^(house|assembly)/i.test(g.committee ?? "") ? "state_house" : null;
    // The call list: this state's members of the committee, if we know them.
    let committeeName = null;
    if (g.committee) {
      const { data: lc } = await sb
        .from("legislator_committees")
        .select("committee_name, legislators!inner(state)")
        .in("committee_name", committeeVariants(g.committee))
        .eq("legislators.state", g.state)
        .limit(1);
      committeeName = lc?.[0]?.committee_name ?? null;
    }
    const { data: camp } = g.billIds.size
      ? await sb.from("campaigns").select("slug").eq("active", true).in("bill_id", [...g.billIds]).order("created_at", { ascending: false }).limit(1)
      : { data: [] };
    const bills = [...g.bills].join(", ");
    const watch = /^https:\/\//.test(g.source_url ?? "") ? g.source_url : null;
    await upsertEvent({
      slug: `${g.state.toLowerCase()}-${slugify(g.committee || "hearing", 30)}-${g.starts_at.slice(0, 10)}`,
      title: `${name} ${g.committee || "committee"}: hearing on ${bills || "kratom"}`.slice(0, 200),
      summary: `${name} lawmakers take up ${bills || "a kratom bill"}. Follow it here, then call the committee members.`.slice(0, 600),
      jurisdiction: g.state,
      host_body: `${name} ${g.committee || "Legislature"}`.slice(0, 200),
      location: g.location ? String(g.location).slice(0, 200) : null,
      starts_at: g.starts_at,
      ends_at: null,
      embed_url: null,
      watch_url: watch,
      committee_name: committeeName,
      official_role: committeeName ? chamber : null,
      campaign_slug: camp?.[0]?.slug ?? null,
      call_script: null,
      feature_until: new Date(Date.parse(g.starts_at) + FEATURE_DAYS * 86_400_000).toISOString(),
      source: "bill_hearings",
      source_key: `state-hearing:${key}`.slice(0, 300),
      body_md: autoBody({
        kind: "hearing",
        when: fmtEt(g.starts_at),
        where: g.location,
        agenda: bills ? `${bills} (${name})` : null,
        noticeUrl: watch ?? `https://www.ikratom.org/states/${g.state}`,
        isFederal: false,
      }),
    });
  }
}

/** A new page should reach signed-out visitors now, not when Cloudflare's copy
 *  of the home page expires (up to 3 h). Purges a few URLs, never everything. */
async function purgeEdge() {
  const token = process.env.CLOUDFLARE_CACHE_TOKEN;
  if (DRY || stats.inserted === 0 || !token) return;
  try {
    const r = await fetch(`https://api.cloudflare.com/client/v4/zones/${CF_ZONE}/purge_cache`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ files: [`${SITE}/`, `${SITE}/news`, `${SITE}/live`] }),
      signal: AbortSignal.timeout(15_000),
    });
    log(r.ok ? "Cloudflare: home, news and /live cleared" : `Cloudflare purge: HTTP ${r.status}`);
  } catch (e) {
    stats.errors.push(`purge: ${e.message}`);
  }
}

async function tag(status, notes) {
  if (DRY) return;
  try {
    await sb.from("scraper_runs").insert({
      source: SOURCE,
      started_at: new Date(t0).toISOString(),
      finished_at: new Date().toISOString(),
      status,
      rows_added: stats.inserted,
      rows_updated: stats.updated + stats.deactivated,
      notes: String(notes).slice(0, 500),
    });
  } catch {
    /* best-effort */
  }
}

let fatal = 0;
for (const [name, fn] of [["senate", senate], ["house", house], ["states", states]]) {
  try {
    await fn();
  } catch (e) {
    fatal++;
    stats.errors.push(`${name}: ${e.message}`);
    console.error(`${name} failed: ${e.message}`);
  }
}
await purgeEdge();
const summary = `found ${stats.found}, new ${stats.inserted}, updated ${stats.updated}, off ${stats.deactivated}, roster ${stats.roster}${stats.errors.length ? ` · ${stats.errors.join(" | ")}` : ""}`;
log(`${DRY ? "[dry run] " : ""}${summary}`);
await tag(fatal === 3 ? "error" : fatal || stats.errors.length ? "partial" : "success", summary);
process.exit(fatal === 3 ? 1 : 0);
