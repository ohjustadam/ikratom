/**
 * legislator-contacts.mjs — the pure half of the state-legislator contact
 * refresh (scripts/sync-state-legislator-contacts.mjs).
 *
 * Why it exists (PJ, 2026-11-11): one-click letters to three Michigan House
 * members bounced. Two addresses carried a doubled letter
 * (jaydeboyerr@, jerryneyerr@) that openstates/people had long since fixed,
 * but every state legislator row was last written by the one-off API seed on
 * 2026-05-04. The roster diff adds and retires people; nothing refreshed the
 * contact fields of the people who stayed.
 *
 * Rules, each one a lesson from the first nationwide diff (464 rows):
 *   - Upstream only ever FILLS or REPLACES a field. A blank upstream never
 *     clears ours: our value may come from another source (a county directory,
 *     a corrected typo) and an empty YAML field is no evidence against it.
 *   - Compare normalised values, so formatting noise (case, spacing, phone
 *     punctuation) never shows up as a change and never costs a write.
 *   - An email never steps DOWN in officialness. Upstream lists some members'
 *     personal Gmail or day-job address (AL Rep. Matt Simpson: alhouse.gov ->
 *     gmail.com). A letter to a staffed official inbox beats one to a personal
 *     account, so an official address is kept; an empty one is still filled.
 *   - Phone and address are replaced only from the member's CAPITOL office.
 *     Kentucky's YAML has dropped the capitol office for some members, so the
 *     "first office" became a district PO box, or just "KY". Anything else may
 *     only fill an empty field, and an address must look like one.
 *   - A phone number several members share is the chamber switchboard (North
 *     Dakota lists 701-328-3373 as everyone's capitol line). It fills an empty
 *     field but never replaces a member's direct number. The caller marks it
 *     with `phone_shared`, since only the whole roster shows the sharing.
 *   - An address our own checkers already rejected is never put back. The
 *     domain checker writes `Email corrected …: "<old>" …` / `Email removed …:
 *     "<old>" …` into verified_sources_md. If upstream still carries that exact
 *     address, we would undo the fix every run and the checker would redo it.
 *   - A phone or address that is badly formed upstream is not used at all
 *     (2026-12-23: "State House 107 N. Main St., 03301, NH 03301"). Blanks are
 *     filled without the office's word, so the form is the only check on them.
 */

export const ROLE_TYPES = new Set(["upper", "lower", "legislature"]);

/** The contact fields this refresh owns. Website is left out on purpose: the
 * first upstream link is often a party caucus page, not the member's own. */
export const CONTACT_FIELDS = ["email", "phone", "office_address"];

const clean = (v) => {
  const s = typeof v === "string" || typeof v === "number" ? String(v).replace(/\s+/g, " ").trim() : "";
  return s || null;
};

const kind = (o) => String(o?.classification ?? "").toLowerCase();

/** The office a field is read from: capitol first, then any other with the
 * field, a `capitol-mail` PO box last. */
