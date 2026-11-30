// Nairobi wall-clock helpers for the diary, reminders and owner summaries.
// The stored CalendarEvent.date stays at 12:00 UTC (the long-standing rule:
// Nairobi is UTC+3, so noon UTC is 3pm the SAME Nairobi day). Times entered by
// a user are kept as Nairobi "HH:mm" strings; combineNairobiDateTime() turns
// one into the real UTC instant for reminder checks. Built-ins only.

const NAIROBI_TIME_ZONE = 'Africa/Nairobi';
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const NAIROBI_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

// Kenya public holidays. The fixed national days repeat every year; Good Friday
// and Easter Monday come from the Gregorian computus below for any year.
const FIXED_PUBLIC_HOLIDAYS = [
  { monthDay: '01-01', name: "New Year's Day" },
  { monthDay: '05-01', name: 'Labour Day' },
  { monthDay: '06-01', name: 'Madaraka Day' },
  { monthDay: '10-10', name: 'Mazingira Day' },
  { monthDay: '10-20', name: 'Mashujaa Day' },
  { monthDay: '12-12', name: 'Jamhuri Day' },
  { monthDay: '12-25', name: 'Christmas Day' },
  { monthDay: '12-26', name: 'Boxing Day' },
] as const;

// Islamic dates follow moon sighting and must be reviewed yearly against the
// Gazette. Observed days are listed where a fixed holiday falls on a weekend.
// This is a hand-checked table; there are no network calls.
export interface ConfirmedVariableHoliday {
  dateKey: string;
  name: string;
}

const VARIABLE_PUBLIC_HOLIDAYS: Readonly<Record<number, ReadonlyArray<readonly [string, string]>>> = {
  2026: [['03-20', 'Idd ul-Fitr'], ['05-27', 'Eid al-Adha']],
  2027: [
    ['03-10', 'Idd ul-Fitr'],
    ['05-17', 'Eid al-Adha'],
    ['10-11', 'Mazingira Day observed'],
    ['12-13', 'Jamhuri Day observed'],
    ['12-27', 'Boxing Day observed'],
  ],
  2028: [['02-27', 'Idd ul-Fitr'], ['05-05', 'Eid al-Adha']],
  2029: [['02-15', 'Idd ul-Fitr'], ['04-24', 'Eid al-Adha']],
  2030: [
    ['02-05', 'Idd ul-Fitr'],
    ['04-14', 'Eid al-Adha'],
    ['10-21', 'Mashujaa Day observed'],
  ],
};

// A run of weekends and holidays cannot last a year; this only stops a bad
// caller from walking backwards forever.
const MAX_WORKING_DAY_STEPS = 366;

const dateFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: NAIROBI_TIME_ZONE,
  weekday: 'short',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

const timeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: NAIROBI_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const partsFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: NAIROBI_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function part(parts: Intl.DateTimeFormatPart[], type: string): string {
  return parts.find((p) => p.type === type)?.value ?? '';
}

/** Nairobi calendar day of an instant, as YYYY-MM-DD. */
export function nairobiDateKey(value: Date | string = new Date()): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('Invalid date');
  const parts = partsFormatter.formatToParts(date);
  return `${part(parts, 'year')}-${part(parts, 'month')}-${part(parts, 'day')}`;
}

/** True when the string is a real YYYY-MM-DD day (not e.g. 2026-02-30). */
export function isValidNairobiDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_KEY_RE.test(value)) return false;
  const candidate = new Date(`${value}T12:00:00.000Z`);
  return !Number.isNaN(candidate.getTime()) && nairobiDateKey(candidate) === value;
}

/**
 * Accept the date input from a form (YYYY-MM-DD) or any parseable timestamp and
 * reduce it to the Nairobi day the user meant. Returns null when unusable.
 */
export function parseNairobiDateKey(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim().length === 0) return null;
  const trimmed = value.trim();
  if (isValidNairobiDateKey(trimmed)) return trimmed;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return nairobiDateKey(parsed);
}

/** The stored noon-UTC instant for a Nairobi date key. */
export function dateKeyToNoonUtc(dateKey: string): Date {
  if (!isValidNairobiDateKey(dateKey)) throw new Error('Invalid Nairobi date key');
  return new Date(`${dateKey}T12:00:00.000Z`);
}

/** Move a date key by whole days without touching the clock. */
export function addDaysToNairobiDateKey(dateKey: string, days: number): string {
  const date = dateKeyToNoonUtc(dateKey);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Saturday and Sunday are weekend days. */
export function isWeekendNairobiDateKey(dateKey: string): boolean {
  const day = dateKeyToNoonUtc(dateKey).getUTCDay();
  return day === 0 || day === 6;
}

/** Gregorian computus (Meeus/Jones/Butcher) — Easter Sunday at noon UTC. */
function gregorianEasterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  const easter = new Date(0);
  easter.setUTCFullYear(year, month - 1, day);
  easter.setUTCHours(12, 0, 0, 0);
  return easter;
}

function sameUtcDay(left: Date, right: Date): boolean {
  return (
    left.getUTCFullYear() === right.getUTCFullYear() &&
    left.getUTCMonth() === right.getUTCMonth() &&
    left.getUTCDate() === right.getUTCDate()
  );
}

