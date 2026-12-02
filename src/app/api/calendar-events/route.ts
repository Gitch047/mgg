// /api/calendar-events — the diary, read and write sides.
// GET  ?view=mine|all — mine (the default) is the signed-in user's diary:
//      dates assigned to them, plus legacy dates with no assignee that carry
//      their name in createdBy. The master view is server-gated to Owner/Admin.
// POST attach a new date to exactly ONE source (client folder, folder, or
//      document). Editor floor. Dates stay at noon UTC so the Nairobi day never
//      shifts; a timed date additionally carries a Nairobi "HH:mm" startTime.
//      Manual and automatic prep dates, curated hearing links and a deduped
//      CREATED bell are handled here too.
import { NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { canComment, canEditFloor, canSeeMasterCalendar, canSeeMarkedDocument } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import {
  accessibleCalendarEventIds,
  canAccessCalendarEvent,
  canAccessClientSpace,
  canAccessMatter,
} from '@/lib/matter-access';
import { writeAudit } from '@/lib/server-audit';
import { notifyOwners, notifyUser } from '@/lib/notify';
import { isCalendarEventType } from '@/lib/event-types';
import { syncCalendarDraft } from '@/lib/billing-pricing';
import {
  addDaysToNairobiDateKey,
  combineNairobiDateTime,
  formatNairobiDate,
  isValidNairobiTime,
  nairobiDateKey,
  parseNairobiDateKey,
  previousWorkingDayNairobiDateKey,
  publicHolidayNameNairobiDateKey,
} from '@/lib/nairobi-date';

const EVENT_KINDS = ['ACTUAL', 'PREP'] as const;
const EVENT_STATUSES = ['SCHEDULED', 'COMPLETED', 'MISSED'] as const;

const EVENT_INCLUDE = {
  client: { select: { id: true, name: true } },
  folder: {
    select: {
      id: true,
      name: true,
      matter: { select: { id: true, reference: true, name: true, client: { select: { id: true, name: true } } } },
    },
  },
  document: {
    select: {
      id: true,
      title: true,
      isConfidential: true,
      confidentialById: true,
      matter: { select: { id: true, reference: true, name: true, client: { select: { id: true, name: true } } } },
    },
  },
  assignedTo: { select: { id: true, name: true } },
  department: { select: { id: true, name: true } },
  court: { select: { id: true, name: true, location: true } },
  hearingLink: {
    select: {
      id: true,
      courtId: true,
      officialName: true,
      platform: true,
      url: true,
      lastCheckedAt: true,
      lastCheckedBy: true,
      updatedBy: true,
      createdAt: true,
      updatedAt: true,
    },
  },
  parentEvent: { select: { id: true, title: true, date: true, kind: true } },
  prepEvents: { select: { id: true, title: true, date: true, kind: true, status: true, notes: true, prepLeadDays: true }, orderBy: { date: 'asc' as const } },
  workMaterials: {
    include: {
      document: { select: { id: true, title: true, matterId: true, isConfidential: true, confidentialById: true } },
      folder: {
        select: {
          id: true,
          name: true,
          matterId: true,
          parentId: true,
          deletedAt: true,
          matter: { select: { id: true, reference: true, name: true, client: { select: { id: true, name: true } } } },
          documents: { where: { deletedAt: null }, select: { id: true } },
        },
      },
    },
    orderBy: { addedAt: 'asc' as const },
  },
} satisfies Prisma.CalendarEventInclude;

type IncludedEvent = Prisma.CalendarEventGetPayload<{ include: typeof EVENT_INCLUDE }>;

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function wholeDays(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 365) return null;
  return value;
}

