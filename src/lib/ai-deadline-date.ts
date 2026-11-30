// v6.31 — a deliberately modest helper for relative deadlines.
//
// It does NOT interpret Kenyan procedural rules, count court holidays, or
// decide whether "day" means a court day. It only turns a lawyer-supplied
// trigger date plus an explicit "N days before/after" phrase into a candidate
// CALENDAR date, always with a verification note. The lawyer must review the
// result before it can be written to the diary.

type RelativeDateResult = {
  date: string | null;
  note: string;
  days: number | null;
  direction: 'before' | 'after' | null;
};

const toIso = (value: Date): string => value.toISOString().slice(0, 10);

export function computeRelativeDeadline(rule: string, triggerDate: string): RelativeDateResult {
  const empty: RelativeDateResult = { date: null, note: '', days: null, direction: null };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(triggerDate)) {
    return { ...empty, note: 'Enter the trigger date first (YYYY-MM-DD).' };
  }
  const base = new Date(`${triggerDate}T00:00:00Z`);
  if (Number.isNaN(base.getTime()) || toIso(base) !== triggerDate) {
    return { ...empty, note: 'That trigger date is not a real calendar date.' };
  }

  // Refuse mixed units rather than silently guessing a month length.
  if (/\b(month|year)\b/i.test(rule)) {
    return { ...empty, note: 'Months and years are not calculated here — enter the date after checking the rule.' };
  }
  const match = rule.match(/\b(\d{1,3})\s*(?:calendar\s+)?days?\b/i);
  if (!match) {
    return { ...empty, note: 'No plain “N days” phrase was found — enter the date after checking the rule.' };
  }
  const days = Number(match[1]);
  const direction: 'before' | 'after' = /\bbefore\b|\bprior to\b|\bnot less than\b/i.test(rule) ? 'before' : 'after';
  const candidate = new Date(base);
  candidate.setUTCDate(candidate.getUTCDate() + (direction === 'before' ? -days : days));

  const specialDays = /\b(business|working|court)\s+days?\b/i.test(rule)
    ? ' This is a plain calendar count — working days and court holidays have NOT been applied.'
    : '';
  return {
    date: toIso(candidate),
    days,
    direction,
    note: `Candidate ${days}-day ${direction} calculation from the trigger date. Verify weekends, public holidays and the applicable rules before accepting.${specialDays}`,
  };
}
