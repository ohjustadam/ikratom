/**
 * openstates-budget.mjs — one budget for the shared OpenStates key.
 *
 * The key allows 250 calls per UTC day, and refused calls count against it.
 * Measured 2026-12-13: the daily jobs asked for ~340 ("exceeded limit of
 * 250/day: 339"). The sponsor sync re-read all ~150 tracked bills every day,
 * the journey enricher retried the same 30 never-found bills every day, and
 * the jobs ran side by side into the key's ~10-a-minute burst limit, so the
 * sweep and the vote sync read a burst refusal as "today's quota is gone" and
 * stopped after 0-16 calls (1-3 of 51 states swept a day, vote sync refused
 * every day since at least 12-10).
 *
 * Every daily job now takes its calls through createOpenStatesClient():
 *   - a fixed share per job (JOB_BUDGETS, ≤ 80% of the key together);
 *   - one call per MIN_INTERVAL_MS, so the burst limit is never tripped;
 *   - the first daily-limit answer stops the job (no retry: it would be
 *     refused and still counted); a burst answer waits once, then stops;
 *   - a summary for scraper_runs notes: openstates_calls=N refused=M.
 * And each job visits what is due first (dueItems over openstates_checks,
 * migration 0354), so a capped job rotates instead of starving its tail.
 */

const DAY_MS = 86_400_000;

/** Calls per key per UTC day. Refusals count. */
export const KEY_DAILY_LIMIT = 250;

/** Measured 12-13: about ten calls a minute, then 429 for 20-40 s. */
export const BURST_PER_MINUTE = 10;

/** ≥ 7 s apart: at most nine calls in any 60 s window. */
export const MIN_INTERVAL_MS = 7_000;

/**
 * Each daily job's share, in the order cron-daily.yml runs them (one after
 * another, so they never share a minute). What is left over is the reserve:
 * manual runs, the admin sync buttons, a rerun of the daily workflow.
 */
export const JOB_BUDGETS = Object.freeze({
  // Committee agendas of in-session states: the time-critical heads-ups.
  hearings: 50,
  // One combined keyword query per state, updated since its last visit.
  sweep: 60,
  // Roll calls for tracked bills that have none yet.
  votes: 25,
  // Sponsors of tracked bills that are due (new, moved, or not read in 14 days).
  sponsors: 30,
  // Version text for bills that have no journey yet.
  journey: 20,
});

/** The share of the key the daily jobs may plan for, together. */
export const PLANNED_SHARE = 0.8;

export class OpenStatesStop extends Error {
  /** @param {string} reason */
  constructor(reason) {
    super(reason);
    this.name = "OpenStatesStop";
    this.reason = reason;
  }
}

/**
 * Read a refusal. OpenStates answers 429 with a body like
 * `exceeded limit of 250/day: 339` (the daily cap and the count so far) or a
 * per-minute equivalent. Anything else that is a 429 is treated as a burst.
 * @param {number} status
 * @param {string} body
 * @returns {null | { kind: "daily" | "burst", limit: number | null, used: number | null }}
 */
export function parseRefusal(status, body) {
  if (status !== 429) return null;
  const text = String(body ?? "");
  const m = /exceeded limit of\s*(\d+)\s*\/\s*(day|hour|min(?:ute)?|sec(?:ond)?)\s*:?\s*(\d+)?/i.exec(text);
  if (m) {
    return { kind: /^day$/i.test(m[2]) ? "daily" : "burst", limit: Number(m[1]), used: m[3] ? Number(m[3]) : null };
  }
  if (/per ?day|\/ ?day|daily/i.test(text)) return { kind: "daily", limit: null, used: null };
  return { kind: "burst", limit: null, used: null };
}

/**
 * The OpenStates client every daily job uses.
 * @param {{
 *   apiKey: string,
 *   job: keyof typeof JOB_BUDGETS | string,
 *   maxCalls?: number,
 *   minIntervalMs?: number,
 *   burstWaitMs?: number,
 *   fetchImpl?: typeof fetch,
 *   sleep?: (ms: number) => Promise<void>,
 *   now?: () => number,
 *   log?: (s: string) => void,
 * }} opts
 */