/** The Kenya public holiday on this Nairobi day, if any.
 *  A confirmed Idd/Eid date replaces the hand-checked estimate for that year. */
export function publicHolidayNameNairobiDateKey(
  dateKey: string,
  confirmed?: ConfirmedVariableHoliday | null
): string | null {
  const date = dateKeyToNoonUtc(dateKey);
  const year = date.getUTCFullYear();
  const monthDay = dateKey.slice(5);

  if (confirmed?.dateKey === dateKey) return confirmed.name;

  const fixed = FIXED_PUBLIC_HOLIDAYS.find((holiday) => holiday.monthDay === monthDay);
  if (fixed) return fixed.name;

  const easter = gregorianEasterSunday(year);
  const goodFriday = new Date(easter);
  goodFriday.setUTCDate(goodFriday.getUTCDate() - 2);
  const easterMonday = new Date(easter);
  easterMonday.setUTCDate(easterMonday.getUTCDate() + 1);
  if (sameUtcDay(date, goodFriday)) return 'Good Friday';
  if (sameUtcDay(date, easterMonday)) return 'Easter Monday';

  const confirmedYear = confirmed ? Number(confirmed.dateKey.slice(0, 4)) : null;
  const variable = (VARIABLE_PUBLIC_HOLIDAYS[year] ?? []).filter(([, name]) => {
    // Once a year has been checked by hand, the provisional moon-sighting
    // entries are no longer treated as settled holidays for that year.
    if (confirmedYear === year && (name === 'Idd ul-Fitr' || name === 'Eid al-Adha')) return false;
    return true;
  });
  return variable.find(([day]) => day === monthDay)?.[1] ?? null;
}

export function isPublicHolidayNairobiDateKey(
  dateKey: string,
  confirmed?: ConfirmedVariableHoliday | null
): boolean {
  return publicHolidayNameNairobiDateKey(dateKey, confirmed) !== null;
}

/** A weekend day or a Kenya public holiday. */
export function isNonWorkingNairobiDateKey(
  dateKey: string,
  confirmed?: ConfirmedVariableHoliday | null
): boolean {
  return isWeekendNairobiDateKey(dateKey) || isPublicHolidayNairobiDateKey(dateKey, confirmed);
}

/** Plain reason for a warning: e.g. "Good Friday" or "Saturday". */
export function nonWorkingReasonNairobiDateKey(
  dateKey: string,
  confirmed?: ConfirmedVariableHoliday | null
): string | null {
  const holiday = publicHolidayNameNairobiDateKey(dateKey, confirmed);
  if (holiday) return holiday;
  if (!isWeekendNairobiDateKey(dateKey)) return null;
  return dateKeyToNoonUtc(dateKey).getUTCDay() === 0 ? 'Sunday' : 'Saturday';
}

/** Walk back over weekends and public holidays to the last real working day. */
export function previousWorkingDayNairobiDateKey(
  dateKey: string,
  confirmed?: ConfirmedVariableHoliday | null
): string {
  let result = dateKey;
  for (let steps = 0; steps < MAX_WORKING_DAY_STEPS && isNonWorkingNairobiDateKey(result, confirmed); steps += 1) {
    result = addDaysToNairobiDateKey(result, -1);
  }
  if (isNonWorkingNairobiDateKey(result, confirmed)) throw new Error('Could not find a working day within a year');
  return result;
}

/** Strict Nairobi wall-clock validation, e.g. "09:00" passes, "9am" does not. */
export function isValidNairobiTime(value: unknown): value is string {
  return typeof value === 'string' && NAIROBI_TIME_RE.test(value);
}

/** Current Nairobi wall-clock time as "HH:mm". */
export function nairobiTimeNow(value: Date | string = new Date()): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('Invalid date');
  const parts = timeFormatter.formatToParts(date);
  return `${part(parts, 'hour')}:${part(parts, 'minute')}`;
}

/** "HH:mm" in Nairobi becomes the true UTC instant (Nairobi is UTC+3). */
export function combineNairobiDateTime(dateKey: string, time: string): Date {
  if (!isValidNairobiDateKey(dateKey)) throw new Error('Invalid Nairobi date key');
  if (!isValidNairobiTime(time)) throw new Error('Invalid Nairobi time');
  return new Date(`${dateKey}T${time}:00+03:00`);
}

/** e.g. "Wed, 25 Nov 2026". */
export function formatNairobiDate(value: Date | string = new Date()): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('Invalid date');
  return dateFormatter.format(date).replace(',', '');
}

/** e.g. "09:00" (Nairobi time). */
export function formatNairobiTime(value: Date | string = new Date()): string {
  return nairobiTimeNow(value);
}

/** e.g. "Wed 25 Nov 2026 at 09:00". */
export function formatNairobiDateTime(value: Date | string = new Date()): string {
  return `${formatNairobiDate(value)} at ${formatNairobiTime(value)}`;
}

/** Minutes since Nairobi midnight — handy for "30 minutes before" checks. */
export function nairobiMinutes(time: string): number {
  if (!isValidNairobiTime(time)) throw new Error('Invalid Nairobi time');
  const [hours, minutes] = time.split(':').map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
}
