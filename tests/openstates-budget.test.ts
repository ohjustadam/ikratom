import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  KEY_DAILY_LIMIT, BURST_PER_MINUTE, MIN_INTERVAL_MS, JOB_BUDGETS, PLANNED_SHARE,
  OpenStatesStop, parseRefusal, createOpenStatesClient, dueItems, sweepUrl, sweepSince, SWEEP_QUERY,
  isLegislativeIdentifier,
} from "../scripts/lib/openstates-budget.mjs";

/**
 * The shared OpenStates key (250 calls/UTC day, refusals count, ~10/minute
 * burst limit). On 2026-12-13 the daily jobs asked it for ~340 calls, ran side
 * by side into the burst limit, and read those refusals as "quota gone": the
 * bill sweep reached 1-3 of 51 states a day and the vote sync was refused
 * daily. These tests hold the budget to the key, the workflow to the budget,
 * and the client to the refusal rules.
 */

type FakeAnswer = { status: number; body?: string };

function fakeKey(answers: FakeAnswer[]) {
  const urls: string[] = [];
  const sleeps: number[] = [];
  let clock = 1_000_000;
  const fetchImpl = (async (url: string) => {
    urls.push(String(url));
    const a = answers.shift() ?? { status: 200, body: "{}" };
    return { status: a.status, ok: a.status >= 200 && a.status < 300, text: async () => a.body ?? "{}" };
  }) as unknown as typeof fetch;
  const sleep = async (ms: number) => { sleeps.push(ms); clock += ms; };
  return { fetchImpl, sleep, now: () => clock, urls, sleeps, tick: (ms: number) => { clock += ms; } };
}

const quiet = () => {};

