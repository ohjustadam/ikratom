#!/usr/bin/env node
/**
 * record-size-baseline.mjs — `npm run size:baseline`.
 *
 * Re-records tests/component-size-baseline.json, the list of `.tsx` files that
 * are over the size limit and how big each was. Rules are in
 * scripts/lib/component-size.mjs; the short version:
 *
 *   npm run size:baseline            lowers entries for files that shrank, drops
 *                                    deleted / now-small files. Never raises one.
 *   npm run size:baseline -- --accept   also records growth and newly-large files.
 *                                    Use only on purpose; the diff shows it.
 *   npm run size:baseline -- --check    prints what a record would change; writes nothing.
 *
 * Run it in every PR that splits or shrinks a big component, so the entry
 * goes down and can't creep back up.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { measureTsx, nextBaseline, NEW_FILE_MAX, SLACK } from "./lib/component-size.mjs";

const FILE = "tests/component-size-baseline.json";
const args = process.argv.slice(2);
const accept = args.includes("--accept");
const checkOnly = args.includes("--check");

const COMMENT =
  `Files under src/ that are over ${NEW_FILE_MAX} lines, with their size when last recorded. ` +
  `tests/component-size.test.ts fails when one of these grows more than ${SLACK} lines past its entry, ` +
  `or when any file NOT listed here is over ${NEW_FILE_MAX} lines. ` +
  "Regenerate with `npm run size:baseline`, which only ever lowers entries (split a file, then re-record). " +
  "`npm run size:baseline -- --accept` takes on more debt on purpose.";

const previous = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")).files : null;
if (existsSync(FILE) && (typeof previous !== "object" || previous === null)) {
  console.error(`${FILE} has no "files" object; fix it (or delete it to start over) before re-recording.`);
  process.exit(1);
}
const current = measureTsx();
const files = nextBaseline(current, previous, { accept });

const before = previous ? Object.keys(previous).length : 0;
const lowered = previous ? Object.keys(files).filter((p) => previous[p] !== undefined && files[p] < previous[p]) : [];
const dropped = previous ? Object.keys(previous).filter((p) => !(p in files)) : [];
const added = previous ? Object.keys(files).filter((p) => previous[p] === undefined) : Object.keys(files);
const raised = previous ? Object.keys(files).filter((p) => previous[p] !== undefined && files[p] > previous[p]) : [];

console.log(
  `size baseline: ${Object.keys(files).length} files over ${NEW_FILE_MAX} lines ` +
    `(was ${before}); lowered ${lowered.length}, dropped ${dropped.length}, added ${added.length}, raised ${raised.length}`,
);
for (const p of lowered) console.log(`  lowered ${p}: ${previous[p]} -> ${files[p]}`);
for (const p of dropped) console.log(`  dropped ${p} (${previous[p]})`);

if (checkOnly) process.exit(0);
const doc = { _comment: COMMENT, files };
writeFileSync(FILE, JSON.stringify(doc, null, 2) + "\n");
console.log(`wrote ${FILE}`);
