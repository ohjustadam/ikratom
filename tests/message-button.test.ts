/**
 * The Message button beside names, the reserved tag words, and the Lounge title
 * bar. Who may be messaged is the database's answer
 * (message_targets, 0372), proven live in tests/sql/talk-to-each-other.sql;
 * here: every page asks it, once, and shows no button it didn't allow.
 */
import { describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { messageTargetIds, messageTargets } from "@/modules/dm/message-targets";
import { DIGEST_KINDS, GROUP_SECTION, SECTIONS } from "../scripts/lib/digest-sections.mjs";
import { TAG_RESERVED_USERNAMES } from "@/lib/mentions";

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const sql = read("supabase/migrations/0372_talk_to_each_other.sql");

describe("messageTargets", () => {
  it("asks once for the whole page, each person once, and never sends junk", async () => {
    const rpc = vi.fn(async () => ({ data: [{ id: uid(2), username: "bob", public_key: null }], error: null }));
    expect(await messageTargetIds({ rpc } as never, [uid(1), uid(2), uid(2), null, undefined, "x"])).toEqual([uid(2)]);
    expect(rpc.mock.calls).toEqual([["message_targets", { p_ids: [uid(1), uid(2)] }]]);
  });

  it("an error means no buttons, and nobody on the page means no question", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { message: "down" } }));
    expect(await messageTargets({ rpc } as never, [uid(1)])).toEqual([]);
    rpc.mockClear();
    expect(await messageTargets({ rpc } as never, [])).toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("the rule in the database", () => {
  const fn = sql.slice(sql.indexOf("function public.message_targets"), sql.indexOf("-- ── 6."));
  it("leaves out yourself, blocks and closed profiles, and visitors can't ask", () => {
    expect(fn).toMatch(/p\.id <> auth\.uid\(\)/);
    expect(fn).toMatch(/can_view_audience\(/); // blocks in both directions, and the profile's own setting
    expect(fn).toMatch(/revoke all on function public\.message_targets\(uuid\[\]\) from public, anon/);
  });
  it("only answers about people the page already shows: no search, no list", () => {
    expect(fn).toMatch(/p\.id = any \(p_ids\)/);
    expect(fn).toMatch(/cardinality\(p_ids\) <= 300/);
    expect(fn).not.toMatch(/like|similar/i);
  });
  it("the closest-name lookup is for the server only", () => {
    expect(sql).toMatch(/revoke all on function public\.closest_member_handle\(uuid, text\) from public, anon, authenticated/);
    expect(sql).toMatch(/grant execute on function public\.closest_member_handle\(uuid, text\) to service_role/);
  });
});

describe("every Message button is behind that answer", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith(".tsx") && /<MessageLink\b/.test(readFileSync(p, "utf8"))) files.push(p);
    }
  };
  walk(join(process.cwd(), "src"));

  it("in the Lounge, the forum and group posts", () => {
    const names = files.map((f) => f.replace(/\\/g, "/"));
    for (const part of ["modules/chat/", "app/forum/", "app/coalitions/"]) expect(names.some((n) => n.includes(part)), part).toBe(true);
  });

  it("is only ever drawn after a canMessage check", () => {
    for (const f of files) {
      const lines = readFileSync(f, "utf8").split("\n");
      lines.forEach((l, i) => {
        // The check sits on the same line or the one before it.
        if (/<MessageLink\b/.test(l)) expect(lines.slice(i - 1, i + 1).join("\n"), f).toMatch(/(canMessage|messageable\.includes\()[^&]*&&/);
      });
    }
  });
});

describe("words nobody can take as a username", () => {
  it("the site and the database hold the same four", () => {
    const list = /profiles_username_not_tag_word\s+check \([^[]*\[([^\]]+)\]/.exec(sql)![1];
    const inDb = [...list.matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
    expect(inDb.sort()).toEqual([...TAG_RESERVED_USERNAMES].sort());
  });
  it("every place that sets a username refuses them", () => {
    expect(read("src/modules/auth/actions.ts").match(/TAG_RESERVED_USERNAMES\.has\(/g)).toHaveLength(2);
    expect(read("src/modules/profile/handle-actions.ts")).toMatch(/TAG_RESERVED_USERNAMES\.has\(handle\)/);
  });
});

describe("tag alerts and members' settings", () => {
  it("a group tag follows Your groups, the owner's tags follow Announcements", () => {
    expect(sql).toMatch(/'coalition_action','coalition_tag'\) then 'groups'/);
    expect(sql).toMatch(/'state_briefing_welcome','site_tag'\) then 'announcements'/);
  });
  it("both reach the email digest", () => {
    expect(GROUP_SECTION.kinds).toContain("coalition_tag");
    expect(SECTIONS.some((s: { kinds: string[] }) => s.kinds.includes("site_tag"))).toBe(true);
    expect(DIGEST_KINDS).toEqual(expect.arrayContaining(["coalition_tag", "site_tag"]));
  });
});

describe("the Lounge title bar", () => {
  const bar = read("src/modules/chat/ChatHeader.tsx");
  it("has Groups and Forum between the title and Keep open", () => {
    const at = ["<span>Lounge</span>", 'href="/coalitions"', 'href="/forum"', "Keep open</span>", "✕"].map((s) => bar.indexOf(s));
    expect(at.every((n) => n > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
});
