/**
 * Reads "remind me Monday at 9 to call my senator" into a title and a time.
 *
 * Plain code, not AI: the free model put "Monday" on a Friday that had already
 * passed (2026-12-19). Runs in the member's browser, so "9am" is their 9am.
 * The card it fills in can be edited before saving, so a miss costs one tap.
 */
export type ReminderDraft = {
  title: string;
  at: Date;
  /** No day or time was given, so we picked one. */
  guessed: boolean;
};

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ten: 10, "a couple of": 2 };
const NAMED_HOURS: Record<string, number> = { morning: 9, noon: 12, midday: 12, afternoon: 14, evening: 18, tonight: 19, night: 19 };

const ASKS = /\bremind me\b|\b(?:set|make|create|add|give)\b[^.?!]{0,12}\breminder\b/i;
const ABOUT_REMINDERS = /^\s*(?:how|where|what|why|can i|do (?:i|you)|does|is|are)\b/i;

/** Is this a request to set a reminder, not a question about reminders? */
export function wantsReminder(text: string): boolean {
  return ASKS.test(text) && !ABOUT_REMINDERS.test(text);
}

export function parseReminder(text: string, now: Date): ReminderDraft | null {
  if (!wantsReminder(text)) return null;
  let rest = ` ${text.replace(/\s+/g, " ").trim()} `;
  /** Match once and take the words out, so they don't end up in the title. */
  const take = (re: RegExp): RegExpMatchArray | null => {
    const m = rest.match(re);
    if (m) rest = rest.replace(m[0], " ");
    return m;
  };

  const day = new Date(now);
  let hour: number | null = null;
  let minute = 0;
  let dayGiven = false;
  let exact: Date | null = null;

  const inN = take(/\bin (\d{1,3}|a couple of|an?|one|two|three|four|five|six|seven|ten) (minute|hour|day|week|month)s?\b/i);
  if (inN) {
    const n = Number(inN[1]) || NUMBERS[inN[1].toLowerCase()];
    const unit = inN[2].toLowerCase();
    if (unit === "minute") exact = new Date(now.getTime() + n * 60_000);
    else if (unit === "hour") exact = new Date(now.getTime() + n * 3_600_000);
    else if (unit === "month") addMonths(day, n);
    else day.setDate(day.getDate() + n * (unit === "week" ? 7 : 1));
    dayGiven = true;
  }

  // A clock time, before the date patterns can eat its digits.
  const clock = take(/\b(?:at |by |around )?(\d{1,2})(?::(\d{2}))? ?(a\.?m\.?|p\.?m\.?)(?=\W)/i)
    ?? take(/\b(?:at|by|around) (\d{1,2})(?::(\d{2}))?(?![\d/])(?=\W)/i);
  if (clock && Number(clock[1]) <= 23) {
    hour = Number(clock[1]);
    minute = Number(clock[2] ?? 0);
    const half = (clock[3] ?? "").toLowerCase()[0];
    if (half === "p" && hour < 12) hour += 12;
    else if (half === "a" && hour === 12) hour = 0;
    // "at 5" with nothing else means the afternoon.
    else if (!half && hour >= 1 && hour <= 6) hour += 12;
  }

  const month = take(new RegExp(`\\b(?:on )?(${MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join("|")})\\.? (\\d{1,2})(?:st|nd|rd|th)?\\b`, "i"))
    ?? take(/\b(?:on )?(\d{1,2})\/(\d{1,2})\b/);
  if (month) {
    const m = /^\d/.test(month[1]) ? Number(month[1]) - 1 : MONTHS.findIndex((x) => x.startsWith(month[1].slice(0, 3).toLowerCase()));
    const d = Number(month[2]);
    if (m >= 0 && m < 12 && d >= 1 && d <= 31) {
      day.setMonth(m, d);
      if (endOfDay(day) < now) day.setFullYear(day.getFullYear() + 1);
      dayGiven = true;
    }
  }

  const weekday = take(new RegExp(`\\b(?:on |this |next |every )?(${DAYS.join("|")})s?\\b`, "i"));
  if (weekday && !dayGiven) {
    const ahead = (DAYS.indexOf(weekday[1].toLowerCase()) - now.getDay() + 7) % 7;
    day.setDate(day.getDate() + (ahead || 7));
    dayGiven = true;
  }

  if (take(/\bnext week\b/i) && !dayGiven) { day.setDate(day.getDate() + 7); dayGiven = true; }
  if (take(/\bnext month\b/i) && !dayGiven) { addMonths(day, 1); dayGiven = true; }
  if (take(/\btomorrow\b/i) && !dayGiven) { day.setDate(day.getDate() + 1); dayGiven = true; }
  const named = take(/\b(?:(?:in the|this|at) )?(morning|noon|midday|afternoon|evening|tonight|night)\b/i);
  if (named) {
    hour ??= NAMED_HOURS[named[1].toLowerCase()];
    if (named[1].toLowerCase() === "tonight" || /this/i.test(named[0])) dayGiven = true;
  }
  if (take(/\b(?:later )?today\b/i)) dayGiven = true;

  const guessed = !dayGiven && hour === null;
  let at: Date;
  if (exact) at = exact;
  else {
    if (guessed) day.setDate(day.getDate() + 1);
    day.setHours(hour ?? 9, minute, 0, 0);
    // Already gone today: the next one.
    while (day.getTime() <= now.getTime()) day.setDate(day.getDate() + 1);
    at = day;
  }
  return { title: titleFrom(rest), at, guessed };
}

function titleFrom(rest: string): string {
  const t = rest
    .replace(/^.*?\bremind me\b|^.*?\breminder\b/i, " ")
    .replace(/\b(?:please|thanks|thank you)\b/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s,.:;-]+|[\s,.:;!?-]+$/g, "")
    .replace(/^(?:(?:for me )?(?:to|about|that|for|on|at) )+/i, "")
    .replace(/(?: (?:on|at|by|in|for|every))+$/i, "")
    .trim();
  const title = t ? t[0].toUpperCase() + t.slice(1) : "Open iKratom";
  return title.replace(/\bmy\b/g, "your").slice(0, 100);
}

function addMonths(d: Date, n: number) {
  const want = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  d.setDate(Math.min(want, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
}
const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59);

/** What a datetime-local box wants: local time, no zone. */
export function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
