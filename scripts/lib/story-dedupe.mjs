/**
 * One story, many outlets. A single event reaches us as five or six articles
 * (Louisiana's Oct 2026 emergency rule came from WWL, WGNO, KTVE, NOLA, KATC
 * and WBRZ inside two days), so anything that notifies people has to collapse
 * them. Headlines whose significant words overlap >= 45% are one story.
 *
 * Shared by the email digest (send-email-notifications.mjs) and the state-news
 * push (push-state-news.mjs), which until 2026-10-23 pushed every outlet.
 */
const STOP = new Set("a an the of to in on for and or with by at from as is are was be over after into its their his her this that federal state".split(" "));

/** Significant words of a headline. A leading "Source: " label is ignored. */
export function headlineWords(title) {
  return new Set(
    String(title ?? "")
      .toLowerCase()
      .replace(/^[^a-z0-9]*[a-z]+:\s*/, "")
      .replace(/[^a-z0-9 ]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !STOP.has(w)),
  );
}

/** Share of the shorter headline's words that the other one also has. */
export function headlineOverlap(a, b) {
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n / Math.max(1, Math.min(a.size, b.size));
}

/** True when two headlines (as headlineWords sets) report the same story. */
export function sameStory(a, b) {
  return a.size >= 3 && headlineOverlap(a, b) >= 0.45;
}

/** Drop exact link/title repeats, then near-duplicate headlines. Keeps the first of each story. */
export function dedupeStories(items) {
  const seen = new Set(), kept = [];
  for (const n of items) {
    const k = n.link || n.title;
    if (seen.has(k)) continue;
    const w = headlineWords(n.title);
    if (kept.some((m) => sameStory(w, m.w))) continue;
    seen.add(k); kept.push({ ...n, w });
  }
  return kept;
}

// ── The publish gate's stricter test ────────────────────────────────────────
//
// sameStory above is loose on purpose: it trims a digest, where a missed merge
// costs one extra line. Publishing an intel alert is different. The alert's
// duplicate key is headline + state, and the state follows the OUTLET, so one
// wire story ran as 15 published alerts on 2026-12-07..12, seven of them tagged
// to the TV station's state (MD, WA, NC, FL, CO, GA, IL). Here a false match
// hides a real event, so the test is strict and refuses template headlines that
// differ only in the place ("Jackson County leaders to discuss ban on kratom
// products" vs "Clay County leaders ...").

const STRICT_STOP = new Set(
  ("the a an and or of to in on for with at by from as is are was were be been it its this that these those " +
    "after over under into about says said will would could may can has have had not but than then " +
    "what who why how when where his her their our your you we they he she them").split(" "),
);

// Words every kratom-policy headline shares. Two headlines that agree only on
// these have not been shown to report the same event.
const POLICY_WORDS = new Set(
  ("kratom ban bans banned banning banns city cities county counties council councils board boards commission " +
    "commissioners commissioner supervisors leaders officials lawmakers legislators vote votes voted voting " +
    "approve approves approved pass passes passed sale sales sell selling sold product products ordinance ordinances " +
    "synthetic 7oh restriction restrictions restrict restricts considers consider considering discuss discusses " +
    "weigh weighs proposed proposal proposes new law laws bill bills state states town towns village local store " +
    "stores shop shops gas station stations heroin legislation regulate regulates regulation regulations moves move " +
    "plan plans take takes effect effective public hearing meeting tonight today week news").split(" "),
);

/**
 * A headline with its outlet suffix removed ("… - WBTV", "… | FOX21 News
 * Colorado"), case kept. A suffix needs spaces around its dash, so a
 * hyphenated word ("7-OH ban") survives.
 */
export function stripOutletSuffix(title) {
  let t = String(title ?? "").replace(/\s+/g, " ").trim();
  for (let i = 0; i < 2; i++) {
    const next = t.replace(/\s+[-—–|]\s+[^-—–|]{1,60}$/, "");
    if (next === t || next.length < 15) break;
    t = next;
  }
  return t;
}

/** A headline with its outlet suffix removed, lower-cased. */
export function headlineKey(title) {
  return stripOutletSuffix(title).toLowerCase();
}

/** The headline's words in order, punctuation dropped, outlet suffix stripped. */
function orderedWords(title) {
  return headlineKey(title).replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
}

/** Significant words of a headline (outlet suffix stripped). */
export function titleTokens(title) {
  return [...new Set(orderedWords(title).filter((w) => w.length >= 3 && !STRICT_STOP.has(w)))];
}

/** The tokens that name THIS event: who, where, what beyond the policy vocabulary. */
function eventTokens(tokens) {
  return tokens.filter((w) => !POLICY_WORDS.has(w));
}

/**
 * Do two headlines report the same event? True for:
 *   - the same headline (outlet suffix aside) naming something specific;
 *   - one headline continuing the other ("… synthetic kratom" / "… synthetic
 *     kratom but spare plant favored by supplement users");
 *   - a close rewording (Jaccard >= 0.75 on significant words).
 * The last two also need two shared event words, and a close rewording that
 * swaps exactly one word each way (a place, usually) is NOT the same story.
 */
export function sameStoryHeadline(a, b) {
  const A = titleTokens(a), B = titleTokens(b);
  if (!A.length || !B.length) return false;
  const setB = new Set(B);
  const shared = A.filter((w) => setB.has(w));
  const sharedEvent = eventTokens(shared).length;

  const ka = orderedWords(a).join(" "), kb = orderedWords(b).join(" ");
  if (ka.length >= 25 && ka === kb) return sharedEvent >= 1;
  if (sharedEvent < 2) return false;

  const [short, long] = ka.length <= kb.length ? [ka, kb] : [kb, ka];
  const shortTokens = ka.length <= kb.length ? A : B;
  if (shortTokens.length >= 5 && long.startsWith(short + " ")) return true;

  const fewest = Math.min(A.length, B.length);
  const jaccard = shared.length / (A.length + B.length - shared.length);
  if (fewest < 5 || jaccard < 0.75) return false;
  const onlyA = A.length - shared.length, onlyB = B.length - shared.length;
  return !(onlyA === 1 && onlyB === 1);
}