describe("OpenStates key budget", () => {
  it("the daily jobs' shares fit inside the key with a reserve", () => {
    const shares = Object.values(JOB_BUDGETS) as number[];
    expect(shares.length).toBe(5);
    for (const s of shares) expect(s).toBeGreaterThan(0);
    const total = shares.reduce((a, b) => a + b, 0);
    expect(total).toBeLessThanOrEqual(KEY_DAILY_LIMIT * PLANNED_SHARE);
  });

  it("the pacing never reaches the burst limit in any 60 s window", () => {
    const worstCaseInAMinute = Math.floor(60_000 / MIN_INTERVAL_MS) + 1;
    expect(worstCaseInAMinute).toBeLessThan(BURST_PER_MINUTE);
  });

  it("cron-daily.yml gives each job its share and runs them one after another", () => {
    const wf = readFileSync(join(".github", "workflows", "cron-daily.yml"), "utf8").replace(/\r\n/g, "\n"); // a Windows checkout is CRLF
    const share = (script: string) => {
      const m = new RegExp(`scripts/${script.replace(/[.]/g, "\\.")}[^\\n]*--max-calls (\\d+)`).exec(wf);
      expect(m, `${script} has no --max-calls in cron-daily.yml`).not.toBeNull();
      return Number(m![1]);
    };
    expect(share("sync-openstates-hearings.mjs")).toBe(JOB_BUDGETS.hearings);
    expect(share("sync-bills.mjs")).toBe(JOB_BUDGETS.sweep);
    expect(share("sync-bill-votes-via-openstates.mjs")).toBe(JOB_BUDGETS.votes);
    expect(share("sync-bill-sponsors.mjs")).toBe(JOB_BUDGETS.sponsors);
    expect(share("enrich-bill-journey.mjs")).toBe(JOB_BUDGETS.journey);

    const needs = (job: string) => {
      const start = wf.indexOf(`\n  ${job}:\n`);
      expect(start, `no job ${job}`).toBeGreaterThan(-1);
      const next = wf.slice(start + 1).search(/\n {2}[a-z0-9_-]+:\s*\n/);
      const block = next < 0 ? wf.slice(start) : wf.slice(start, start + 1 + next);
      return /\n {4}needs:\s*([^\n]+)/.exec(block)?.[1] ?? "";
    };
    // hearings → legiscan-wide-pass (sweep, votes) → sponsors → journey
    expect(needs("legiscan-wide-pass")).toContain("openstates-hearings");
    expect(needs("sync-bill-sponsors-all")).toContain("legiscan-wide-pass");
    expect(needs("enrich-bill-journey")).toContain("sync-bill-sponsors-all");
  });

  it("every scheduled script that calls OpenStates goes through the budget client", () => {
    const callers: string[] = [];
    for (const f of readdirSync(join(".github", "workflows"))) {
      if (!f.endsWith(".yml")) continue;
      const wf = readFileSync(join(".github", "workflows", f), "utf8").replace(/\r\n/g, "\n");
      if (!/^\s*schedule:/m.test(wf)) continue;
      for (const m of wf.matchAll(/scripts\/([A-Za-z0-9_./-]+\.mjs)/g)) {
        if (m[1] === "lib/openstates-budget.mjs") continue; // the client itself
        let body: string;
        try { body = readFileSync(join("scripts", m[1]), "utf8"); } catch { continue; }
        // A keyless --api fallback (the committee sync) is not a daily caller.
        const calls = /v3\.openstates\.org|openStatesEventsUrl|sweepUrl\(/.test(body) && !/USE_API = args\.includes\("--api"\)/.test(body);
        if (!calls) continue;
        callers.push(m[1]);
        expect(body, `${m[1]} calls OpenStates without createOpenStatesClient`).toMatch(/createOpenStatesClient\(/);
        // The client sets the key header; a script that sets it calls around the budget.
        expect(body, `${m[1]} sends the OpenStates key itself`).not.toMatch(/["']X-API-KEY["']\s*:/i);
      }
    }
    // Non-vacuity: the five daily jobs are found by the scan.
    for (const s of ["sync-openstates-hearings.mjs", "sync-bills.mjs", "sync-bill-votes-via-openstates.mjs", "sync-bill-sponsors.mjs", "enrich-bill-journey.mjs"]) {
      expect(callers).toContain(s);
    }
  });

  it("no page spends the key while rendering", () => {
    // The bill page did (2026-12-14): every cache-miss render was one call,
    // and every one came back 422. API routes and admin actions are run on purpose.
    const pages: string[] = [];
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) { if (n !== "api") walk(p); }
        else if (/\.(ts|tsx)$/.test(n)) pages.push(p);
      }
    };
    walk(join("src", "app"));
    expect(pages.length).toBeGreaterThan(50);
    // Library modules that call OpenStates: a page must not import one either.
    const libCallers: string[] = [];
    const scan = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) scan(p);
        else if (/\.(ts|tsx)$/.test(n) && /v3\.openstates\.org/.test(readFileSync(p, "utf8"))) {
          libCallers.push("@/" + p.replace(/\\/g, "/").replace(/^src\//, "").replace(/\.(ts|tsx)$/, ""));
        }
      }
    };
    scan(join("src", "lib"));
    scan(join("src", "modules"));
    expect(libCallers, "the scan finds the admin legislator sync").toContain("@/lib/sync/openstates");
    for (const p of pages) {
      const body = readFileSync(p, "utf8");
      expect(body, `${p} calls OpenStates`).not.toMatch(/v3\.openstates\.org|OPENSTATES_API_KEY/);
      for (const mod of libCallers) expect(body, `${p} imports ${mod}, which calls OpenStates`).not.toContain(`"${mod}"`);
    }
  });
});

describe("parseRefusal", () => {
  it("reads the daily limit and the count so far", () => {
    expect(parseRefusal(429, "exceeded limit of 250/day: 339")).toEqual({ kind: "daily", limit: 250, used: 339 });
  });
  it("reads a per-minute limit as a burst", () => {
    expect(parseRefusal(429, "exceeded limit of 10/minute: 11")).toEqual({ kind: "burst", limit: 10, used: 11 });
  });
  it("treats an unexplained 429 as a burst and anything else as no refusal", () => {
    expect(parseRefusal(429, "Too Many Requests")?.kind).toBe("burst");
    expect(parseRefusal(200, "exceeded limit of 250/day: 339")).toBeNull();
    expect(parseRefusal(422, "")).toBeNull();
  });
});