export function createOpenStatesClient({
  apiKey,
  job,
  maxCalls = JOB_BUDGETS[job] ?? 10,
  minIntervalMs = MIN_INTERVAL_MS,
  burstWaitMs = 65_000,
  fetchImpl = fetch,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  now = () => Date.now(),
  log = (s) => console.log(s),
}) {
  // keyUsed: the key's count for the day, when a daily-limit answer gave it.
  const stats = { job, budget: maxCalls, calls: 0, refused: 0, stop: /** @type {string|null} */ (null), keyUsed: /** @type {number|null} */ (null) };
  let lastCallAt = -Infinity;

  function halt(reason) {
    stats.stop = reason;
    throw new OpenStatesStop(reason);
  }

  async function once(url, timeoutMs) {
    if (stats.stop) throw new OpenStatesStop(stats.stop);
    if (stats.calls >= maxCalls) halt(`budget of ${maxCalls} calls spent`);
    const wait = lastCallAt + minIntervalMs - now();
    if (wait > 0) await sleep(wait);
    lastCallAt = now();
    stats.calls++;
    const res = await fetchImpl(url, {
      headers: { "X-API-Key": apiKey, accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text().catch(() => "");
    return { status: res.status, ok: res.ok, text };
  }

  /**
   * GET one OpenStates URL. Resolves with { ok, status, data } for any answer
   * but a refusal (data = parsed JSON when ok, else the body text); throws
   * OpenStatesStop when the job's share is spent or the key refuses.
   * @param {string} url
   * @param {{ timeoutMs?: number }} [o]
   */
  async function get(url, { timeoutMs = 30_000 } = {}) {
    let r = await once(url, timeoutMs);
    let refusal = parseRefusal(r.status, r.text);
    if (refusal) {
      stats.refused++;
      if (refusal.kind === "daily" && refusal.used != null) stats.keyUsed = refusal.used;
      if (refusal.kind === "daily") halt(`daily key limit${refusal.used != null ? ` (${refusal.used}/${refusal.limit})` : ""}`);
      log(`    OpenStates burst limit — waiting ${Math.round(burstWaitMs / 1000)}s once`);
      await sleep(burstWaitMs);
      r = await once(url, timeoutMs);
      refusal = parseRefusal(r.status, r.text);
      if (refusal) {
        stats.refused++;
        if (refusal.kind === "daily" && refusal.used != null) stats.keyUsed = refusal.used;
        halt(refusal.kind === "daily" ? `daily key limit${refusal.used != null ? ` (${refusal.used}/${refusal.limit})` : ""}` : "refused twice in a row");
      }
    }
    let data = r.text;
    if (r.ok) {
      try { data = JSON.parse(r.text); } catch { data = null; }
    }
    return { ok: r.ok, status: r.status, data };
  }

  /** `openstates_calls=N refused=M budget=B[ stop="…"]`, for scraper_runs notes. */
  function summary() {
    return `openstates_calls=${stats.calls} refused=${stats.refused} budget=${maxCalls}`
      + (stats.stop ? ` stop="${stats.stop}"` : "");
  }

  return { get, stats, summary, get stopped() { return stats.stop; } };
}

/**
 * The bill sweep's one query per state. OpenStates' `q` takes web-search
 * syntax, so the four keywords the sweep used to send as four queries are one
 * (checked 2026-12-14, NY: kratom 36 bills, mitragynine 12, this 39).
 */
export const SWEEP_QUERY = 'kratom OR mitragynine OR 7-hydroxymitragynine OR "7-OH"';

/**
 * One page of a state's kratom bills changed since `since` (YYYY-MM-DD), with
 * their abstracts and sources. `include` is repeated, never comma-joined: a
 * joined list is one invalid member and the call comes back 422.
 * @param {{ state: string, since?: string | null, page?: number }} o
 */
export function sweepUrl({ state, since = null, page = 1 }) {
  const u = new URL("https://v3.openstates.org/bills");
  u.searchParams.set("jurisdiction", String(state).toLowerCase());
  u.searchParams.set("q", SWEEP_QUERY);
  if (since) u.searchParams.set("updated_since", since);
  u.searchParams.set("sort", "updated_desc");
  u.searchParams.set("page", String(page));
  u.searchParams.set("per_page", "20");
  u.searchParams.append("include", "abstracts");
  u.searchParams.append("include", "sources");
  return u.toString();
}

/**
 * The date a state's sweep reads from: two days before its last good visit
 * (late-posted actions), or 90 days back on a first visit.
 * @param {{ checked_at: string } | undefined} lastOk
 * @param {number} [now]
 */
export function sweepSince(lastOk, now = Date.now()) {
  const at = lastOk ? Date.parse(lastOk.checked_at) : NaN;
  const from = Number.isFinite(at) ? at - 2 * DAY_MS : now - 90 * DAY_MS;
  return new Date(from).toISOString().slice(0, 10);
}

/** "SB 821", "HF 3453", "S 8925A", "LD 1", "HJR 12" — not "Lynden-Ord-2026". */
export function isLegislativeIdentifier(billNumber) {
  return /^[A-Z]{1,6}\.?\s*\d{1,5}[A-Z]{0,2}$/i.test(String(billNumber ?? "").trim());
}

/**
 * The items a capped job should visit, most-due first.
 *   - never checked: due, first, in the order given (callers pass priority order);
 *   - last outcome "ok": due once okDays have passed, or when changedAt(item)
 *     is newer than the check (a bill that moved);
 *   - "none" or "not_found": due once missDays have passed, or when it moved;
 *   - "error" (a failed read, not an answer): due once errorDays have passed;
 *   - among the due, the longest-unchecked go first.
 * @template T
 * @param {T[]} items
 * @param {Map<string, { checked_at: string, outcome: string }>} checks
 * @param {{ key: (item: T) => string, changedAt?: (item: T) => string | null | undefined,
 *           okDays: number, missDays: number, errorDays?: number, now?: number }} opts
 * @returns {T[]}
 */
export function dueItems(items, checks, { key, changedAt = () => null, okDays, missDays, errorDays = 1, now = Date.now() }) {
  const never = [];
  const due = [];
  for (const item of items) {
    const c = checks.get(key(item));
    if (!c) { never.push(item); continue; }
    const at = Date.parse(c.checked_at);
    if (!Number.isFinite(at)) { never.push(item); continue; }
    const age = now - at;
    const changed = changedAt(item);
    const movedSince = changed != null && Date.parse(changed) > at;
    const wait = c.outcome === "ok" ? okDays : c.outcome === "error" ? errorDays : missDays;
    const isDue = age >= wait * DAY_MS || (c.outcome !== "error" && movedSince);
    if (isDue) due.push({ item, at });
  }
  due.sort((a, b) => a.at - b.at);
  return [...never, ...due.map((d) => d.item)];
}

/**
 * Last check per item for one job (openstates_checks, migration 0354).
 * A read failure returns an empty map: the job then visits in priority order.
 * @param {any} sb  service-role Supabase client
 * @param {string} job
 * @returns {Promise<Map<string, { checked_at: string, outcome: string, found: number }>>}
 */
export async function loadChecks(sb, job) {
  const out = new Map();
  const { data, error } = await sb.from("openstates_checks")
    .select("item_key, checked_at, outcome, found").eq("job", job).range(0, 999);
  if (error) { console.log(`  (openstates_checks unreadable: ${error.message} — visiting in priority order)`); return out; }
  for (const r of data ?? []) out.set(r.item_key, r);
  return out;
}

/**
 * Record a visit. Best-effort: a failed write only means the item is due again.
 * @param {any} sb
 * @param {{ job: string, key: string, outcome: "ok" | "none" | "not_found" | "error", calls?: number, found?: number }} row
 */
export async function recordCheck(sb, { job, key, outcome, calls = 1, found = 0 }) {
  try {
    await sb.from("openstates_checks").upsert(
      { job, item_key: String(key), checked_at: new Date().toISOString(), outcome, calls, found },
      { onConflict: "job,item_key" },
    );
  } catch { /* best-effort */ }
}