function pickOffice(offices, field) {
  const list = Array.isArray(offices) ? offices.filter((o) => clean(o?.[field])) : [];
  const rank = (o) => (kind(o) === "capitol" ? 0 : kind(o) === "capitol-mail" ? 2 : 1);
  return list.sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

const EMAIL_RE = /^[^\s@/]+@[^\s@/]+\.[a-z]{2,}$/i;
export const isEmail = (v) => EMAIL_RE.test(String(v ?? "").trim());

/** A street or PO-box address, not a bare state code or a placeholder. */
export const looksLikeAddress = (v) => {
  const s = clean(v);
  return !!s && s.length >= 12 && /\d/.test(s);
};

const ZIP_AS_CITY = /,\s*\d{5}(-\d{4})?,?\s+[A-Z]{2}\b/;
const CITY_ONLY = /^[^\d,]+,\s*[A-Z]{2}\.?,?\s*\d{5}(-\d{4})?$/;
/** An address fit to store: not one with a zip for a city, or a city alone. */
export const wellFormedAddress = (v) => looksLikeAddress(v) && !ZIP_AS_CITY.test(clean(v)) && !CITY_ONLY.test(clean(v));

/** Ten digits (or 1 + ten), with or without an extension. */
export const wellFormedPhone = (v) => /^1?[2-9]\d{9}$/.test((clean(v) ?? "").replace(/\s*(?:ext|x)[.:]?\s*\d+$/i, "").replace(/\D/g, ""));

/** Contact fields from one openstates/people YAML doc, with where each came from. */
export function contactFromPerson(doc) {
  const email = clean(doc?.email);
  const phoneOffice = pickOffice(doc?.offices, "voice");
  const addrOffice = pickOffice(doc?.offices, "address");
  const address = clean(addrOffice?.address);
  const phone = clean(phoneOffice?.voice);
  return {
    email: email && isEmail(email) ? email : null,
    phone: wellFormedPhone(phone) ? phone : null,
    phone_capitol: kind(phoneOffice) === "capitol",
    office_address: wellFormedAddress(address) ? address : null,
    office_address_capitol: kind(addrOffice) === "capitol",
  };
}

/**
 * Mark each contact whose phone `threshold` or more members of the same state
 * share (a switchboard). Mutates and returns the list of { state, contact }.
 */
export function markSharedPhones(entries, threshold = 5) {
  const counts = new Map();
  const key = (e) => `${e.state}|${normalise("phone", e.contact.phone)}`;
  for (const e of entries) if (e.contact.phone) counts.set(key(e), (counts.get(key(e)) ?? 0) + 1);
  for (const e of entries) e.contact.phone_shared = !!e.contact.phone && counts.get(key(e)) >= threshold;
  return entries;
}

/** Normalised form used only for comparison. */
export function normalise(field, v) {
  const s = clean(v);
  if (!s) return null;
  if (field === "email") return s.toLowerCase();
  if (field === "phone") {
    const d = s.replace(/\D/g, "");
    return d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
  }
  return s.toLowerCase().replace(/[.,]/g, "");
}

const FREE_MAIL = /^(gmail|googlemail|yahoo|ymail|aol|hotmail|outlook|live|msn|icloud|me|mac|comcast|att|sbcglobal|bellsouth|verizon|charter|cox|earthlink|protonmail|proton)\.[a-z.]+$/;
/** A label like house.mi, arkansashouse, ilsenategop, wyoleg, leg.ne. */
const legislatureLabel = (label) => /legis|senate|house|assembly|capitol/.test(label) || /leg$/.test(label);

/**
 * How official an email's domain is: 2 = government or a legislature/caucus
 * domain, 1 = any other (campaign, business), 0 = free personal mail.
 */
export function emailRank(email) {
  const domain = String(email ?? "").split("@").pop().trim().toLowerCase();
  if (!domain) return -1;
  if (/\.(gov|us|mil)$/.test(domain) || domain.split(".").slice(0, -1).some(legislatureLabel)) return 2;
  if (FREE_MAIL.test(domain)) return 0;
  return 1;
}

/** Addresses our checkers have already corrected or removed on this row. */
export function rejectedEmails(verifiedSourcesMd) {
  const out = new Set();
  for (const m of String(verifiedSourcesMd ?? "").matchAll(/Email (?:corrected|removed)[^"\n]*"([^"\n]+)"/g)) {
    out.add(m[1].trim().toLowerCase());
  }
  return out;
}

/**
 * Was our current value read off the office's own page? Three jobs say so on
 * the row: check-official-rosters ("Email a -> b: printed on ..."),
 * fill-newcomer-emails ("Email printed on ...: b") and this one ("Kept ...").
 * openstates/people never replaces such a value. A "Kept" note lasts `days`,
 * then the page is asked again.
 */
export function officeSaid(verifiedSourcesMd, field, value, today, days = 90) {
  const v = normalise(field, value);
  if (!v) return false;
  let printed = null; // the last address read off a page, not an earlier one
  for (const line of String(verifiedSourcesMd ?? "").split("\n")) {
    if (field === "email") {
      const m = /^- Email (?:\S+ → )?(\S+): printed on /.exec(line) ?? /^- Email printed on \S+ [\d-]+: (\S+)/.exec(line);
      if (m) printed = normalise("email", m[1]);
    }
    const kept = /^- Kept (\d{4}-\d\d-\d\d) /.exec(line);
    if (!kept || Date.parse(today) - Date.parse(kept[1]) > days * 86_400_000) continue;
    for (const m of line.matchAll(/(\w+) "([^"]*)"/g)) if (m[1] === field && normalise(field, m[2]) === v) return true;
  }
  return printed === v;
}

/** The note that keeps our values, replacing the last one so rows don't grow. */
export function withKeptNote(verifiedSourcesMd, kept, today) {
  const others = String(verifiedSourcesMd ?? "").split("\n").filter((l) => l && !l.startsWith("- Kept "));
  const said = kept.map((k) => `${k.field} "${k.from}" printed on ${k.url}`).join("; ");
  return [...others, `- Kept ${today} over openstates/people: ${said}.`].join("\n");
}

const roomIn = (v) => /\broom\s+([\w-]+)/i.exec(v ?? "")?.[1]?.toLowerCase() ?? null;
/**
 * An address that only says less, or says the same room in other words, is no
 * improvement: "Room 1003, The Capitol 402 S. Monroe St." -> "402 S. Monroe St.".
 */
export function saysNoMore(from, to) {
  const a = roomIn(from), b = roomIn(to);
  return !!a && (!b || a === b);
}

/** Does this change overwrite a usable value, or fill an empty one? */
export const isReplacement = (c) => (c.field === "email" ? isEmail(c.from) : c.field === "office_address" ? looksLikeAddress(c.from) : !!clean(c.from));

/**
 * A new email for a member who has none always waits for the owner's yes
 * (--allow-bulk): openstates often guesses it from a pattern, and a wrong one
 * bounces a member's letter. fill-newcomer-emails adds the ones an official
 * page prints.
 */
export const waitsForYes = (c) => c.field === "email" && !isReplacement(c);

/**
 * Does this change count toward the job's row limit? Everything does but a
 * blank phone or office address being filled (owner, 2026-12-23): there is
 * nothing of ours to lose, and a wave of new members brings hundreds at once.
 * Stricter than isReplacement: any text we hold counts, usable or not.
 */
export const countsTowardLimit = (c) => c.field === "email" || !!clean(c.from);

/**
 * Split a run by the row limit. Over it, the changes that count wait for the
 * owner's yes; the blanks on those same rows are still written.
 * @template {{ changes: { field: string, from: string|null, to: string }[] }} T
 * @param {T[]} planned
 * @param {number} maxRows
 * @param {boolean} [allowBulk]
 */
export function applyLimit(planned, maxRows, allowBulk = false) {
  const limited = planned.filter((p) => p.changes.some(countsTowardLimit)).length;
  const held = limited > maxRows && !allowBulk;
  const write = held ? planned.map((p) => ({ ...p, changes: p.changes.filter((c) => !countsTowardLimit(c)) })).filter((p) => p.changes.length) : planned;
  return { limited, held, write };
}

/**
 * The changes upstream asks for on one of our rows.
 * @returns {{ field: string, from: string|null, to: string }[]}
 */
export function diffContacts(row, upstream, today = new Date().toISOString().slice(0, 10)) {
  const changes = [];
  for (const field of CONTACT_FIELDS) {
    const to = upstream?.[field] ?? null;
    if (!to) continue; // a blank upstream never clears ours
    const from = row?.[field] ?? null;
    if (normalise(field, to) === normalise(field, from)) continue;
    // `from` is "filled" only when it holds a usable value of its kind; a
    // contact-page URL in the email column is no address at all.
    const ours = isReplacement({ field, from });
    if (ours && officeSaid(row?.verified_sources_md, field, from, today)) continue;
    if (ours && field === "office_address" && saysNoMore(from, to)) continue;
    if (field === "email") {
      if (rejectedEmails(row?.verified_sources_md).has(normalise("email", to))) continue;
      if (ours && emailRank(to) < emailRank(from)) continue;
    } else if (ours && !upstream[`${field}_capitol`]) {
      continue;
    } else if (field === "phone" && ours && upstream.phone_shared) {
      continue; // a switchboard many members share never replaces a direct line
    }
    changes.push({ field, from, to });
  }
  return changes;
}

/** One provenance line per changed row, old values kept so it can be undone. */
export function provenanceLine(changes, ocdId, today) {
  const parts = changes.map((c) => `${c.field} "${c.from ?? ""}" -> "${c.to}"${c.word === "theirs" ? ` (printed on ${c.url})` : ""}`);
  return `- Contact refreshed ${today} from openstates/people (${ocdId}): ${parts.join("; ")}.`;
}