describe("createOpenStatesClient", () => {
  it("stops at its share without calling again", async () => {
    const k = fakeKey([]);
    const os = createOpenStatesClient({ apiKey: "k", job: "votes", maxCalls: 2, fetchImpl: k.fetchImpl, sleep: k.sleep, now: k.now, log: quiet });
    await os.get("https://v3.openstates.org/a");
    await os.get("https://v3.openstates.org/b");
    await expect(os.get("https://v3.openstates.org/c")).rejects.toBeInstanceOf(OpenStatesStop);
    expect(k.urls).toHaveLength(2);
    expect(os.stopped).toMatch(/budget of 2/);
    expect(os.summary()).toMatch(/^openstates_calls=2 refused=0 budget=2 stop="budget of 2 calls spent"$/);
  });

  it("stops at the first daily-limit answer, without a retry", async () => {
    const k = fakeKey([{ status: 429, body: "exceeded limit of 250/day: 251" }]);
    const os = createOpenStatesClient({ apiKey: "k", job: "sweep", fetchImpl: k.fetchImpl, sleep: k.sleep, now: k.now, log: quiet });
    await expect(os.get("https://v3.openstates.org/a")).rejects.toThrow(/daily key limit \(251\/250\)/);
    await expect(os.get("https://v3.openstates.org/b")).rejects.toBeInstanceOf(OpenStatesStop);
    expect(k.urls).toHaveLength(1);
    expect(os.stats).toMatchObject({ calls: 1, refused: 1, keyUsed: 251 });
  });

  it("waits out one burst refusal, then carries on", async () => {
    const k = fakeKey([{ status: 429, body: "exceeded limit of 10/minute: 11" }, { status: 200, body: '{"results":[1]}' }]);
    const os = createOpenStatesClient({ apiKey: "k", job: "sponsors", burstWaitMs: 65_000, fetchImpl: k.fetchImpl, sleep: k.sleep, now: k.now, log: quiet });
    const r = await os.get("https://v3.openstates.org/a");
    expect(r).toEqual({ ok: true, status: 200, data: { results: [1] } });
    expect(k.sleeps).toContain(65_000);
    expect(os.stats).toMatchObject({ calls: 2, refused: 1, stop: null });
  });

  it("stops on a second refusal in a row", async () => {
    const k = fakeKey([{ status: 429, body: "slow down" }, { status: 429, body: "slow down" }]);
    const os = createOpenStatesClient({ apiKey: "k", job: "hearings", fetchImpl: k.fetchImpl, sleep: k.sleep, now: k.now, log: quiet });
    await expect(os.get("https://v3.openstates.org/a")).rejects.toThrow(/refused twice/);
    expect(os.stats).toMatchObject({ calls: 2, refused: 2 });
  });

  it("returns other answers to the caller and spaces calls MIN_INTERVAL_MS apart", async () => {
    const k = fakeKey([{ status: 404, body: "not found" }, { status: 200, body: "{}" }]);
    const os = createOpenStatesClient({ apiKey: "k", job: "journey", fetchImpl: k.fetchImpl, sleep: k.sleep, now: k.now, log: quiet });
    expect(await os.get("https://v3.openstates.org/a")).toEqual({ ok: false, status: 404, data: "not found" });
    k.tick(1_000);
    await os.get("https://v3.openstates.org/b");
    expect(k.sleeps).toEqual([MIN_INTERVAL_MS - 1_000]);
  });
});