function oneOfQuery<T extends string>(value: string | null, allowed: readonly T[]): T | null {
  if (!value) return null;
  return (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

// SQLite's Prisma createMany has no skipDuplicates option. A unique-key clash
// is the dedupe working as intended, not a failed request.
function isUniqueConflict(error: unknown): boolean {
  return error !== null && error !== undefined && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === 'P2002';
}

// A confidential document a caller cannot open is stripped from the response,
// and work-material labels are filtered the same way. A curated hearing URL is
// only shown to the assigned user, the master-view seats, or an invited guest.
function visibleEvent(event: IncludedEvent, userRole: number, userId: string, canSeeLinks: boolean) {
  return {
    ...event,
    meetingUrl: canSeeLinks ? event.meetingUrl : null,
    workMaterials: event.workMaterials.filter(
      (material) =>
        (material.document !== null || material.folder !== null) &&
        (!material.document || canSeeMarkedDocument(userRole, userId, material.document)) &&
        (!material.folder || material.folder.deletedAt === null)
    ),
  };
}

async function grantedEventIds(userId: string, eventIds: string[]): Promise<Set<string>> {
  if (eventIds.length === 0) return new Set();
  const grants = await db.resourceGrant.findMany({
    where: {
      userId,
      calendarEventId: { in: eventIds },
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
    select: { calendarEventId: true },
  });
  return new Set(grants.flatMap((grant) => (grant.calendarEventId ? [grant.calendarEventId] : [])));
}

export async function GET(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (!canComment(user.role)) {
    return NextResponse.json(
      { error: `The calendar is a staff view. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const url = new URL(request.url);
  const view = url.searchParams.get('view') === 'all' ? 'all' : 'mine';
  if (view === 'all' && !canSeeMasterCalendar(user.role)) {
    return NextResponse.json({ error: 'The master calendar is for the owner and admin only.' }, { status: 403 });
  }

  // The master view can be narrowed by user, department, client/matter, kind,
  // date (a single Nairobi day or an inclusive from/to range) and status. The
  // same filters also work on a personal view, which is always owner-scoped.
  const kind = oneOfQuery(url.searchParams.get('kind'), EVENT_KINDS);
  const status = oneOfQuery(url.searchParams.get('status'), EVENT_STATUSES);
  const rawEventType = url.searchParams.get('eventType');
  const eventTypeFilter = rawEventType && isCalendarEventType(rawEventType) ? rawEventType : null;
  const dateKey = url.searchParams.get('date');
  const fromKey = url.searchParams.get('dateFrom');
  const toKey = url.searchParams.get('dateTo');
  if (url.searchParams.get('kind') && !kind) {
    return NextResponse.json({ error: 'Unknown event kind filter.' }, { status: 400 });
  }
  if (url.searchParams.get('status') && !status) {
    return NextResponse.json({ error: 'Unknown status filter.' }, { status: 400 });
  }
  if (rawEventType && !eventTypeFilter) {
    return NextResponse.json({ error: 'Unknown event type filter.' }, { status: 400 });
  }
  const parsedDate = dateKey ? parseNairobiDateKey(dateKey) : null;
  const parsedFrom = fromKey ? parseNairobiDateKey(fromKey) : null;
  const parsedTo = toKey ? parseNairobiDateKey(toKey) : null;
  if ((dateKey && !parsedDate) || (fromKey && !parsedFrom) || (toKey && !parsedTo)) {
    return NextResponse.json({ error: 'Use Nairobi dates like 2026-12-02 for date filters.' }, { status: 400 });
  }
  if (parsedFrom && parsedTo && parsedFrom > parsedTo) {
    return NextResponse.json({ error: 'The date range is backwards.' }, { status: 400 });
  }

  // A binned date waits for review in the Recycle Bin; it must not appear on
  // anyone's normal calendar while that decision is pending.
  const conditions: Prisma.CalendarEventWhereInput[] = [{ deletedAt: null }];
  if (view === 'mine') {
    conditions.push({ OR: [{ assignedToId: user.id }, { assignedToId: null, createdBy: user.name }] });
  }

  const filterUserId = url.searchParams.get('userId');
  if (filterUserId) {
    const named = await db.user.findUnique({ where: { id: filterUserId }, select: { name: true } });
    conditions.push({
      OR: [
        { assignedToId: filterUserId },
        ...(named ? [{ assignedToId: null, createdBy: named.name }] : []),
      ],
    });
  }
  const filterDepartmentId = url.searchParams.get('departmentId');
  if (filterDepartmentId) conditions.push({ departmentId: filterDepartmentId });

  const filterClientId = url.searchParams.get('clientId');
  if (filterClientId) {
    conditions.push({
      OR: [
        { clientId: filterClientId },
        { folder: { matter: { clientId: filterClientId } } },
        { document: { matter: { clientId: filterClientId } } },
      ],
    });
  }
  const filterMatterId = url.searchParams.get('matterId');
  if (filterMatterId) {
    conditions.push({ OR: [{ folder: { matterId: filterMatterId } }, { document: { matterId: filterMatterId } }] });
  }
  if (kind) conditions.push({ kind });
  if (status) conditions.push({ status });
  if (eventTypeFilter) conditions.push({ eventType: eventTypeFilter });
  if (parsedDate) {
    conditions.push({ date: new Date(`${parsedDate}T12:00:00.000Z`) });
  } else {
    if (parsedFrom) conditions.push({ date: { gte: new Date(`${parsedFrom}T21:00:00.000Z`) } });
    if (parsedTo) conditions.push({ date: { lte: new Date(`${parsedTo}T20:59:59.999Z`) } });
  }

  const events = await db.calendarEvent.findMany({
    where: conditions.length ? { AND: conditions } : undefined,
    orderBy: { date: 'asc' },
    take: 500,
    include: EVENT_INCLUDE,
  });

  const master = canSeeMasterCalendar(user.role);
  const grants = master ? new Set<string>() : await grantedEventIds(user.id, events.map((event) => event.id));
  // Version 6.40 — being assigned a date is not a substitute for matter
  // access. A lower-role user only sees dates on matters they can reach
  // through responsibility or a live grant (an event grant counts too).
  const accessible = master ? null : await accessibleCalendarEventIds(user, events);
  const visibleEvents = events
    .filter((event) => accessible === null || accessible.has(event.id))
    .filter((event) => !event.document || canSeeMarkedDocument(user.role, user.id, event.document))
    .map((event) =>
      visibleEvent(event, user.role, user.id, master || event.assignedToId === user.id || grants.has(event.id))
    );

  return NextResponse.json({ view, events: visibleEvents });
}

export async function POST(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (!canEditFloor(user.role)) {
    return NextResponse.json(
      { error: `You don't have access to attach dates yet. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Send the date details as JSON.' }, { status: 400 });
  }

  const title = text(body.title);
  const notes = text(body.notes);
  const dateKey = parseNairobiDateKey(body.date);
  const kind = oneOf(body.kind, EVENT_KINDS) ? body.kind : 'ACTUAL';
  const eventType = isCalendarEventType(body.eventType) ? body.eventType : 'OTHER';
  const status = oneOf(body.status, EVENT_STATUSES) ? body.status : 'SCHEDULED';
  const allDay = typeof body.allDay === 'boolean' ? body.allDay : true;
  const startTime = text(body.startTime);
  const leadDays = body.leadDays === undefined || body.leadDays === null ? null : wholeDays(body.leadDays);
  const aiProposal = body.source === 'ai-deadline';

  if (!title) return NextResponse.json({ error: 'Give the date a label, e.g. "Court hearing".' }, { status: 400 });
  if (!dateKey) return NextResponse.json({ error: 'Pick a valid date.' }, { status: 400 });
  if (body.kind !== undefined && !oneOf(body.kind, EVENT_KINDS)) {
    return NextResponse.json({ error: 'A date is either an actual event or a prep date.' }, { status: 400 });
  }
  if (body.eventType !== undefined && !isCalendarEventType(body.eventType)) {
    return NextResponse.json({ error: 'Choose a valid event type.' }, { status: 400 });
  }
  if (body.status !== undefined && !oneOf(body.status, EVENT_STATUSES)) {
    return NextResponse.json({ error: 'Unknown calendar status.' }, { status: 400 });
  }
  if (body.leadDays !== undefined && body.leadDays !== null && leadDays === null) {
    return NextResponse.json({ error: 'Lead time must be a whole number of days.' }, { status: 400 });
  }
  if (!allDay && !startTime) {
    return NextResponse.json({ error: 'A timed date needs a start time, e.g. 09:00 Nairobi time.' }, { status: 400 });
  }
  if (startTime && !isValidNairobiTime(startTime)) {
    return NextResponse.json({ error: 'Use a Nairobi start time like 09:00 (24-hour clock).' }, { status: 400 });
  }
  // combineNairobiDateTime is the real-instant check; the stored date itself
  // stays at noon UTC and the wall-clock string stays on startTime.
  if (startTime) combineNairobiDateTime(dateKey, startTime);

  const parentEventId = text(body.parentEventId);
  const parent = parentEventId
    ? await db.calendarEvent.findUnique({ where: { id: parentEventId, deletedAt: null } })
    : null;
  if (parentEventId && !parent) {
    return NextResponse.json({ error: 'The event this prep date belongs to was not found.' }, { status: 404 });
  }
  if (parent && !(await canAccessCalendarEvent(user, parent))) {
    return NextResponse.json({ error: 'You do not have access to the parent date’s matter.' }, { status: 403 });
  }
  if (leadDays !== null && kind === 'PREP' && !parent) {
    return NextResponse.json({ error: 'An automatic prep date needs the actual event it belongs to.' }, { status: 400 });
  }
  if (leadDays !== null && parent && parent.kind !== 'ACTUAL') {
    return NextResponse.json({ error: 'A prep date can only be linked to an actual event.' }, { status: 400 });
  }

  let clientId = text(body.clientId);
  let folderId = text(body.folderId);
  let documentId = text(body.documentId);
  // A prep date with a parent may inherit the parent's source instead of
  // repeating it — the stored row still has exactly one source.
  if (parent && !clientId && !folderId && !documentId) {
    clientId = parent.clientId;
    folderId = parent.folderId;
    documentId = parent.documentId;
  }
  const sources = [clientId, folderId, documentId].filter(Boolean).length;
  if (sources !== 1) {
    return NextResponse.json(
      { error: 'A date must be attached to exactly one place: a client folder, a folder, or a document.' },
      { status: 400 }
    );
  }

  let auditTarget = '';
  if (clientId) {
    const client = await db.client.findUnique({ where: { id: clientId } });
    if (!client || client.deletedAt) return NextResponse.json({ error: 'Client not found' }, { status: 404 });
    if (!(await canAccessClientSpace(user, clientId))) {
      return NextResponse.json({ error: 'You do not have access to this client’s matters.' }, { status: 403 });
    }
    auditTarget = `${client.name} (client folder)`;
  } else if (folderId) {
    const folder = await db.folder.findUnique({ where: { id: folderId }, include: { matter: { include: { client: true } } } });
    if (!folder || folder.deletedAt) return NextResponse.json({ error: 'Folder not found' }, { status: 404 });
    if (!(await canAccessMatter(user, folder.matterId))) {
      return NextResponse.json({ error: 'You do not have access to this matter.' }, { status: 403 });
    }
    auditTarget = `${folder.name} in ${folder.matter.reference} — ${folder.matter.client.name}`;
  } else if (documentId) {
    const doc = await db.document.findUnique({
      where: { id: documentId },
      include: { matter: { include: { client: true } } },
    });
    if (!doc || doc.deletedAt) return NextResponse.json({ error: 'Document not found' }, { status: 404 });
    if (!canSeeMarkedDocument(user.role, user.id, doc)) return NextResponse.json({ error: 'Document not found' }, { status: 404 });
    if (!(await canAccessMatter(user, doc.matterId))) {
      return NextResponse.json({ error: 'You do not have access to this matter.' }, { status: 403 });
    }
    auditTarget = `${doc.isConfidential ? '[confidential document]' : doc.title} in ${doc.matter.reference} — ${doc.matter.client.name}`;
  }

  const assignedToId = text(body.assignedToId);
  const assigned = assignedToId ? await db.user.findUnique({ where: { id: assignedToId } }) : null;
  if (assignedToId && !assigned) return NextResponse.json({ error: 'The assigned user was not found.' }, { status: 404 });
  const departmentId = text(body.departmentId);
  if (departmentId && !(await db.department.findUnique({ where: { id: departmentId } }))) {
    return NextResponse.json({ error: 'Department not found.' }, { status: 404 });
  }

  const hearingLinkId = text(body.hearingLinkId);
  const hearingLink = hearingLinkId
    ? await db.courtHearingLink.findUnique({ where: { id: hearingLinkId } })
    : null;
  if (hearingLinkId && !hearingLink) {
    return NextResponse.json({ error: 'That hearing link is no longer in the directory.' }, { status: 404 });
  }
  const courtId = text(body.courtId) ?? hearingLink?.courtId ?? null;
  if (courtId && !(await db.court.findUnique({ where: { id: courtId } }))) {
    return NextResponse.json({ error: 'Court not found.' }, { status: 404 });
  }
  if (hearingLink && courtId && hearingLink.courtId !== courtId) {
    return NextResponse.json({ error: 'That hearing link belongs to a different court.' }, { status: 400 });
  }

  const explicitUrl = text(body.meetingUrl);
  const meetingUrl = explicitUrl ?? hearingLink?.url ?? null;
  const meetingUrlEdited =
    body.meetingUrlEdited === true ||
    (explicitUrl !== null && hearingLink !== null && explicitUrl !== hearingLink.url) ||
    (explicitUrl !== null && hearingLink === null);
  const requiresWorkMaterial =
    typeof body.requiresWorkMaterial === 'boolean' ? body.requiresWorkMaterial : kind === 'ACTUAL';
  const physicalFileRef = text(body.physicalFileRef);

  const dedupeKey =
    text(body.dedupeKey) ??
    `CREATED:${user.id}:${title}:${dateKey}:${kind}:${clientId ?? folderId ?? documentId}:${startTime ?? ''}`;
  const replayed = await db.calendarReminder.findUnique({
    where: { dedupeKey },
    select: { calendarEventId: true },
  });
  if (replayed) {
    const existing = await db.calendarEvent.findUnique({
      where: { id: replayed.calendarEventId },
      include: EVENT_INCLUDE,
    });
    if (existing) {
      if (!(await canAccessCalendarEvent(user, existing))) {
        return NextResponse.json({ error: 'You do not have access to this date’s matter.' }, { status: 403 });
      }
      const maySeeLink =
        canSeeMasterCalendar(user.role) ||
        existing.assignedToId === user.id ||
        (await grantedEventIds(user.id, [existing.id])).has(existing.id);
      return NextResponse.json({
        event: visibleEvent(existing, user.role, user.id, maySeeLink),
        replayed: true,
      });
    }
  }

  const date = new Date(`${dateKey}T12:00:00.000Z`);
  const prepParentKey = parent ? nairobiDateKey(parent.date) : null;
  // The raw target walks back over weekends and public holidays to the last
  // working day. Keep both keys so the audit can explain the move.
  const rawPrepDateKey = leadDays === null
    ? dateKey
    : parent && prepParentKey
      ? addDaysToNairobiDateKey(prepParentKey, -leadDays)
      : addDaysToNairobiDateKey(dateKey, -leadDays);
  const prepDateKey = leadDays !== null ? previousWorkingDayNairobiDateKey(rawPrepDateKey) : dateKey;

  const event = await db.calendarEvent.create({
    data: {
      title,
      notes,
      prepLeadDays: kind === 'PREP' && leadDays !== null ? leadDays : null,
      date: kind === 'PREP' && leadDays !== null && parent ? new Date(`${prepDateKey}T12:00:00.000Z`) : date,
      clientId,
      folderId,
      documentId,
      createdBy: user.name,
      kind,
      eventType: kind === 'PREP' ? 'OTHER' : eventType,
      allDay,
      startTime: allDay ? null : startTime,
      status,
      assignedToId: assignedToId ?? (parent?.assignedToId ?? null),
      departmentId: departmentId ?? parent?.departmentId ?? null,
      parentEventId: parent?.id ?? null,
      courtId,
      hearingLinkId,
      meetingUrl,
      meetingUrlEdited,
      requiresWorkMaterial: kind === 'PREP' ? false : requiresWorkMaterial,
      physicalFileRef,
    },
    include: EVENT_INCLUDE,
  });

  let prepEvent: IncludedEvent | null = null;
  if (leadDays !== null && kind !== 'PREP') {
    prepEvent = await db.calendarEvent.create({
      data: {
        title: `Prep — ${title}`,
        notes: null,
        prepLeadDays: leadDays,
        date: new Date(`${prepDateKey}T12:00:00.000Z`),
        clientId,
        folderId,
        documentId,
        createdBy: user.name,
        kind: 'PREP',
        allDay: true,
        status: 'SCHEDULED',
        assignedToId: assignedToId ?? null,
        departmentId,
        parentEventId: event.id,
        courtId: null,
        hearingLinkId: null,
        meetingUrl: null,
        requiresWorkMaterial: false,
      },
      include: EVENT_INCLUDE,
    });
    await writeAudit(
      user.name,
      user.role,
      'CALENDAR_DATE_ADDED',
      prepEvent.title,
      `Automatic prep date ${prepDateKey}, ${leadDays} day(s) before "${title}" — ${prepWorkingDayNote(rawPrepDateKey, prepDateKey)}`
    );
  }

  // Billing proposes immediately: an ACTUAL date with a client gets ONE pending
  // draft, priced from its matter's ARO rules. Prep dates are skipped. The
  // draft is never posted here — a manager approves it in Billing. A pricing
  // hiccup must never stop the diary from saving, so it is isolated.
  try {
    const billingSync = await syncCalendarDraft({ event, user });
    if (billingSync?.created) {
      await writeAudit(
        user.name,
        user.role,
        'DRAFT_CHARGE_CREATED',
        title,
        `Pending draft ${billingSync.draftId}: ${billingSync.priced.expenseType} KES ${billingSync.priced.calculatedAmount} (${
          billingSync.priced.pricedBy === 'ARO'
            ? `ARO ${billingSync.priced.ruleSetName ?? 'rule set'}${billingSync.priced.citation ? ` · ${billingSync.priced.citation}` : ''}`
            : billingSync.priced.warning ?? 'no ARO match — needs a human figure'
        })`
      );
    }
  } catch (err) {
    // Keep a trail without failing the save. Audit failures must not rethrow.
    await writeAudit(
      user.name,
      user.role,
      'DRAFT_CHARGE_PRICE_FAILED',
      title,
      `Could not price this date from ARO: ${err instanceof Error ? err.message : 'unknown error'}`
    ).catch(() => undefined);
  }

  const detail = [
    `${kind} date ${kind === 'PREP' && leadDays !== null && parent ? prepDateKey : dateKey}`,
    `event type ${kind === 'PREP' ? 'OTHER' : eventType}`,
    allDay ? 'all-day' : `${startTime} Nairobi time`,
    `source: ${auditTarget}`,
    assigned ? `assigned to ${assigned.name}` : null,
    hearingLink ? `hearing link ${hearingLink.officialName} (${hearingLink.url})` : meetingUrl ? 'meeting link supplied' : null,
    leadDays !== null ? `automatic prep lead time ${leadDays} day(s); ${prepWorkingDayNote(rawPrepDateKey, prepDateKey)}` : parent ? 'linked manual prep date' : null,
    requiresWorkMaterial ? 'matter-file material required' : 'no material required',
    aiProposal ? 'AI deadline proposal accepted by the advocate' : null,
  ]
    .filter(Boolean)
    .join(' · ');
  await writeAudit(user.name, user.role, 'CALENDAR_DATE_ADDED', title, detail);

  // The dedupe row is written first; only the caller that actually inserts it
  // rings a bell. A retry (or two browsers clicking together) stays silent.
  const recipientId = assigned?.id ?? user.id;
  const createdDate = kind === 'PREP' && leadDays !== null && parent ? prepDateKey : dateKey;
  const personalMessage =
    recipientId === user.id
      ? `You added "${title}" on ${formatNairobiDate(`${createdDate}T12:00:00.000Z`)}.`
      : `${user.name} added "${title}" on ${formatNairobiDate(`${createdDate}T12:00:00.000Z`)} and assigned it to you.`;
  const ownerMessage = `New diary date: "${title}" on ${formatNairobiDate(`${createdDate}T12:00:00.000Z`)}${
    assigned ? ` for ${assigned.name}` : ''
  }.`;
  let reminderWritten = false;
  try {
    await db.calendarReminder.create({
      data: { calendarEventId: event.id, kind: 'CREATED', dedupeKey, message: ownerMessage },
    });
    reminderWritten = true;
  } catch (error) {
    if (!isUniqueConflict(error)) throw error;
  }
  if (reminderWritten) {
    await notifyUser(recipientId, personalMessage, 'CALENDAR_CREATED');
    await notifyOwners(ownerMessage, 'CALENDAR_CREATED', recipientId);
  }

  const masterViewer = canSeeMasterCalendar(user.role);
  const createdGrants = masterViewer
    ? new Set<string>()
    : await grantedEventIds(user.id, [event.id, ...(prepEvent ? [prepEvent.id] : [])]);
  const canSeeCreatedLink = (target: IncludedEvent) =>
    masterViewer || target.assignedToId === user.id || createdGrants.has(target.id);

  return NextResponse.json(
    {
      event: visibleEvent(event, user.role, user.id, canSeeCreatedLink(event)),
      prepEvent: prepEvent ? visibleEvent(prepEvent, user.role, user.id, canSeeCreatedLink(prepEvent)) : null,
      replayed: false,
    },
    { status: 201 }
  );
}

// Audit wording for an automatic prep date. Weekends are covered by the rule
// itself; any public holiday we walked over is named when known.
function prepWorkingDayNote(rawKey: string, movedKey: string): string {
  const skipped: string[] = [];
  let cursor = rawKey;
  for (let steps = 0; steps < 366 && cursor > movedKey; steps += 1) {
    const holiday = publicHolidayNameNairobiDateKey(cursor);
    if (holiday && !skipped.includes(holiday)) skipped.push(holiday);
    cursor = addDaysToNairobiDateKey(cursor, -1);
  }
  return `weekends and public holidays move back to the last working day${skipped.length ? ` — skipped ${skipped.join(', ')}` : ''}`;
}
