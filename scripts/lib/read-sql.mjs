/**
 * Reads a .sql file the way it was committed: with plain LF line endings.
 *
 * On Windows, git checks these files out with CRLF. A migration that looks for
 * a multi-line passage in the database then carries line breaks the stored
 * text doesn't have, matches nothing, and still reports success (0362 nearly
 * did this on 2026-12-19). Every script that runs a migration reads it here.
 */
import { readFileSync } from "node:fs";

export function toLf(text) {
  return text.replace(/\r\n/g, "\n");
}

export function readSqlFile(path) {
  return toLf(readFileSync(path, "utf8"));
}
