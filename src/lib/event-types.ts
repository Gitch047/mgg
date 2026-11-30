// Version 6.41 — plain business event types for the diary.
// This is NOT the ACTUAL/PREP kind: kind controls the colour and the words on
// the chip; eventType controls the advisory matter-file hint and the billing
// default. It never opens or closes access to a record.
export const CALENDAR_EVENT_TYPES = [
  'COURT_HEARING',
  'MENTION',
  'FILING',
  'REGISTRY_VISIT',
  'CLIENT_MEETING',
  'IDD_EID',
  'OTHER',
] as const;

export type CalendarEventType = (typeof CALENDAR_EVENT_TYPES)[number];

export function isCalendarEventType(value: unknown): value is CalendarEventType {
  return typeof value === 'string' && (CALENDAR_EVENT_TYPES as readonly string[]).includes(value);
}

export const CALENDAR_EVENT_TYPE_LABELS: Record<CalendarEventType, string> = {
  COURT_HEARING: 'Court hearing',
  MENTION: 'Mention',
  FILING: 'Filing',
  REGISTRY_VISIT: 'Registry visit',
  CLIENT_MEETING: 'Client meeting',
  IDD_EID: 'Idd / Eid date',
  OTHER: 'Other',
};

// Advisory only. The wording deliberately says "usual" — a missing item is an
// amber prompt, never a blocker, and the advocate decides what is needed.
export const USUAL_MATERIAL_HINTS: Record<CalendarEventType, string> = {
  COURT_HEARING: 'Usual material for this date: hearing notice, the matter brief, witness list and any filed summons. This is a prompt, not a requirement.',
  MENTION: 'Usual material for this date: mention notice and the current case-file note. This is a prompt, not a requirement.',
  FILING: 'Usual material for this date: the final document, filing note and filing receipt. This is a prompt, not a requirement.',
  REGISTRY_VISIT: 'Usual material for this date: the registry request or search note and its receipt. This is a prompt, not a requirement.',
  CLIENT_MEETING: 'Usual material for this date: the meeting note and the matter brief. This is a prompt, not a requirement.',
  IDD_EID: 'Usual material for this date: the confirmed Gazette or moon-sighting note for this year. Check the yearly date before relying on it.',
  OTHER: 'Usual material for this date: anything you will rely on — a short note or the relevant document. This is a prompt, not a requirement.',
};

export function usualMaterialHint(eventType: string | null | undefined): string {
  return USUAL_MATERIAL_HINTS[isCalendarEventType(eventType) ? eventType : 'OTHER'];
}

export function calendarEventTypeLabel(eventType: string | null | undefined): string {
  return CALENDAR_EVENT_TYPE_LABELS[isCalendarEventType(eventType) ? eventType : 'OTHER'];
}

// A curated hearing link is treated as stale after this many Nairobi days
// without a recorded check. The event still works; the prompt is advisory.
export const COURT_LINK_CHECK_DAYS = 30;
