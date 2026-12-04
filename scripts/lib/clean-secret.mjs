/**
 * A secret as stored in GitHub or a .env file can begin with a byte-order mark
 * (U+FEFF) or end with a newline. In an Authorization header the mark crashes
 * fetch ("character at index 7 has a value of 65279"); in a URL path the
 * Management API answers 400. Both hit the weekly security-advisor check and
 * the index rebuild on every scheduled run from 2026-11-08 to 2026-12-04,
 * while the scripts that cleaned their secrets kept working.
 * tests/secrets-cleaned.test.ts holds every workflow-run script to this.
 * @param {string | null | undefined} value
 * @returns {string}
 */
export const cleanSecret = (value) => String(value ?? "").replace(/^﻿/, "").trim();
