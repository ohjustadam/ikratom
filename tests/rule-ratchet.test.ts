/**
 * Business rules live in one place each (health check, 2026-12-08).
 *
 * The "voted to restrict kratom" rule had been copied into four files, and the
 * same bug sat in all four (#1252). The LegiScan status-code map had three
 * copies; one was corrected on 2026-07-16 and the other two kept reading a
 * Failed bill as law for five more months. A fix only lands everywhere when
 * there is one copy, so:
 *
 *   1. No new page.tsx queries the database directly. Pages read through
 *      src/lib or src/modules, where a rule can be shared and tested.
 *   2. A rule that has been centralized never grows an inline copy again.
 *      Each entry names the rule's home; use it instead of re-deriving.
 *
 * Where each rule lives and why: docs/DECISIONS.md, "Business rules live in
 * scripts/lib".
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..");
const SKIP = new Set(["node_modules", ".next", ".git", ".archive", ".netlify"]);

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(rel, out);
    else if (/\.(ts|tsx|mjs|js)$/.test(e.name)) out.push(rel);
  }
  return out;
}
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

/**
 * page.tsx files under src/app that call `.from("…")` themselves: 130 on
 * 2026-12-08, 132 by 2026-12-12 (the last one added was /7-oh, #1266). Lower
 * it when a page moves its reads into a module; never raise it.
 */
const PAGE_DB_BASELINE = 132;
const DIRECT_READ = /\.from\(\s*["'`]/;

describe("pages read through modules", () => {
  it("no new page.tsx queries the database directly", () => {
    const pages = walk("src/app").filter((f) => f.endsWith("/page.tsx"));
    expect(pages.length).toBeGreaterThan(200); // the scan really ran
    const direct = pages.filter((f) => DIRECT_READ.test(read(f)));
    if (direct.length < PAGE_DB_BASELINE) {
      console.info(`rule-ratchet: ${direct.length} pages query directly; lower PAGE_DB_BASELINE to ${direct.length}.`);
    }
    expect(
      direct.length,
      `A page now calls .from() itself (${direct.length} > ${PAGE_DB_BASELINE}). Put the read in src/lib or src/modules and call that.`,
    ).toBeLessThanOrEqual(PAGE_DB_BASELINE);
  });
});

type Retired = { rule: string; home: string; re: RegExp; sample: string };

const TERMINAL = "(?:enacted|vetoed|dead|failed|withdrawn)";
const RETIRED: Retired[] = [
  {
    rule: "which bill statuses mean a bill is over",
    home: "scripts/lib/bill-status.mjs",
    re: new RegExp(`(?:new Set\\(|\\[)\\s*"${TERMINAL}"(?:\\s*,\\s*"${TERMINAL}"){2,}`),
    sample: 'const TERMINAL = new Set(["dead", "enacted", "vetoed", "failed", "withdrawn"]);',
  },
  {
    rule: "LegiScan bill.status code to our status",
    home: "scripts/lib/bill-status.mjs",
    re: /\b[1-9]\s*:\s*"(?:introduced|in_committee|passed_chamber|enacted|vetoed|dead|failed)"/,
    sample: '  6: "enacted",',
  },
  {
    rule: "whether a vote restricted kratom",
    home: "src/lib/vote-tally.ts",
    re: /vote_value\s*===?\s*[12]\s*&&.*kratom_relevance|kratom_relevance\s*===?\s*"(?:anti|pro)"\s*&&.*vote_value/,
    sample: '(r.vote_value === 1 && b.kratom_relevance === "anti")',
  },
  {
    rule: "the US state name table",
    home: "scripts/lib/us-states.mjs",
    re: /\bAL\s*:\s*"Alabama"|"?Alabama"?\s*:\s*"AL"/,
    sample: '  AL: "Alabama", AK: "Alaska", AZ: "Arizona",',
  },
  {
    rule: "the list of US state codes",
    home: "scripts/lib/us-states.mjs",
    re: /"AL",\s*"AK",\s*"AZ"/,
    sample: 'const STATES = ["AL","AK","AZ","AR","CA"];',
  },
  {
    rule: "which state names a text spells out",
    home: "scripts/lib/us-states.mjs",
    re: /\(\?!\\\\s\+city\\\\b\)/,
    sample: "const re = new RegExp(`(^|[^a-z])${esc}(?!\\\\s+city\\\\b)(?=[^a-z]|$)`);",
  },
  {
    rule: "which stances a bill can hold, and which ones count",
    home: "scripts/lib/kratom-stance.mjs",
    re: /\[\s*"(?:anti|pro|neutral)",\s*"(?:anti|pro|neutral)"(?:,\s*"(?:anti|pro|neutral)")?\s*\]/,
    sample: '.eq("active", true).in("kratom_relevance", ["anti", "pro"])',
  },
  {
    rule: "the mark on a bill a news story created",
    home: "scripts/lib/dated-expiry.mjs",
    re: /auto-extracted from kratom-related coverage/,
    sample: 'export const STUB_MARK = "auto-extracted from kratom-related coverage";',
  },
  {
    rule: "the wrong-state gate",
    home: "scripts/lib/geo-resolver.mjs",
    re: /function\s+reconcileLocality\b/,
    sample: "export function reconcileLocality({ aiLocality, text }) {",
  },
  {
    rule: "which committee a bill action names",
    home: "scripts/lib/bill-committee.mjs",
    re: /\(\?!Senate\|House\|Assembly\|Joint\)/,
    sample: "  const COMMITTEE_RE_A = /((?:Senate|House|Assembly|Joint)(?:(?!Senate|House|Assembly|Joint)[^.;]){2,80}?Committee)/i;",
  },
];

describe("centralized rules stay centralized", () => {
  const files = [...walk("src"), ...walk("scripts")];

  it("scans the whole codebase", () => {
    expect(files.length).toBeGreaterThan(500);
    for (const r of RETIRED) expect(files, `${r.home} is missing`).toContain(r.home);
  });

  for (const r of RETIRED) {
    it(`${r.rule}: only ${r.home} decides it`, () => {
      expect(r.re.test(r.sample), "the pattern must catch the copy it retired").toBe(true);
      const copies: string[] = [];
      for (const f of files) {
        if (f === r.home) continue;
        read(f).split("\n").forEach((line, i) => {
          if (r.re.test(line)) copies.push(`${f}:${i + 1}`);
        });
      }
      expect(copies, `Inline copy of "${r.rule}". Import it from ${r.home}.`).toEqual([]);
    });
  }
});
