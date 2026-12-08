/**
 * Pure helpers for official address reports (PJ round 5, bug 11): input
 * checks for the member's report, and the provenance line an applied report
 * leaves on the official's row.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// The same shape the database checks (migration 0347).
const EMAIL = /^[^@\s/]+@[^@\s/]+\.[a-z]{2,}$/i;
export const ADDRESS_NOTE_MAX = 1000;

export function addressReportInput(input: { legislatorId: string; email: string; note?: string }):
  | { legislatorId: string; email: string; note: string | null }
  | { error: string } {
  const legislatorId = String(input?.legislatorId ?? "").trim();
  if (!UUID.test(legislatorId)) return { error: "We couldn't tell which official this is." };
  // People paste "Email: name@x.gov" or "<name@x.gov>" out of an auto-reply.
  const email = String(input?.email ?? "")
    .trim()
    .replace(/^mailto:/i, "")
    .replace(/^[<"'(\s]+|[>"')\s.,;]+$/g, "")
    .toLowerCase();
  if (email.length > 254 || !EMAIL.test(email)) return { error: "That doesn't look like an email address." };
  const note = String(input?.note ?? "").trim().slice(0, ADDRESS_NOTE_MAX) || null;
  return { legislatorId, email, note };
}

/**
 * The line an applied report appends to verified_sources_md. It starts
 * `Email corrected <date>: "<old>"` on purpose: rejectedEmails() in
 * scripts/lib/legislator-contacts.mjs reads the first quoted address, so the
 * nightly contact refresh and roster check never put the old one back.
 */
export function correctionNote(oldEmail: string | null, newEmail: string, today: string): string {
  return oldEmail
    ? `- Email corrected ${today}: "${oldEmail}" is not read, per the official's own auto-reply; it asks to be written at "${newEmail}" (member report, applied by an admin).`
    : `- Email added ${today}: the official's own auto-reply asks to be written at "${newEmail}" (member report, applied by an admin).`;
}
