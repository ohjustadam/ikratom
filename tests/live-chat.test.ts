import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { chatOffset, chatWindow } from "@/lib/live-events";
import { REPORT_TARGETS, targetHref } from "@/modules/reports/types";

/**
 * Hearing watch-party chat (migration 0357). The realtime + RLS pitfalls that
 * bit the Lounge (AGENTS.md 1 and 2), @handle only, the ONE report system, a
 * throttle on every write, and realtime for members only. The live RLS proof
 * is tests/sql/live-chat.sql (`npm run test:db`).
 */
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const client = read("src/app/live/[slug]/LiveChat.tsx");
const line = read("src/app/live/[slug]/LiveChatLine.tsx");
const page = read("src/app/live/[slug]/page.tsx");
const actions = read("src/modules/live/chat-actions.ts");
const sql = read("supabase/migrations/0357_live_event_chat.sql");

describe("chat stamps", () => {
  const start = "2026-12-15T15:30:00.000Z";
  it("shows how far into the hearing a line came", () => {
    expect(chatOffset("2026-12-15T15:30:07.000Z", start)).toBe("0:07");
    expect(chatOffset("2026-12-15T15:42:05.000Z", start)).toBe("12:05");
    expect(chatOffset("2026-12-15T16:32:33.000Z", start)).toBe("1:02:33");
  });
  it("falls back to the clock before the start and long after", () => {
    expect(chatOffset("2026-12-15T15:00:00.000Z", start)).toBeNull();
    expect(chatOffset("2026-12-16T15:30:00.000Z", start)).toBeNull();
    expect(chatOffset("not a date", start)).toBeNull();
  });
});

describe("when members may post", () => {
  const start = "2026-12-15T15:30:00.000Z";
  const t = (iso: string) => Date.parse(iso);
  it("opens a day ahead and closes when the page leaves the home page", () => {
    expect(chatWindow(start, "2026-12-22T05:00:00.000Z", t("2026-12-14T15:00:00Z"))).toBe("before");
    expect(chatWindow(start, "2026-12-22T05:00:00.000Z", t("2026-12-14T16:00:00Z"))).toBe("open");
    expect(chatWindow(start, "2026-12-22T05:00:00.000Z", t("2026-12-21T12:00:00Z"))).toBe("open");
    expect(chatWindow(start, "2026-12-22T05:00:00.000Z", t("2026-12-22T06:00:00Z"))).toBe("closed");
  });
  it("closes a week after the start when no end of feature is set", () => {
    expect(chatWindow(start, null, t("2026-12-22T15:00:00Z"))).toBe("open");
    expect(chatWindow(start, null, t("2026-12-22T16:00:00Z"))).toBe("closed");
  });
  it("matches the database's rule", () => {
    expect(sql).toMatch(/now\(\) >= e\.starts_at - interval '1 day'/);
    expect(sql).toMatch(/now\(\) <= coalesce\(e\.feature_until, e\.starts_at \+ interval '7 days'\)/);
  });
});

describe("hearing chat realtime", () => {
  it("is for members only, with the JWT attached before subscribing (pitfall 1)", () => {
    const signedOut = client.indexOf("if (!session || !uid)");
    const auth = client.indexOf("supabase.realtime.setAuth(session.access_token)");
    expect(signedOut).toBeGreaterThan(-1);
    expect(auth).toBeGreaterThan(signedOut);
    expect(auth).toBeLessThan(client.indexOf("supabase.channel("));
    expect(auth).toBeLessThan(client.indexOf("channel.subscribe("));
  });
  it("filters on the event and has REPLICA IDENTITY FULL for deletes (pitfall 2)", () => {
    expect(client).toMatch(/filter = `event_id=eq\.\$\{eventId\}`/);
    expect(client).toMatch(/event: "DELETE", schema: "public", table: "live_event_messages", filter/);
    expect(sql).toMatch(/alter table public\.live_event_messages replica identity full/);
    expect(sql).toMatch(/alter publication supabase_realtime add table public\.live_event_messages/);
  });
});

describe("hearing chat privacy and safety", () => {
  it("lets anyone read, members post, and nobody edit", () => {
    expect(sql).toMatch(/for select to anon, authenticated/);
    expect(sql).toMatch(/with check \(user_id = auth\.uid\(\) and public\.live_chat_open\(event_id\)\)/);
    expect(sql).toMatch(/grant select on public\.live_event_messages to anon;/);
    expect(sql).toMatch(/grant select, insert, delete on public\.live_event_messages to authenticated/);
    expect(sql).not.toMatch(/grant[^;]*update[^;]*live_event_messages to/i);
  });
  it("indexes the member column, so deleting an account stays fast", () => {
    expect(sql).toMatch(/on public\.live_event_messages \(user_id/);
  });
  it("names people by @handle only", () => {
    expect(client).toMatch(/publicHandle\(/);
    expect(client + line + actions).not.toMatch(/full_name|email/);
  });
  it("throttles and screens every line", () => {
    expect(actions).toMatch(/checkRateLimit\(`live:chat:\$\{user\.id\}`, 10, 60\)/);
    expect(actions).toMatch(/checkRateLimit\(`live:chat:day:\$\{user\.id\}`, 300, 86_400\)/);
    expect(actions).toMatch(/sellingIssue\(body\)/);
    expect(actions).toMatch(/assertNotReadOnly\(\)/);
  });
  it("makes every line but your own reportable, and moderators can open it", () => {
    expect(line).toMatch(/<ReportButton targetType="live_chat_message" targetId=\{m\.id\}/);
    expect(client).toMatch(/canReport=\{Boolean\(me && m\.user_id !== me\.id\)\}/);
    expect(REPORT_TARGETS).toContain("live_chat_message");
    expect(targetHref("live_chat_message", "abc")).toBe("/live/go/abc");
    expect(sql).toMatch(/elsif p_type = 'live_chat_message' then/);
  });
});

describe("the hearing page", () => {
  it("puts the chat beside the video", () => {
    expect(page).toMatch(/<LiveChat eventId=\{ev\.id\} slug=\{ev\.slug\} startsAt=\{ev\.starts_at\} featureUntil=\{ev\.feature_until\} \/>/);
    expect(page.indexOf('aria-label="Video"')).toBeLessThan(page.indexOf("<LiveChat"));
  });
});
