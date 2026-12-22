/**
 * Closing a site-wide bar (PJ round 7, owner 2026-12-22). The firm rule:
 * closing hides that one notice, and whatever replaces it always shows.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  addClosedNotices,
  CLOSED_NOTICES_SCRIPT,
  CLOSED_NOTICES_STORAGE,
  closedNoticeCss,
  emergencyNoticeKey,
  isNoticeKey,
  liveNoticeKey,
  MAX_CLOSED_NOTICES,
  parseClosedNotices,
  pickLiveNotice,
  type EmergencyNotice,
} from "../src/lib/closed-notices";

const save = vi.hoisted(() => vi.fn(async () => ({ ok: true as const })));
vi.mock("@/modules/notices/actions", () => ({ saveClosedNotice: save }));

const A: EmergencyNotice = {
  startedAt: "2026-12-14T17:20:25.874+00:00",
  title: "Coming off 7-OH? There is a step-down plan.",
  body: "How people step down to plain kratom leaf.",
  ctaLabel: "Read the guide",
  ctaHref: "/7-oh",
  severity: "info",
};
const B: EmergencyNotice = { ...A, title: "Featured video", body: "Watch it here.", ctaLabel: "Watch the video", ctaHref: "/news/1" };

describe("the emergency banner's key", () => {
  it("is the same every time the same notice is read", () => {
    expect(emergencyNoticeKey({ ...A })).toBe(emergencyNoticeKey(A));
    // Postgres and the cache may write the same moment differently.
    expect(emergencyNoticeKey({ ...A, startedAt: "2026-12-14T17:20:25.874Z" })).toBe(emergencyNoticeKey(A));
    expect(emergencyNoticeKey({ ...A, title: ` ${A.title}\n` })).toBe(emergencyNoticeKey(A));
  });

  it("changes when any part of the message changes", () => {
    const edits: Partial<EmergencyNotice>[] = [
      { title: "Coming off 7-OH? Start here." },
      { body: "The hearing moved to Thursday." },
      { body: null },
      { ctaLabel: "Call now" },
      { ctaHref: "/campaigns" },
      { severity: "critical" },
    ];
    const keys = edits.map((e) => emergencyNoticeKey({ ...A, ...e }));
    expect(new Set([emergencyNoticeKey(A), ...keys]).size).toBe(edits.length + 1);
  });

  it("changes when the same words are posted again later", () => {
    expect(emergencyNoticeKey({ ...A, startedAt: "2027-01-20T12:00:00Z" })).not.toBe(emergencyNoticeKey(A));
  });

  it("does not confuse text that moved between fields", () => {
    expect(emergencyNoticeKey({ ...A, title: "x", body: "y" })).not.toBe(emergencyNoticeKey({ ...A, title: "xy", body: "" }));
  });

  it("fits the database's rule for item_key (0369)", () => {
    const sql = readFileSync("supabase/migrations/0369_hidden_items_and_notice_start.sql", "utf8");
    const rule = new RegExp(sql.match(/item_key ~ '([^']+)'/)![1]);
    for (const k of [emergencyNoticeKey(A), liveNoticeKey(event("a", 0), "upcoming")]) {
      expect(k).toMatch(rule);
      expect(isNoticeKey(k)).toBe(true);
    }
  });
});

const H = 3_600_000;
const NOW = Date.parse("2026-12-15T16:00:00Z");
function event(slug: string, startsInHours: number) {
  return { slug, title: `Hearing ${slug}`, starts_at: new Date(NOW + startsInHours * H).toISOString(), ends_at: null };
}

describe("the live bar", () => {
  it("shows the next notice after one is closed, and only hides that one", () => {
    const [a, b] = [event("a", -1), event("b", 5)];
    expect(pickLiveNotice([a, b], new Set(), NOW)?.event.slug).toBe("a");
    const closed = new Set([liveNoticeKey(a, "live")]);
    expect(pickLiveNotice([a], closed, NOW)).toBeNull();
    expect(pickLiveNotice([a, b], closed, NOW)?.event.slug).toBe("b");
  });

  it("closing 'Coming up' does not hide the hearing once it is live, nor its replay", () => {
    const a = event("a", 5);
    const closed = new Set([pickLiveNotice([a], new Set(), NOW)!.key]);
    expect(pickLiveNotice([a], closed, NOW)).toBeNull();
    const live = pickLiveNotice([a], closed, NOW + 6 * H)!;
    expect(live.status).toBe("live");
    closed.add(live.key);
    expect(pickLiveNotice([a], closed, NOW + 6 * H)).toBeNull();
    expect(pickLiveNotice([a], closed, NOW + 30 * H)?.status).toBe("replay");
  });

  it("shows again when the hearing is renamed or moved", () => {
    const a = event("a", 5);
    const closed = new Set([liveNoticeKey(a, "upcoming")]);
    expect(pickLiveNotice([{ ...a, title: "Hearing a, new room" }], closed, NOW)).not.toBeNull();
    expect(pickLiveNotice([{ ...a, starts_at: event("a", 8).starts_at }], closed, NOW)).not.toBeNull();
    // Learning when it ends is not a new message.
    expect(pickLiveNotice([{ ...a, ends_at: event("a", 7).starts_at }], closed, NOW)).toBeNull();
  });

  it("closing the latest replay does not uncover an older one", () => {
    const [old, latest] = [event("old", -90), event("latest", -40)];
    expect(pickLiveNotice([old, latest], new Set(), NOW)?.event.slug).toBe("latest");
    expect(pickLiveNotice([old, latest], new Set([liveNoticeKey(latest, "replay")]), NOW)).toBeNull();
  });
});

describe("the stored list", () => {
  it("ignores anything that is not a list of notice keys", () => {
    for (const raw of [null, "", "{", "{}", "7", '["x", 4, null, "notice:<b>"]']) expect(parseClosedNotices(raw)).toEqual([]);
  });

  it("keeps the newest closes and never repeats one", () => {
    const many = Array.from({ length: MAX_CLOSED_NOTICES + 5 }, (_, i) => `notice:t:${i}`);
    const list = addClosedNotices([], many);
    expect(list).toHaveLength(MAX_CLOSED_NOTICES);
    expect(list.at(-1)).toBe(many.at(-1));
    expect(addClosedNotices(["notice:t:1", "notice:t:2"], ["notice:t:1"])).toEqual(["notice:t:2", "notice:t:1"]);
  });
});

/** A browser with nothing but storage and a cookie, enough for the store. */
function browser(cookie = "") {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
  });
  vi.stubGlobal("document", { cookie });
  return kept;
}
/** A fresh copy of the module is what a page reload gives the visitor. */
async function reload() {
  vi.resetModules();
  return import("../src/components/notices/closed-store");
}