describe("dueItems", () => {
  const DAY = 86_400_000;
  const now = Date.parse("2026-12-14T10:00:00Z");
  const ago = (d: number) => new Date(now - d * DAY).toISOString();
  type Item = { id: string; moved?: string };
  const opts = { key: (b: Item) => b.id, changedAt: (b: Item) => b.moved ?? null, okDays: 14, missDays: 7, now };

  it("puts never-checked items first, in the order given, then the longest-unchecked", () => {
    const items: Item[] = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }, { id: "e" }];
    const checks = new Map([
      ["a", { checked_at: ago(20), outcome: "ok" }],
      ["c", { checked_at: ago(30), outcome: "ok" }],
      ["e", { checked_at: ago(8), outcome: "none" }],
    ]);
    expect(dueItems(items, checks, opts).map((b) => b.id)).toEqual(["b", "d", "c", "a", "e"]);
  });

  it("skips what was read recently, unless it moved since", () => {
    const items: Item[] = [{ id: "ok-fresh" }, { id: "ok-moved", moved: ago(1) }, { id: "miss-fresh" }, { id: "miss-moved", moved: ago(0.5) }];
    const checks = new Map([
      ["ok-fresh", { checked_at: ago(3), outcome: "ok" }],
      ["ok-moved", { checked_at: ago(3), outcome: "ok" }],
      ["miss-fresh", { checked_at: ago(3), outcome: "not_found" }],
      ["miss-moved", { checked_at: ago(3), outcome: "none" }],
    ]);
    expect(dueItems(items, checks, opts).map((b) => b.id)).toEqual(["ok-moved", "miss-moved"]);
  });

  it("retries a failed read after errorDays, not missDays", () => {
    const checks = new Map([["x", { checked_at: ago(1.5), outcome: "error" }]]);
    const x: Item[] = [{ id: "x" }];
    expect(dueItems(x, checks, opts)).toHaveLength(1);
    expect(dueItems(x, checks, { ...opts, errorDays: 2 })).toHaveLength(0);
  });

  it("rotates states: a capped sweep reaches every state within a few days", () => {
    const states = Array.from({ length: 51 }, (_, i) => `S${i}`);
    const checks = new Map<string, { checked_at: string; outcome: string }>();
    const seen = new Set<string>();
    for (let day = 0; day < 3; day++) {
      const t = now + day * DAY;
      const today = dueItems(states, checks, { key: (s: string) => s, okDays: 20 / 24, missDays: 0, now: t }).slice(0, 20);
      for (const s of today) { seen.add(s); checks.set(s, { checked_at: new Date(t).toISOString(), outcome: "ok" }); }
    }
    expect(seen.size).toBe(51);
  });
});

describe("the bill sweep's query", () => {
  it("is one combined keyword query with repeated includes and updated_since", () => {
    const u = new URL(sweepUrl({ state: "NY", since: "2026-12-12", page: 2 }));
    expect(u.searchParams.get("jurisdiction")).toBe("ny");
    expect(u.searchParams.getAll("q")).toEqual([SWEEP_QUERY]);
    for (const kw of ["kratom", "mitragynine", "7-hydroxymitragynine", "7-OH"]) expect(SWEEP_QUERY).toContain(kw);
    expect(u.searchParams.get("updated_since")).toBe("2026-12-12");
    expect(u.searchParams.getAll("include")).toEqual(["abstracts", "sources"]);
    expect(u.searchParams.get("page")).toBe("2");
  });

  it("reads from two days before the last good visit, or 90 days back the first time", () => {
    const now = Date.parse("2026-12-14T10:00:00Z");
    expect(sweepSince({ checked_at: "2026-12-13T10:20:00Z" }, now)).toBe("2026-12-11");
    expect(sweepSince(undefined, now)).toBe("2026-09-15");
  });
});

describe("isLegislativeIdentifier", () => {
  it("keeps bill numbers and drops ordinances and administrative actions", () => {
    for (const n of ["SB 821", "HF 3453", "S 8925", "A 10482", "HB5214", "LD 123", "HJR 12", "S 8925A", "HR 8000"]) {
      expect(isLegislativeIdentifier(n), n).toBe(true);
    }
    for (const n of ["Lynden-Ord-2026", "As-kratom-proliferates-in-legal-gray-area-Ord-2026", "AR DEA-list 2016 — administrative ban", "", null]) {
      expect(isLegislativeIdentifier(n), String(n)).toBe(false);
    }
  });
});
