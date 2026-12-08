/**
 * bill-number.mjs — one comparable form of a bill number, so our records and
 * LegiScan's agree on which bill is which.
 *
 * WHY (2026-12-08): enacted kratom bills such as UT "S.B. 58", CO "SB 25-072"
 * and NY "A 9156B" never got their LegiScan id, because the search compared
 * "S.B.58" with LegiScan's "SB58" and "SB25-072" with "SB072". With no id
 * they had no roll calls, so the officials who voted on them had no record.
 *
 *   "S.B. 58" → "SB58"     "SB 25-072" → "SB72"     "A 9156B" → "A9156"
 *   "HB0012"  → "HB12"     "H 4641"    → "H4641"    "LD 1546" → "LD1546"
 */
export function billNumberKey(n) {
  const s = String(n ?? "").toUpperCase().replace(/[.\s]/g, "");
  // Colorado prefixes the session year: SB25-072.
  const noYear = s.replace(/^([A-Z]+)\d{2}-(?=\d)/, "$1");
  const m = noYear.match(/^([A-Z]+)0*(\d+)/);
  return m ? `${m[1]}${Number(m[2])}` : noYear;
}
