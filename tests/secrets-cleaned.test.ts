/**
 * Every script a workflow runs reads the Supabase Management API secrets
 * through a cleaner. Two that didn't (check-security-advisors.mjs and
 * db-reindex.mjs) failed on every scheduled run for four weeks: the GitHub
 * secret starts with a byte-order mark. The scan reads the workflows, so a
 * new script is covered the day a workflow starts running it.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { cleanSecret } from "../scripts/lib/clean-secret.mjs";

const ROOT = join(__dirname, "..");
const NAMES = "(?:SUPABASE_ACCESS_TOKEN|SUPABASE_PROJECT_REF)";
const SECRET = new RegExp(`process\\.env\\.${NAMES}\\b`, "g");
// Cleaned means: handed to cleanSecret(), or stripped of the mark right where it is read.
const CLEANED = new RegExp(
  `cleanSecret\\(\\s*process\\.env\\.${NAMES}\\b`
  + `|\\(\\s*process\\.env\\.${NAMES}\\s*(?:\\?\\?|\\|\\|)\\s*""\\s*\\)\\s*\\.replace\\(\\/\\^(?:\\\\uFEFF|\\uFEFF)\\/`,
  "g",
);
const count = (text: string) => [text.match(SECRET)?.length ?? 0, text.match(CLEANED)?.length ?? 0];

function workflowScripts(): string[] {
  const dir = join(ROOT, ".github", "workflows");
  const found = new Set<string>();
  for (const f of readdirSync(dir).filter((n) => /\.ya?ml$/.test(n))) {
    for (const m of readFileSync(join(dir, f), "utf8").matchAll(/scripts\/([\w./-]+\.mjs)/g)) found.add(m[1]);
  }
  return [...found].filter((s) => existsSync(join(ROOT, "scripts", s)));
}

describe("Management API secrets are cleaned before use", () => {
  it("strips a leading byte-order mark and surrounding whitespace", () => {
    expect(cleanSecret("﻿sbp_abc\r\n")).toBe("sbp_abc");
    expect(cleanSecret(undefined)).toBe("");
  });

  it("counts a raw read as raw, even when passed to some other function", () => {
    expect(count("const REF = process.env.SUPABASE_PROJECT_REF;")).toEqual([1, 0]);
    expect(count("const REF = String(process.env.SUPABASE_PROJECT_REF);")).toEqual([1, 0]);
    expect(count("const REF = cleanSecret(process.env.SUPABASE_PROJECT_REF);")).toEqual([1, 1]);
    expect(count('const T = (process.env.SUPABASE_ACCESS_TOKEN || "").replace(/^\\uFEFF/, "");')).toEqual([1, 1]);
  });

  it("every workflow-run script that reads them cleans them", () => {
    const readers = workflowScripts().filter((s) => count(readFileSync(join(ROOT, "scripts", s), "utf8"))[0] > 0);
    // The scan must find the scripts it guards, or it guards nothing.
    expect(readers.length).toBeGreaterThanOrEqual(5);
    const raw = readers.filter((s) => {
      const [all, cleaned] = count(readFileSync(join(ROOT, "scripts", s), "utf8"));
      return cleaned < all;
    });
    expect(raw).toEqual([]);
  });
});
