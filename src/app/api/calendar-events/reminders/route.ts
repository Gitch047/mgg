// POST /api/calendar-events/reminders — the daily reminder sweep.
// Safe to call from every open browser: CalendarReminder.dedupeKey stops a
// second bell for the same event/kind/day, and OwnerSummaryLog's unique
// (userId, dateKey) stops a second daily summary for each Owner.
// Reminders cover CREATED, DAY_BEFORE, MORNING_OF, BEFORE_START and AT_START.
import { NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { OWNER, canComment, canSeeMasterCalendar, canSeeMarkedDocument } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { accessibleCalendarEventIds } from '@/lib/matter-access';
import { notifyUser } from '@/lib/notify';
import {
  addDaysToNairobiDateKey,
  formatNairobiDate,
  isValidNairobiTime,
  nairobiDateKey,
  nairobiMinutes,
  nairobiTimeNow,
} from '@/lib/nairobi-date';

const REMINDER_EVENT_INCLUDE = {
  assignedTo: { select: { id: true, name: true } },
  workMaterials: {
    include: {
      document: { select: { id: true, title: true, isConfidential: true, confidentialById: true } },
      folder: {
        select: {
          id: true,
          name: true,
          deletedAt: true,
          documents: { where: { deletedAt: null }, select: { id: true } },
        },
      },
    },
  },
} satisfies Prisma.CalendarEventInclude;

type ReminderEvent = Prisma.CalendarEventGetPayload<{ include: typeof REMINDER_EVENT_INCLUDE }>;
type WantedReminder = { eventId: string; kind: string; dedupeKey: string; message: string; recipientId: string };

function isUniqueConflict(error: unknown): boolean {
  return error !== null && error !== undefined && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === 'P2002';
}

export async function POST(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (!canComment(user.role)) {
    return NextResponse.json(
      { error: `Reminders are a staff view. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const todayKey = nairobiDateKey();
  const yesterdayKey = addDaysToNairobiDateKey(todayKey, -1);
  const tomorrowKey = addDaysToNairobiDateKey(todayKey, 1);
  // Nairobi is UTC+3: a Nairobi day starts at 21:00 UTC the day before.
  const windowStart = new Date(`${yesterdayKey}T21:00:00.000Z`);
  const windowEnd = new Date(`${tomorrowKey}T21:00:00.000Z`);
  const yesterdayStart = `${addDaysToNairobiDateKey(yesterdayKey, -1)}T21:00:00.000Z`;

  // The sweep still loads the whole window so the Owner daily summary stays
  // complete no matter which signed-in browser happens to trigger it. A
  // lower-role user only receives bells for dates whose matter they can reach;
  // management gets the master slice.
  const allEvents = await db.calendarEvent.findMany({
    where: {
      deletedAt: null,
      OR: [
        { date: { gte: windowStart, lt: windowEnd } },
        { createdAt: { gte: new Date(yesterdayStart), lt: new Date(`${todayKey}T21:00:00.000Z`) } },
      ],
    },
    orderBy: { date: 'asc' },
    include: REMINDER_EVENT_INCLUDE,
  });
  const accessibleIds = canSeeMasterCalendar(user.role) ? null : await accessibleCalendarEventIds(user, allEvents);
  const events = accessibleIds ? allEvents.filter((event) => accessibleIds.has(event.id)) : allEvents;

  const legacyRecipients = new Map<string, string | null>();
  async function recipientFor(event: ReminderEvent): Promise<string | null> {
    if (event.assignedToId) return event.assignedToId;
    if (!legacyRecipients.has(event.createdBy)) {
      const legacy = await db.user.findFirst({ where: { name: event.createdBy }, select: { id: true } });
      legacyRecipients.set(event.createdBy, legacy?.id ?? null);
    }
    return legacyRecipients.get(event.createdBy) ?? null;
  }

  // The POST route already announced brand-new dates with a content-based
  // CREATED key. This sweep only backfills dates that never had one.
  const alreadyAnnounced = new Set(
    (
      await db.calendarReminder.findMany({
        where: { kind: 'CREATED', calendarEventId: { in: events.map((event) => event.id) } },
        select: { calendarEventId: true },
      })
    ).map((row) => row.calendarEventId)
  );

  const nowMinutes = nairobiMinutes(nairobiTimeNow());
  const wanted: WantedReminder[] = [];
  const push = (event: ReminderEvent, recipientId: string, kind: string, message: string) => {
    wanted.push({
      eventId: event.id,
      recipientId,
      kind,
      dedupeKey: `${kind}:${event.id}:${nairobiDateKey(event.date)}`,
      message,
    });
  };

  for (const event of events) {
    const recipientId = await recipientFor(event);
    if (!recipientId) continue;
    const dateKey = nairobiDateKey(event.date);
    const dateLabel = formatNairobiDate(event.date);
    const createdKey = nairobiDateKey(event.createdAt);

    // Backfill for rows written before the CREATED bell existed. New dates are
    // announced by the POST route with their own, content-based dedupe key.
    if (createdKey === yesterdayKey && !alreadyAnnounced.has(event.id)) {
      push(event, recipientId, 'CREATED', `Yesterday you added "${event.title}" on ${dateLabel}.`);
    }
    if (dateKey === tomorrowKey) {
      push(event, recipientId, 'DAY_BEFORE', `Tomorrow: "${event.title}" on ${dateLabel}. Check your matter file.`);
    }
    if (dateKey === todayKey && event.allDay) {
      push(event, recipientId, 'MORNING_OF', `Today is "${event.title}" — an all-day date.`);
    }
    if (dateKey === todayKey && !event.allDay && isValidNairobiTime(event.startTime)) {
      const start = nairobiMinutes(event.startTime);
      if (nowMinutes >= start - 30) {
        push(
          event,
          recipientId,
          'BEFORE_START',
          `"${event.title}" starts at ${event.startTime} Nairobi time in 30 minutes or less.`
        );
      }
      if (nowMinutes >= start) {
        push(event, recipientId, 'AT_START', `"${event.title}" should be starting now (${event.startTime} Nairobi time).`);
      }
    }
  }

  const dedupeKeys = wanted.map((entry) => entry.dedupeKey);
  const alreadySent = new Set(
    dedupeKeys.length
      ? (await db.calendarReminder.findMany({ where: { dedupeKey: { in: dedupeKeys } }, select: { dedupeKey: true } })).map(
          (row) => row.dedupeKey
        )
      : []
  );
  const due = wanted.filter((entry) => !alreadySent.has(entry.dedupeKey));
  // All five reminder kinds live in the same table; the unique dedupe key is
  // the final guard if two sweeps overlap.
  const byKey = new Map<string, WantedReminder>();
  for (const entry of due) byKey.set(entry.dedupeKey, entry);
  const written = new Set<string>();
  for (const entry of byKey.values()) {
    try {
      await db.calendarReminder.create({
        data: {
          calendarEventId: entry.eventId,
          kind: entry.kind,
          dedupeKey: entry.dedupeKey,
          message: entry.message,
        },
      });
      written.add(entry.dedupeKey);
    } catch (error) {
      if (!isUniqueConflict(error)) throw error;
    }
  }
  for (const entry of byKey.values()) {
    if (written.has(entry.dedupeKey)) await notifyUser(entry.recipientId, entry.message, `CALENDAR_${entry.kind}`);
  }

  // ── the one daily OWNER summary ───────────────────────────────────────────
  // The Admin sits above the Owner but does not need this bell by default.
  // Each owner gets their own wording so confidential material stays invisible
  // to an owner who did not mark it (the Admin can see it, but is not a recipient).
  const newOnes = allEvents.filter((event) => nairobiDateKey(event.createdAt) === yesterdayKey);
  const todayOnes = allEvents.filter((event) => nairobiDateKey(event.date) === todayKey);
  const notNeeded = allEvents.filter((event) => event.workMaterialStatus === 'NOT_NEEDED');
  const missingAfterCompletion = allEvents.filter(
    (event) =>
      nairobiDateKey(event.date) < todayKey &&
      event.requiresWorkMaterial &&
      event.workMaterials.length === 0 &&
      event.workMaterialStatus !== 'NOT_NEEDED' &&
      (event.status === 'COMPLETED' || event.status === 'MISSED')
  );
  const overdue = allEvents.filter(
    (event) => nairobiDateKey(event.date) < todayKey && event.status !== 'COMPLETED' && event.status !== 'MISSED'
  );

  const owners = await db.user.findMany({ where: { role: OWNER }, select: { id: true } });
  const existingSummaries = owners.length
    ? await db.ownerSummaryLog.findMany({
        where: { dateKey: todayKey, userId: { in: owners.map((owner) => owner.id) } },
        select: { userId: true },
      })
    : [];
  const alreadySummarised = new Set(existingSummaries.map((row) => row.userId));
  const summariesWritten: Array<{ userId: string; dateKey: string; message: string }> = [];

  for (const owner of owners.filter((candidate) => !alreadySummarised.has(candidate.id))) {
    const visibleMaterials = allEvents.flatMap((event) =>
      event.workMaterials
        .filter(
          (material) =>
            (material.document !== null || material.folder !== null) &&
            (!material.document || canSeeMarkedDocument(OWNER, owner.id, material.document)) &&
            (!material.folder || material.folder.deletedAt === null)
        )
        .map((material) => ({ event, material }))
    );
    const addedOnes = visibleMaterials.filter((row) => nairobiDateKey(row.material.addedAt) >= yesterdayKey);

    const lines: string[] = [];
    const line = (heading: string, rows: string[]) => {
      if (rows.length) lines.push(`${heading} (${rows.length}): ${rows.join('; ')}`);
    };
    // Version 6.41 — risk first. The owner sees what needs attention before
    // the day's work and the background context. Marked-not-needed stays in
    // the summary with who decided it; it is never silently dropped.
    line('Overdue', overdue.map((event) => `"${event.title}" (${formatNairobiDate(event.date)})`));
    line('No material after the date elapsed', missingAfterCompletion.map((event) => `"${event.title}"`));
    line(
      'Today',
      todayOnes.map(
        (event) =>
          `"${event.title}"${!event.allDay && isValidNairobiTime(event.startTime) ? ` at ${event.startTime}` : ''}`
      )
    );
    line(
      'Work material added',
      addedOnes.map((row) => {
        const material = row.material;
        if (material.folder) {
          const count = material.folder.documents.length;
          return `"${row.event.title}" — "${material.folder.name}" folder (${count} document${count === 1 ? '' : 's'})`;
        }
        return `"${row.event.title}" — ${material.document?.title ?? 'a document'}`;
      })
    );
    line(
      'New dates added yesterday',
      newOnes.map((event) => `"${event.title}" on ${formatNairobiDate(event.date)}`)
    );
    line(
      'Marked not needed',
      notNeeded.map((event) => `"${event.title}" by ${event.notNeededBy ?? 'a user'}`)
    );

    const message = `Daily diary summary for ${formatNairobiDate(todayKey)}. ${
      lines.length ? lines.join(' ') : 'Nothing needs your attention today.'
    }`;
    try {
      await db.ownerSummaryLog.create({ data: { userId: owner.id, dateKey: todayKey, message } });
      summariesWritten.push({ userId: owner.id, dateKey: todayKey, message });
    } catch (error) {
      if (!isUniqueConflict(error)) throw error;
    }
  }
  for (const summary of summariesWritten) {
    await notifyUser(summary.userId, summary.message, 'OWNER_DAILY_SUMMARY');
  }

  return NextResponse.json({
    ok: true,
    dateKey: todayKey,
    remindersCreated: written.size,
    summariesCreated: summariesWritten.length,
    master: canSeeMasterCalendar(user.role),
  });
}
