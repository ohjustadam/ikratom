// live-hearing-sources.mjs: pure parsers + helpers for discover-live-hearings.mjs.
// No I/O here, so tests/live-hearing-sources.test.ts can pin every format.
//
// Sources (all keyless, all official):
//   - Senate: https://www.senate.gov/general/committee_schedules/hearings.xml
//     One <meeting> per scheduled committee meeting, WITH the Senate's own video
//     player URL (www.senate.gov/isvp/?comm=..&filename=..), which plays live and
//     then the replay. Rosters: senate.gov committee_memberships_<CODE>.htm.
//   - House: https://docs.house.gov/Committee/Calendar/ByDay.aspx?DayID=MMDDYYYY
//     lists the day's meetings with titles; ByEvent.aspx?EventID=N has the
//     committee, time and room. No video URL there (committees stream on their
//     own YouTube channels), so House pages link the official notice.
//   - States: our own bill_hearings table (NJ agenda, LegiScan calendar,
//     OpenStates events), which only holds hearings on bills we track.

/** Kratom words, matched against a hearing's title. Tight on purpose: a false
 *  hit puts an unrelated hearing on the home page. */
export const KRATOM_RE = /\b(kratom|7-?oh|7-hydroxy\w*|hydroxymitragynine|mitragyn\w*|pseudoindoxyl|gas station heroin)\b/i;

export function isKratomTitle(s) {
  return KRATOM_RE.test(String(s ?? ""));
}

const ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&#x27;": "'", "&apos;": "'", "&nbsp;": " " };
export function decodeEntities(s) {
  return String(s ?? "")
    .replace(/&(amp|lt|gt|quot|#39|#x27|apos|nbsp);/g, (m) => ENTITIES[m] ?? m)
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

/** <meeting> blocks of the Senate hearings XML. */
export function parseSenateMeetings(xml) {
  const out = [];
  for (const m of String(xml ?? "").matchAll(/<meeting>([\s\S]*?)<\/meeting>/g)) {
    const block = m[1];
    const tag = (t) => {
      const hit = block.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`));
      return hit ? decodeEntities(hit[1]).replace(/\s+/g, " ").trim() : "";
    };
    out.push({
      id: tag("identifier"),
      cmteCode: tag("cmte_code"),
      committee: tag("committee"),
      type: tag("type"),
      date: tag("date_iso_8601"),
      time: tag("time_iso_8601"),
      room: tag("room"),
      videoUrl: tag("video_url"),
      matter: tag("matter"),
    });
  }
  return out;
}

/** "judiciary121526" from a senate.gov isvp URL, or null. */
export function isvpFilename(url) {
  try {
    const u = new URL(url);
    if (u.hostname !== "www.senate.gov" || !/^\/isvp\/?$/.test(u.pathname)) return null;
    const f = u.searchParams.get("filename");
    return f && /^[a-z0-9_-]{3,60}$/i.test(f) ? f : null;
  } catch {
    return null;
  }
}

/** Eastern wall-clock (DST-aware) to a UTC ISO string. */
export function easternToUtcIso(dateYmd, timeHms) {
  const dm = String(dateYmd ?? "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const tm = String(timeHms ?? "").match(/^(\d{1,2}):(\d{2})/);
  if (!dm || !tm) return null;
  const wall = Date.UTC(+dm[1], +dm[2] - 1, +dm[3], +tm[1], +tm[2]);
  let guess = wall + 5 * 3_600_000;
  for (let i = 0; i < 2; i++) guess = wall - easternOffsetMinutes(guess) * 60_000;
  return new Date(guess).toISOString();
}

function easternOffsetMinutes(ms) {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "shortOffset" })
    .formatToParts(new Date(ms))
    .find((p) => p.type === "timeZoneName")?.value ?? "GMT-5";
  const m = name.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
  if (!m) return -300;
  const mins = Number(m[2]) * 60 + Number(m[3] ?? 0);
  return m[1] === "-" ? -mins : mins;
}

/** "Hearings to examine hiding in plain sight, focusing on ..." → a readable title. */
export function senateTitle(matter, committee) {
  let t = String(matter ?? "").replace(/^(business meeting to consider|hearings? to examine)\s+/i, "").replace(/\.$/, "").trim();
  if (t) t = t[0].toUpperCase() + t.slice(1);
  const head = `Senate ${committee} Committee`;
  return t ? `${head}: ${t}`.slice(0, 200) : `${head} hearing`;
}

/** House day page: [{ eventId, title }]. */
export function parseHouseDay(html) {
  const out = [];
  const seen = new Set();
  for (const m of String(html ?? "").matchAll(/ByEvent\.aspx\?EventID=(\d+)"\s*title="([\s\S]*?)">/g)) {
    if (seen.has(m[1])) continue;
    seen.add(m[1]);
    out.push({ eventId: m[1], title: decodeEntities(m[2]).replace(/\s+/g, " ").replace(/^["“]+|["”]+$/g, "").trim() });
  }
  return out;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** House event page → { kind, title, committee, date, startTime, endTime, room }. */
export function parseHouseEvent(html) {
  const text = String(html ?? "")
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, "\n");
  const lines = decodeEntities(text)
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const head = lines.findIndex((l) => /^(Hearing|Markup|Meeting|Business Meeting)\s*:/i.test(l));
  if (head < 0) return null;
  const kindTitle = lines[head].match(/^([A-Za-z ]+?)\s*:\s*(.*)$/);
  const out = {
    kind: kindTitle[1].toLowerCase(),
    title: kindTitle[2].replace(/^["“]+|["”]+$/g, "").trim(),
    committee: "",
    date: null,
    startTime: null,
    endTime: null,
    room: "",
  };
  // The title is sometimes its own text node right after "Hearing:".
  let from = head + 1;
  if (!out.title && lines[from] && !/(Committee|Subcommittee)/.test(lines[from])) {
    out.title = lines[from].replace(/^["“]+|["”]+$/g, "").trim();
    from++;
  }
  for (let i = from; i < Math.min(lines.length, from + 8); i++) {
    const l = lines[i];
    const d = l.match(/(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), ([A-Za-z]+) (\d{1,2}), (\d{4})(?: \((\d{1,2}:\d{2} [AP]M)(?: - (\d{1,2}:\d{2} [AP]M))?\))?/);
    if (d) {
      const mi = MONTHS.indexOf(d[1].toLowerCase());
      if (mi >= 0) out.date = `${d[3]}-${String(mi + 1).padStart(2, "0")}-${String(d[2]).padStart(2, "0")}`;
      out.startTime = to24h(d[4]);
      out.endTime = to24h(d[5]);
      if (lines[i + 1] && !/^Washington/i.test(lines[i + 1])) out.room = lines[i + 1];
      break;
    }
    if (!out.committee && /(Committee|Subcommittee)/.test(l)) out.committee = l;
  }
  return out;
}

function to24h(s) {
  const m = String(s ?? "").match(/^(\d{1,2}):(\d{2}) ([AP])M$/);
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if (m[3] === "P") h += 12;
  return `${String(h).padStart(2, "0")}:${m[2]}:00`;
}

/** "MMDDYYYY" for docs.house.gov DayID. */
export function houseDayId(date) {
  const d = new Date(date);
  return `${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}${d.getUTCFullYear()}`;
}

/**
 * The FULL committee from a senate.gov committee_memberships page: the first
 * table with "Majority Members", before the subcommittee tables.
 * → [{ last, state, role }] with role chair | ranking_member | member.
 */
export function parseSenateRoster(html) {
  const src = String(html ?? "");
  const start = src.search(/Majority Members/i);
  if (start < 0) return [];
  const end = src.indexOf("</table>", start);
  const block = src.slice(start, end > start ? end : undefined);
  const out = [];
  const text = decodeEntities(block.replace(/<br\s*\/?>/gi, "\n").replace(/<\/td>/gi, "\n").replace(/<[^>]+>/g, " "));
  for (const raw of text.split("\n")) {
    const l = raw.replace(/\s+/g, " ").trim();
    const m = l.match(/^([A-Z][A-Za-z'.\- ]+?), [A-Za-z.\- ]+? \(([A-Z]{2})\)(?:,\s*(Chairman|Chairwoman|Chair|Ranking Member|Vice Chairman|Vice Chair))?$/);
    if (!m) continue;
    const role = /^Chair/.test(m[3] ?? "") ? "chair" : /^Ranking/.test(m[3] ?? "") ? "ranking_member" : /^Vice/.test(m[3] ?? "") ? "vice_chair" : "member";
    out.push({ last: m[1].trim(), state: m[2], role });
  }
  return out;
}

export function slugify(s, max = 60) {
  return String(s ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/g, "");
}

/** The write-up an auto-made page starts with. Plain facts from the notice; a
 *  person adds what was said afterwards. */
export function autoBody({ kind, when, where, agenda, noticeUrl, isFederal }) {
  const vote = /markup|business/i.test(kind ?? "")
    ? "- **This is a markup: the committee can vote.** That is when a bill can move, change or stall."
    : "- **A hearing is not a vote.** Lawmakers hear witnesses and ask questions. It builds the record that later votes lean on.";
  return [
    "## What this is",
    "",
    `- **When:** ${when}`,
    where ? `- **Where:** ${where}` : null,
    agenda ? `- **On the agenda:** ${agenda}` : null,
    vote,
    "",
    "## What you can do",
    "",
    "1. **Watch it here.** The video plays on this page while it runs, when the official stream allows it.",
    isFederal
      ? "2. **Call your own members of Congress**, and anyone on the committee below. Offices weigh their own constituents most."
      : "2. **Call the committee members below**, starting with your own legislators.",
    "3. **Keep it short, personal and kind:** why kratom leaf matters to you, and one clear ask.",
    "",
    "We add what was said after it ends.",
    "",
    "## Source",
    "",
    `- [The official notice](${noticeUrl})`,
    "",
    "*This page was made automatically from the official schedule.*",
  ]
    .filter((l) => l !== null)
    .join("\n");
}

// ---------------------------------------------------------------------------
// House video. docs.house.gov carries no player, but each committee schedules
// its YouTube live stream days ahead, titled like the hearing, and the
// channel's keyless feed (youtube.com/feeds/videos.xml) lists it. Channels
// were read from each committee's own site (house.gov/committees), 2026-12-15.
// A committee without a channel here keeps the notice link.

/** House committee name (as house.gov lists it) → its YouTube channel id. */
export const HOUSE_CHANNELS = {
  "Agriculture": "UCWtWf-QUTnJ-UMP5ZNWVB5Q",
  "Appropriations": "UCMaSlF09S0fpoRshS2t_7XA",
  "Armed Services": "UCD506yORW2voSanqEgLOUIQ",
  "Budget": "UCHPaSWprI94UTePSMv0tqnw",
  "Education and Workforce": "UC8Ewe7WqGg01KRNjJCO5cjg",
  "Energy and Commerce": "UC5s1kIfkfWbap31d5ef-VtQ",
  "Financial Services": "UCDQFSLK68yQLJPb8E9ZWmQQ",
  "Foreign Affairs": "UCtxAmeCl0xtSuo7tHZpgcQA",
  "Homeland Security": "UChdT2snPVxfp2m8n4VDdMag",
  "House Administration": "UC8dXTgFnWF8NraBKhF040Qg",
  "Judiciary": "UCdvbanLNRlC0Af1QWeJ9foA",
  "Natural Resources": "UCY08wEbJ8fztRofQ9eZs0-g",
  "Oversight and Government Reform": "UCn8TJ6Tyq2aGvhybME_itDQ",
  "Rules": "UCDNcorctkmOpBfr4sgu6t3w",
  "Science, Space, and Technology": "UCaYdb96bylkWGJgkij-Sk3Q",
  "Small Business": "UCoXvuW2IhFawuNyk4yL3EkQ",
  "Transportation and Infrastructure": "UCP4BbluxW-H6i0VreCszbFA",
  "Veterans' Affairs": "UCOQgnjFDCT6kbC-b-Hy6cqg",
  "Ways and Means": "UC8FSgDMEzdK7j3lsQ4G4L0A",
};

const letters = (s) => String(s ?? "").toLowerCase().replace(/[^a-z]/g, "");

/** "Subcommittee on Health (Committee on Energy and Commerce)" → "Energy and Commerce";
 *  "Committee on the Judiciary" → "Judiciary". */
export function houseParentCommittee(line) {
  const s = String(line ?? "").trim();
  const paren = s.match(/\((?:Permanent Select |Select )?Committee on ([^)]+)\)\s*$/i);
  const name = paren ? paren[1] : s.replace(/^(Permanent Select |Select )?Committee on\s+/i, "");
  return name.replace(/^the\s+/i, "").trim();
}

/** The committee's YouTube channel id, or null. */
export function houseChannelFor(line) {
  const key = letters(houseParentCommittee(line));
  if (!key) return null;
  for (const [name, id] of Object.entries(HOUSE_CHANNELS)) if (letters(name) === key) return id;
  return null;
}

/** A YouTube channel feed → [{ videoId, title, published }]. */
export function parseYoutubeFeed(xml) {
  const out = [];
  for (const m of String(xml ?? "").matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const b = m[1];
    const videoId = b.match(/<yt:videoId>([A-Za-z0-9_-]{6,20})<\/yt:videoId>/)?.[1];
    const title = decodeEntities(b.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "").trim();
    const published = b.match(/<published>([^<]+)<\/published>/)?.[1] ?? null;
    if (videoId && title) out.push({ videoId, title, published });
  }
  return out;
}

const titleWords = (s) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const STOP = new Set(
  "a an and are as at be by for from hearing hearings honorable in is it its of on or our s the to with mr ms dr markup meeting full committee subcommittee purpose u us".split(" "),
);
/** Content words, crudely stemmed, so "Receive" and "Receiving" meet. */
const contentWords = (s) =>
  new Set(
    titleWords(s)
      .split(" ")
      .filter((w) => w && !STOP.has(w))
      .map((w) => (w.length > 4 ? w.replace(/(ing|ed|es|s|e)$/, "") : w)),
  );

/**
 * The committee's stream for this hearing: a video titled like the hearing,
 * posted in the 30 days before it starts (the stream is scheduled ahead; clips
 * come later). Titles match when they are the same, or when nearly all the
 * content words of the shorter one (names, subjects) are in the longer one,
 * at least four of them; generic titles ("Full Committee Markup") never match
 * loosely. The earliest match wins, so the answer does not drift to a clip.
 */
export function matchHearingVideo(entries, hearingTitle, startsAtIso) {
  const want = titleWords(hearingTitle);
  const start = Date.parse(startsAtIso);
  if (want.length < 8 || !Number.isFinite(start)) return null;
  const wantSet = contentWords(hearingTitle);
  const hits = (entries ?? []).filter((e) => {
    const t = Date.parse(e.published ?? "");
    if (!Number.isFinite(t) || t > start + 3_600_000 || t < start - 30 * 86_400_000) return false;
    if (titleWords(e.title) === want) return true;
    const gotSet = contentWords(e.title);
    const shared = [...wantSet].filter((w) => gotSet.has(w)).length;
    return shared >= 4 && shared / Math.min(wantSet.size, gotSet.size) >= 0.8;
  });
  hits.sort((a, b) => Date.parse(a.published) - Date.parse(b.published));
  return hits[0]?.videoId ?? null;
}
