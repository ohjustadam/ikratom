import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readSqlFile, toLf } from "../scripts/lib/read-sql.mjs";

describe("readSqlFile", () => {
  it("gives a Windows checkout and a Linux checkout the same SQL", () => {
    const dir = mkdtempSync(join(tmpdir(), "read-sql-"));
    try {
      const sql = "update t set body = replace(body, 'one\n\ntwo', 'three');\n";
      writeFileSync(join(dir, "linux.sql"), sql);
      writeFileSync(join(dir, "windows.sql"), sql.replace(/\n/g, "\r\n"));
      expect(readFileSync(join(dir, "windows.sql"), "utf8")).toContain("\r\n");
      expect(readSqlFile(join(dir, "windows.sql"))).toBe(sql);
      expect(readSqlFile(join(dir, "linux.sql"))).toBe(sql);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("leaves everything but line endings alone", () => {
    expect(toLf("a\tb  \n E'x\\r\\n' é\r\n")).toBe("a\tb  \n E'x\\r\\n' é\n");
  });

  it("is how every script that runs migrations reads them", () => {
    // A script that records names in _ikratom_migrations is one that runs them.
    const runners = readdirSync("scripts")
      .filter((f) => f.endsWith(".mjs"))
      .map((f) => ({ f, src: readFileSync(join("scripts", f), "utf8") }))
      .filter(({ src }) => /insert into public\._ikratom_migrations/.test(src));
    expect(runners.map((r) => r.f)).toEqual(expect.arrayContaining(["db-push.mjs", "migrate-supabase-project.mjs"]));
    for (const { f, src } of runners) {
      expect(src, f).toMatch(/const sql = readSqlFile\(/);
      expect(src, f).not.toMatch(/const sql = readFileSync\(/);
    }
  });
});
