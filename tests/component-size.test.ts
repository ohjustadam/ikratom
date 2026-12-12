import { describe, it, expect } from "vitest";
import baseline from "./component-size-baseline.json";
import {
  countLines,
  judgeSizes,
  measureTsx,
  nextBaseline,
  NEW_FILE_MAX,
  SLACK,
} from "../scripts/lib/component-size.mjs";

/**
 * The size rule, enforced. See scripts/lib/component-size.mjs for the why.
 * Fixing a failure here: split the file into section components (new files must
 * be ≤ 300 lines; aim for ~150). A file that was already big may grow up to
 * 20 lines past its recorded size, no more. After splitting or shrinking a
 * big file, run `npm run size:baseline` so its entry goes down for good.
 */

describe("countLines", () => {
  it("counts like wc -l, plus an unterminated last line", () => {
    expect(countLines("")).toBe(0);
    expect(countLines("a")).toBe(1);
    expect(countLines("a\n")).toBe(1);
    expect(countLines("a\nb")).toBe(2);
    expect(countLines("a\r\nb\r\n")).toBe(2);
    expect(countLines("a\n\n")).toBe(2);
  });
});

describe("judgeSizes", () => {
  const files = { "src/big.tsx": 1000 };
  it("passes a listed file inside its slack and any unlisted file at the cap", () => {
    const r = judgeSizes({ "src/big.tsx": 1000 + SLACK, "src/new.tsx": NEW_FILE_MAX }, files);
    expect(r.ok).toBe(true);
  });
  it("fails a listed file that grew more than the slack", () => {
    const r = judgeSizes({ "src/big.tsx": 1000 + SLACK + 1 }, files);
    expect(r.ok).toBe(false);
    expect(r.grew).toEqual([{ path: "src/big.tsx", lines: 1021, recorded: 1000, max: 1020 }]);
  });
  it("fails an unlisted file over the cap (new, or an old one that crossed it)", () => {
    const r = judgeSizes({ "src/new.tsx": NEW_FILE_MAX + 1 }, files);
    expect(r.ok).toBe(false);
    expect(r.tooBig[0].path).toBe("src/new.tsx");
  });
  it("reports stale entries and shrunk files without failing", () => {
    const r = judgeSizes({ "src/big.tsx": 900 }, { ...files, "src/gone.tsx": 500 });
    expect(r.ok).toBe(true);
    expect(r.stale).toEqual(["src/gone.tsx"]);
    expect(r.shrank).toEqual(["src/big.tsx"]);
  });
});

describe("nextBaseline", () => {
  const prev = { "src/a.tsx": 800, "src/b.tsx": 700, "src/c.tsx": 500, "src/gone.tsx": 400 };
  const cur = { "src/a.tsx": 600, "src/b.tsx": 710, "src/c.tsx": 250, "src/n.tsx": 450, "src/s.tsx": 40 };
  it("first record lists every file over the cap, sorted", () => {
    expect(nextBaseline(cur, null)).toEqual({ "src/a.tsx": 600, "src/b.tsx": 710, "src/n.tsx": 450 });
  });
  it("re-record lowers, never raises, drops fixed and deleted, adds nothing", () => {
    expect(nextBaseline(cur, prev)).toEqual({ "src/a.tsx": 600, "src/b.tsx": 700 });
  });
  it("--accept takes growth and newly large files", () => {
    expect(nextBaseline(cur, prev, { accept: true })).toEqual({
      "src/a.tsx": 600,
      "src/b.tsx": 710,
      "src/n.tsx": 450,
    });
  });
});

describe("the real tree", () => {
  const current = measureTsx();
  const files = baseline.files as Record<string, number>;
  const verdict = judgeSizes(current, files);

  it("measures a real pile of files (the scan is not vacuous)", () => {
    expect(Object.keys(current).length).toBeGreaterThan(400);
    expect(Object.keys(files).length).toBeGreaterThan(0);
    // The biggest known file is on the list, so a broken walker that finds
    // nothing under src/app can't pass by finding nothing to complain about.
    expect(current["src/app/states/[code]/page.tsx"]).toBeGreaterThan(0);
  });

  it("no listed file has grown more than the slack past its entry", () => {
    expect(verdict.grew, tellGrew(verdict.grew)).toEqual([]);
  });

  it(`no file outside the baseline is over ${NEW_FILE_MAX} lines`, () => {
    expect(verdict.tooBig, tellTooBig(verdict.tooBig)).toEqual([]);
  });

  it("every entry is over the cap (an entry for a small file is cruft)", () => {
    const small = Object.entries(files).filter(([, n]) => n <= NEW_FILE_MAX);
    expect(small).toEqual([]);
  });
});

function tellGrew(grew: { path: string; lines: number; recorded: number; max: number }[]) {
  return grew
    .map((g) => `${g.path} is ${g.lines} lines; it was ${g.recorded} and may reach ${g.max}. Move the new code into a section component instead.`)
    .join("\n");
}

function tellTooBig(big: { path: string; lines: number; max: number }[]) {
  return big
    .map((b) => `${b.path} is ${b.lines} lines; components must stay at ${b.max} or fewer. Split it into sections (aim for ~150).`)
    .join("\n");
}