describe("remembering a close", () => {
  beforeEach(() => save.mockClear());
  afterEach(() => vi.unstubAllGlobals());

  it("survives a reload for a signed-out visitor, and the next notice still shows", async () => {
    browser();
    (await reload()).closeNotice(emergencyNoticeKey(A));
    const closed = (await reload()).closedNoticeKeys();
    expect(closed).toContain(emergencyNoticeKey(A));
    expect(closed).not.toContain(emergencyNoticeKey(B));
    expect(closed).not.toContain(emergencyNoticeKey({ ...A, body: "Edited." }));
    expect(save).not.toHaveBeenCalled();
  });

  it("is also saved to a signed-in member's account", async () => {
    browser("sb-abc-auth-token=base64-x");
    (await reload()).closeNotice(emergencyNoticeKey(A));
    expect(save).toHaveBeenCalledExactlyOnceWith(emergencyNoticeKey(A));
  });

  it("adds closes made on another device without losing this device's", async () => {
    browser();
    const store = await reload();
    store.closeNotice(emergencyNoticeKey(B));
    store.mergeAccountClosedNotices([emergencyNoticeKey(A)]);
    store.mergeAccountClosedNotices(undefined);
    expect((await reload()).closedNoticeKeys().sort()).toEqual([emergencyNoticeKey(A), emergencyNoticeKey(B)].sort());
  });

  it("still closes for this visit when the browser refuses storage", async () => {
    browser();
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } });
    const store = await reload();
    store.closeNotice(emergencyNoticeKey(A));
    expect(store.closedNoticeKeys()).toEqual([emergencyNoticeKey(A)]);
  });
});

describe("before the first paint", () => {
  const run = (stored: string | null) => {
    const set = vi.fn();
    new Function("localStorage", "document", CLOSED_NOTICES_SCRIPT)(
      { getItem: (k: string) => (k === CLOSED_NOTICES_STORAGE ? stored : null) },
      { documentElement: { setAttribute: set } },
    );
    return set.mock.calls;
  };

  it("lists closed keys on <html> where the bar's own rule matches them", () => {
    const key = emergencyNoticeKey(A);
    expect(run(JSON.stringify(["notice:t:1", key]))).toEqual([["data-closed-notices", `notice:t:1 ${key}`]]);
    expect(closedNoticeCss(key)).toBe(`html[data-closed-notices~="${key}"] [data-notice="${key}"]{display:none}`);
  });

  it("does nothing on a first visit or with broken storage", () => {
    for (const raw of [null, "[]", "{", "7"]) expect(run(raw)).toEqual([]);
  });

  it("never writes an unexpected key into the page's styles", () => {
    expect(closedNoticeCss('"]{}</style>')).toBe("");
  });
});

describe("pages stay cached", () => {
  it("nothing the root layout renders for these bars reads a cookie on the server", () => {
    for (const f of ["src/components/EmergencyBanner.tsx", "src/components/LiveNowBar.tsx", "src/lib/emergency-banner.ts", "src/lib/live-events-data.ts"]) {
      expect(readFileSync(f, "utf8")).not.toMatch(/next\/headers|supabase\/server"/);
    }
  });
});
