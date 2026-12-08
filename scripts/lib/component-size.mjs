/**
 * component-size.mjs — the size rule for `.tsx` files, as logic a test can run.
 *
 * WHY. The documented rule was "components ≤ ~100 lines". On 2026-12-08, 324
 * of 676 `.tsx` files broke it and 13 were over 600 lines (bills/[id]/page.tsx
 * alone: 1,973). A rule that half the repo breaks is not a rule, it is wallpaper,
 * and nothing stopped the biggest files from getting bigger every week.
 *
 * WHAT IS ENFORCED NOW (honest, and a ratchet):
 *   - A `.tsx` file under src/ may be at most NEW_FILE_MAX (300) lines.
 *   - The files already over that are listed in tests/component-size-baseline.json
 *     (path → lines at last record). Those are the debt. An entry may grow by
 *     at most SLACK (20) lines past its recorded size, so a one-line fix is
 *     fine and a 200-line feature bolted on is not.
 *   - `npm run size:baseline` only ever LOWERS entries (a file that shrank) and
 *     drops entries that no longer need to exist (deleted, or now ≤ 300). It
 *     never raises one. Splitting a big file into sections therefore pays the
 *     debt down for good, and the entry can't creep back up.
 *   - Taking on more debt on purpose is `--accept`: it records today's sizes,
 *     growth included, as a visible line in the diff — the same trick as the
 *     coverage baseline.
 *
 * WHY THE BASELINE LISTS ONLY THE DEBT (files over 300), not all 684 files:
 * a 120-line file that grows to 250 is within the rule and should not trip
 * a gate. A gate that goes red for ordinary work gets deleted.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** A file not on the baseline may be at most this long. */
export const NEW_FILE_MAX = 300;
/** A file on the baseline may grow at most this far past its recorded size. */
export const SLACK = 20;
/** The directory the rule covers. */
export const SIZE_ROOT = "src";

/** Line count the way `wc -l` + a final unterminated line would give it. */
export function countLines(text) {
  if (text.length === 0) return 0;
  let n = 1;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  // A trailing newline ends the last line; it does not start another.
  return text.charCodeAt(text.length - 1) === 10 ? n - 1 : n;
}

/**
 * Every `.tsx` file under `root`, as { "src/app/x/page.tsx": lines }.
 * Paths use forward slashes on every OS so the baseline is portable.
 */
/** @returns {Record<string, number>} */
export function measureTsx(root = SIZE_ROOT, cwd = ".") {
  /** @type {Record<string, number>} */
  const out = {};
  const walk = (dir) => {
    for (const name of readdirSync(join(cwd, dir))) {
      const rel = `${dir}/${name}`;
      const full = join(cwd, rel);
      if (statSync(full).isDirectory()) {
        if (name !== "node_modules" && name !== ".next") walk(rel);
      } else if (name.endsWith(".tsx")) {
        out[rel] = countLines(readFileSync(full, "utf8"));
      }
    }
  };
  walk(root);
  return out;
}

/**
 * Judge the current sizes against the recorded debt.
 * @param {Record<string, number>} current  measureTsx() output
 * @param {Record<string, number>} files    baseline `files` (path → lines)
 * @returns {{ok: boolean, grew: {path: string, lines: number, recorded: number, max: number}[], tooBig: {path: string, lines: number, max: number}[], stale: string[], shrank: string[]}}
 *   grew   — on the baseline and more than SLACK past the entry
 *   tooBig — NOT on the baseline and over NEW_FILE_MAX (a new file, or an old
 *            one that has just crossed the line)
 *   stale  — baseline paths with no file any more (informational, not a failure)
 *   shrank — baseline paths now smaller than their entry (a re-record would lower them)
 */
export function judgeSizes(current, files, { slack = SLACK, newMax = NEW_FILE_MAX } = {}) {
  /** @type {{path: string, lines: number, recorded: number, max: number}[]} */
  const grew = [];
  /** @type {{path: string, lines: number, max: number}[]} */
  const tooBig = [];
  /** @type {string[]} */
  const stale = [];
  /** @type {string[]} */
  const shrank = [];
  for (const [path, lines] of Object.entries(current)) {
    const recorded = files[path];
    if (recorded === undefined) {
      if (lines > newMax) tooBig.push({ path, lines, max: newMax });
    } else {
      if (lines > recorded + slack) grew.push({ path, lines, recorded, max: recorded + slack });
      else if (lines < recorded) shrank.push(path);
    }
  }
  for (const path of Object.keys(files)) if (!(path in current)) stale.push(path);
  return { ok: grew.length === 0 && tooBig.length === 0, grew, tooBig, stale, shrank };
}

/**
 * The next baseline. Never raises an entry unless `accept` is set.
 *  - first record (no previous files): every file over `newMax`
 *  - otherwise: keep each entry that is still over `newMax` at min(old, now);
 *    drop deleted files and files now ≤ `newMax`
 *  - accept: also take today's size for entries that grew, and add files
 *    that are over `newMax` and not yet listed
 * Keys come back sorted so diffs stay one line per change.
 */
/**
 * @param {Record<string, number>} current
 * @param {Record<string, number> | null | undefined} previous
 * @returns {Record<string, number>}
 */
export function nextBaseline(current, previous, { accept = false, newMax = NEW_FILE_MAX } = {}) {
  /** @type {Record<string, number>} */
  const out = {};
  const first = previous === null || previous === undefined;
  for (const [path, lines] of Object.entries(current)) {
    if (lines <= newMax) continue;
    const old = first ? undefined : previous[path];
    if (first) out[path] = lines;
    else if (old !== undefined) out[path] = accept ? lines : Math.min(old, lines);
    else if (accept) out[path] = lines;
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
