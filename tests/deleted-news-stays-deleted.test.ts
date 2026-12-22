/**
 * A deleted news row must stay deleted.
 *
 * The feeds list old Google News links for months, and the row itself was the
 * only record that we had one. 135 of the copies deleted on 2026-12-22 were
 * back within five minutes. Migration 0370 remembers the address of every
 * deleted row and skips it on insert. Two things can quietly undo that: a
 * writer that treats a skipped row as a failure, and a restore that forgets to
 * let its own rows back in.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(ROOT, dir))) {
    if (name === ".archive" || name === "node_modules") continue;
    const rel = join(dir, name);
    if (statSync(join(ROOT, rel)).isDirectory()) files(rel, out);
    else if (/\.(mjs|ts|tsx)$/.test(name)) out.push(rel);
  }
  return out;
}

/** Every statement that adds rows to news_items, up to its semicolon. */
export function newsInserts(source: string): string[] {
  return [...source.matchAll(/from\(["']news_items["']\)\s*\.(?:insert|upsert)\([^;]*/g)].map((m) => m[0]);
}

const writers = [...files("scripts"), ...files("src")]
  .map((f) => ({ f, inserts: newsInserts(readFileSync(join(ROOT, f), "utf8")) }))
  .filter((w) => w.inserts.length);

describe("deleted news stays deleted", () => {
  it("finds the writers it is meant to check", () => {
    expect(writers.map((w) => w.f.replaceAll("\\", "/"))).toEqual(
      expect.arrayContaining(["scripts/sync-news-rss.mjs", "scripts/sync-news.mjs"]),
    );
  });

  it.each(writers)("$f copes with a skipped row", ({ inserts }) => {
    // .single() throws when the insert returns no row, which is what a skip looks like.
    for (const s of inserts) expect(s).not.toMatch(/\.single\(\)/);
  });

  it("flags a writer that would throw on a skipped row", () => {
    expect(newsInserts(`await sb.from("news_items").insert(row).select("id").single();`)[0]).toMatch(/\.single\(\)/);
  });

  it("lets the undo put its own rows back", () => {
    const s = readFileSync(join(ROOT, "scripts/dedupe-news-resolved.mjs"), "utf8");
    const allow = s.indexOf(`from("news_deleted_urls").delete()`);
    const insert = s.indexOf(`from("news_items").upsert(rows`);
    expect(allow).toBeGreaterThan(-1);
    expect(allow).toBeLessThan(insert);
  });
});
