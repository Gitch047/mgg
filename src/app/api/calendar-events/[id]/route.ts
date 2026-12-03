// PATCH /api/calendar-events/[id] — update a diary date.
// The assigned user may tune their own date (start time, meeting URL, notes,
// status, physical-file reference, and the "not needed" mark). Management can
// also verify material, reconcile the physical file, move dates and reassign.
// Completing an event with a client creates ONE pending billing draft; nothing
// is posted to the client ledger here.
// DELETE — the original creator/manager rule, extended explicitly to the
// owner and admin seats.
import { NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import {
  canComment,
  canConfirmCalendarCompletion,
  canManageAccess,
  canSeeBilling,
  canSeeMasterCalendar,
  canSeeMarkedDocument,
  canVerifyWorkMaterial,
} from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { canAccessCalendarEvent } from '@/lib/matter-access';
import { billingScopeForUser, canSeeBillingRecord } from '@/lib/billing-access';
import { writeAudit } from '@/lib/server-audit';
import { notifyActor, notifyGroupAndActor, notifyOwners, notifyUser } from '@/lib/notify';
import { stampRows } from '@/lib/recycle';
import { isCalendarEventType } from '@/lib/event-types';
import { syncCalendarDraft } from '@/lib/billing-pricing';
import {
  addDaysToNairobiDateKey,
  formatNairobiDate,
  isValidNairobiTime,
  nairobiDateKey,
  parseNairobiDateKey,
  previousWorkingDayNairobiDateKey,
  publicHolidayNameNairobiDateKey,
} from '@/lib/nairobi-date';

const EVENT_STATUSES = ['SCHEDULED', 'COMPLETED', 'MISSED'] as const;
const EVENT_KINDS = ['ACTUAL', 'PREP'] as const;
const OWN_FIELDS = new Set([
  'startTime',
  'meetingUrl',
  'meetingUrlEdited',
  'notes',
  'status',
  'physicalFileRef',
  'workMaterialStatus',
  'notNeededReason',
  'refreshMeetingUrl',
  // Completion is proposed by the person who did the work. The route still
  // checks that only an Owner/Admin can confirm or send it back.
  'completionAction',
  'needsWorkNote',
]);

const COMPLETION_ACTIONS = ['PROPOSE', 'CONFIRM', 'SEND_BACK'] as const;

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
  // Version 6.43 — the date shows which ARO trigger priced it and lets a
  // manager correct the figure in Billing. Money is stripped for lower roles.
  draftCharges: {
    orderBy: { createdAt: 'asc' as const },
    select: {
      id: true,
      clientId: true,
      matterId: true,
      status: true,
      source: true,
      amount: true,
      calculatedAmount: true,
      expenseType: true,
      note: true,
      adjustedAt: true,
      adjustmentReason: true,
      createdAt: true,
    },
  },
  prepEvents: {
    select: { id: true, title: true, date: true, kind: true, status: true, notes: true, prepLeadDays: true, assignedToId: true },
    orderBy: { date: 'asc' as const },
  },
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

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

function isUniqueConflict(error: unknown): boolean {
  return error !== null && error !== undefined && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === 'P2002';
}

// Audit wording for a prep date that moved with its actual event. Weekends are
// covered by the rule itself; any public holiday walked over is named when known.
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

async function hasEventGrant(userId: string, eventId: string): Promise<boolean> {
  const grant = await db.resourceGrant.findFirst({
    where: {
      userId,
      calendarEventId: eventId,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
    select: { id: true },
  });
  return Boolean(grant);
}

function cleanUrl(value: string): string | null {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? value : null;
  } catch {
    return null;
  }
}

async function toClientEvent(event: IncludedEvent, userRole: number, userId: string) {
  const master = canSeeMasterCalendar(userRole);
  const granted =
    !master && event.assignedToId !== userId ? await hasEventGrant(userId, event.id) : false;
  // Money follows billing scope, not merely "can open the calendar date". A
  // manager assigned to a date on a matter they are not responsible for still
  // sees the date, but not its ARO figure.
  let draftCharges: IncludedEvent['draftCharges'] | undefined;
  if (canSeeBilling(userRole)) {
    const scope = await billingScopeForUser({ id: userId, role: userRole });
    draftCharges = event.draftCharges.filter((draft) => canSeeBillingRecord(scope, draft));
  }
  return {
    ...event,
    // Notes stay human text; prepLeadDays carries the automatic/manual fact.
    // Only the assignee id is private here.
    prepEvents: event.prepEvents.map(({ assignedToId: _assignedToId, ...rest }) => rest),
    // The ARO figure is money: show it only when billing scope covers it.
    ...(draftCharges !== undefined ? { draftCharges } : {}),
    meetingUrl: master || event.assignedToId === userId || granted ? event.meetingUrl : null,
    workMaterials: event.workMaterials.filter(
      (material) =>
        (material.document !== null || material.folder !== null) &&
        (!material.document || canSeeMarkedDocument(userRole, userId, material.document)) &&
        (!material.folder || material.folder.deletedAt === null)
    ),
  };
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  const event = await db.calendarEvent.findUnique({
    where: { id, deletedAt: null },
    include: EVENT_INCLUDE,
  });
  if (!event) return NextResponse.json({ error: 'Calendar event not found' }, { status: 404 });
  if (!(await canAccessCalendarEvent(user, event))) {
    return NextResponse.json({ error: 'You do not have access to this date’s matter.' }, { status: 403 });
  }

  const isAssigned = event.assignedToId === user.id || (!event.assignedToId && event.createdBy === user.name);
  const management = canVerifyWorkMaterial(user.role);
  if ((!isAssigned || !canComment(user.role)) && !management) {
    return NextResponse.json(
      { error: `Only the assigned user or a manager can change this date. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Send the changes as JSON.' }, { status: 400 });
  }
  const submitted = Object.keys(body).filter((key) => key !== 'id');
  if (!management && submitted.some((key) => !OWN_FIELDS.has(key))) {
    return NextResponse.json({ error: 'Only a manager can change that part of the date.' }, { status: 403 });
  }

  const data: Prisma.CalendarEventUpdateInput = {};
  const changes: string[] = [];
  const note = (label: string, from: unknown, to: unknown) => changes.push(`${label}: ${String(from ?? 'none')} → ${String(to ?? 'none')}`);

  if (body.title !== undefined) {
    const value = text(body.title);
    if (!value) return NextResponse.json({ error: 'Give the date a label.' }, { status: 400 });
    if (value !== event.title) {
      data.title = value;
      note('title', event.title, value);
    }
  }

  if (body.date !== undefined) {
    const dateKey = parseNairobiDateKey(body.date);
    if (!dateKey) return NextResponse.json({ error: 'Pick a valid date.' }, { status: 400 });
    if (dateKey !== nairobiDateKey(event.date)) {
      data.date = new Date(`${dateKey}T12:00:00.000Z`);
      note('date', nairobiDateKey(event.date), dateKey);

      // Automatic prep dates travel with the actual event; manual prep stays
      // where the user put it. The lead time lives in its own field now.
      if (event.kind === 'ACTUAL') {
        for (const prep of event.prepEvents) {
          const leadDays = prep.prepLeadDays;
          if (leadDays === null || !Number.isInteger(leadDays)) continue;
          const rawPrepKey = addDaysToNairobiDateKey(dateKey, -leadDays);
          const movedKey = previousWorkingDayNairobiDateKey(rawPrepKey);
          if (movedKey === nairobiDateKey(prep.date)) continue;
          await db.calendarEvent.update({
            where: { id: prep.id },
            data: { date: new Date(`${movedKey}T12:00:00.000Z`) },
          });
          await writeAudit(
            user.name,
            user.role,
            'CALENDAR_PREP_AUTO_MOVED',
            prep.title,
            `Actual date moved to ${dateKey}; automatic prep moved to ${movedKey} — ${prepWorkingDayNote(rawPrepKey, movedKey)}`
          );
          if (prep.assignedToId) {
            await notifyUser(
              prep.assignedToId,
              `The actual date "${event.title}" moved to ${formatNairobiDate(`${dateKey}T12:00:00.000Z`)}, so your prep date moved to ${formatNairobiDate(`${movedKey}T12:00:00.000Z`)} — ${prepWorkingDayNote(rawPrepKey, movedKey)}.`,
              'CALENDAR_CHANGED'
            );
          }
        }
      }
    }
  }

  if (body.kind !== undefined) {
    if (!oneOf(body.kind, EVENT_KINDS)) return NextResponse.json({ error: 'Unknown event kind.' }, { status: 400 });
    if (body.kind !== event.kind) {
      data.kind = body.kind;
      note('kind', event.kind, body.kind);
    }
  }

  if (body.eventType !== undefined) {
    if (!isCalendarEventType(body.eventType)) return NextResponse.json({ error: 'Choose a valid event type.' }, { status: 400 });
    if (body.eventType !== event.eventType) {
      data.eventType = body.eventType;
      note('event type', event.eventType, body.eventType);
    }
  }

  if (body.allDay !== undefined) {
    if (typeof body.allDay !== 'boolean') return NextResponse.json({ error: 'allDay must be true or false.' }, { status: 400 });
    if (body.allDay !== event.allDay) {
      data.allDay = body.allDay;
      if (body.allDay) data.startTime = null;
      note('all-day', event.allDay, body.allDay);
    }
  }

  if (body.startTime !== undefined) {
    const value = text(body.startTime);
    if (value && !isValidNairobiTime(value)) {
      return NextResponse.json({ error: 'Use a Nairobi start time like 09:00 (24-hour clock).' }, { status: 400 });
    }
    if (!value && (body.allDay === false || (!event.allDay && body.allDay !== true))) {
      return NextResponse.json({ error: 'A timed date needs a start time.' }, { status: 400 });
    }
    if (value !== event.startTime) {
      data.startTime = value;
      note('start time', event.startTime, value);
    }
  }

  if (body.notes !== undefined) {
    const value = text(body.notes);
    if (value !== event.notes) {
      data.notes = value;
      note('notes', event.notes ? 'edited' : 'none', value ? 'edited' : 'none');
    }
  }

  if (body.physicalFileRef !== undefined) {
    const value = text(body.physicalFileRef);
    if (value !== event.physicalFileRef) {
      data.physicalFileRef = value;
      note('physical file reference', event.physicalFileRef, value);
    }
  }

  let completionAction: (typeof COMPLETION_ACTIONS)[number] | null = null;

  if (body.status !== undefined) {
    if (!oneOf(body.status, EVENT_STATUSES)) return NextResponse.json({ error: 'Unknown calendar status.' }, { status: 400 });
    if (body.status !== event.status) {
      data.status = body.status;
      note('status', event.status, body.status);
    }
  }

  // A plain status change into COMPLETED still proposes rather than silently
  // confirming: the confirmation key always belongs to a later Owner/Admin
  // action. Leaving COMPLETED clears the whole completion record.
  if (!completionAction && data.status !== undefined && data.status !== event.status) {
    if (data.status === 'COMPLETED') {
      data.completionProposedBy = user.name;
      data.completionProposedById = user.id;
      data.completionProposedAt = new Date();
      data.completionConfirmedBy = null;
      data.completionConfirmedById = null;
      data.completionConfirmedAt = null;
      data.needsWorkNote = null;
      data.needsWorkBy = null;
      data.needsWorkAt = null;
    } else if (event.status === 'COMPLETED') {
      data.completionProposedBy = null;
      data.completionProposedById = null;
      data.completionProposedAt = null;
      data.completionConfirmedBy = null;
      data.completionConfirmedById = null;
      data.completionConfirmedAt = null;
    }
  }

  // Version 6.43 — completion is a two-key decision. The assignee proposes;
  // an Owner/Admin confirms, or sends it back with a note for more work. Only
  // a confirmed completion makes an ARO draft approvable in Billing.
  if (body.completionAction !== undefined) {
    if (!oneOf(body.completionAction, COMPLETION_ACTIONS)) {
      return NextResponse.json({ error: 'Choose PROPOSE, CONFIRM or SEND_BACK.' }, { status: 400 });
    }
    completionAction = body.completionAction;
    if (completionAction === 'PROPOSE') {
      if (!isAssigned && !management) {
        return NextResponse.json({ error: 'Only the assigned user or a manager can propose completion.' }, { status: 403 });
      }
      if (event.completionConfirmedAt) {
        return NextResponse.json(
          { error: 'Completion is already confirmed. Reopen the date as scheduled first if it needs more work.' },
          { status: 409 }
        );
      }
      if (event.status === 'MISSED') {
        return NextResponse.json({ error: 'A missed date cannot be proposed as completed. Reopen it as scheduled first.' }, { status: 409 });
      }
      data.status = 'COMPLETED';
      data.completionProposedBy = user.name;
      data.completionProposedById = user.id;
      data.completionProposedAt = new Date();
      data.completionConfirmedBy = null;
      data.completionConfirmedById = null;
      data.completionConfirmedAt = null;
      data.needsWorkNote = null;
      data.needsWorkBy = null;
      data.needsWorkAt = null;
      note('completion', event.completionConfirmedAt ? 'confirmed' : 'not proposed', 'proposed for Owner/Admin confirmation');
    } else {
      if (!canConfirmCalendarCompletion(user.role)) {
        return NextResponse.json(
          { error: `Only an Owner or Admin can ${completionAction === 'CONFIRM' ? 'confirm' : 'send back'} completion. Your access level is ${humanRole(user.role)}.` },
          { status: 403 }
        );
      }
      if (completionAction === 'CONFIRM') {
        const effectiveStatus = data.status ?? event.status;
        if (effectiveStatus !== 'COMPLETED') {
          return NextResponse.json({ error: 'Mark the date completed before confirming its completion.' }, { status: 409 });
        }
        data.completionConfirmedBy = user.name;
        data.completionConfirmedById = user.id;
        data.completionConfirmedAt = new Date();
        data.needsWorkNote = null;
        data.needsWorkBy = null;
        data.needsWorkAt = null;
        note('completion', event.completionProposedAt ? `proposed by ${event.completionProposedBy ?? 'assignee'}` : 'not proposed', `confirmed by ${user.name}`);
      } else {
        const reason = text(body.needsWorkNote);
        if (!reason) {
          return NextResponse.json({ error: 'Say what still needs work before sending the date back.' }, { status: 400 });
        }
        data.status = 'SCHEDULED';
        data.completionProposedBy = null;
        data.completionProposedById = null;
        data.completionProposedAt = null;
        data.completionConfirmedBy = null;
        data.completionConfirmedById = null;
        data.completionConfirmedAt = null;
        data.needsWorkNote = reason;
        data.needsWorkBy = user.name;
        data.needsWorkAt = new Date();
        note('completion', event.status, `sent back by ${user.name}`);
        note('needs work', 'none', reason);
      }
    }
  }

  if (body.assignedToId !== undefined) {
    const value = text(body.assignedToId);
    if (value && !(await db.user.findUnique({ where: { id: value } }))) {
      return NextResponse.json({ error: 'The assigned user was not found.' }, { status: 404 });
    }
    if (value !== event.assignedToId) {
      data.assignedTo = value ? { connect: { id: value } } : { disconnect: true };
      note('assigned user', event.assignedTo?.name ?? 'none', value ?? 'none');
    }
  }

  if (body.departmentId !== undefined) {
    const value = text(body.departmentId);
    if (value && !(await db.department.findUnique({ where: { id: value } }))) {
      return NextResponse.json({ error: 'Department not found.' }, { status: 404 });
    }
    if (value !== event.departmentId) {
      data.department = value ? { connect: { id: value } } : { disconnect: true };
      note('department', event.department?.name ?? 'none', value ?? 'none');
    }
  }

  if (body.hearingLinkId !== undefined || body.courtId !== undefined || body.refreshMeetingUrl === true) {
    const linkId = body.hearingLinkId === undefined ? event.hearingLinkId : text(body.hearingLinkId);
    const link = linkId ? await db.courtHearingLink.findUnique({ where: { id: linkId } }) : null;
    if (linkId && !link) return NextResponse.json({ error: 'That hearing link is no longer in the directory.' }, { status: 404 });
    const courtId = body.courtId === undefined ? event.courtId : text(body.courtId);
    if (courtId && !(await db.court.findUnique({ where: { id: courtId } }))) {
      return NextResponse.json({ error: 'Court not found.' }, { status: 404 });
    }
    if (link && courtId && link.courtId !== courtId) {
      return NextResponse.json({ error: 'That hearing link belongs to a different court.' }, { status: 400 });
    }
    const nextCourtId = courtId ?? link?.courtId ?? null;
    if (nextCourtId !== event.courtId) {
      data.court = nextCourtId ? { connect: { id: nextCourtId } } : { disconnect: true };
      note('court', event.court?.name ?? 'none', nextCourtId ?? 'none');
    }
    if (linkId !== event.hearingLinkId) {
      data.hearingLink = linkId ? { connect: { id: linkId } } : { disconnect: true };
      note('hearing link', event.hearingLink?.officialName ?? 'none', link?.officialName ?? 'none');
      if (link && body.meetingUrl === undefined) {
        data.meetingUrl = link.url;
        data.meetingUrlEdited = false;
        note('meeting link', 'previous', 'refreshed from the directory');
      }
    }
    if (body.refreshMeetingUrl === true) {
      if (!link) {
        return NextResponse.json({ error: 'This date has no curated hearing link to refresh from.' }, { status: 400 });
      }
      data.meetingUrl = link.url;
      data.meetingUrlEdited = false;
      note('meeting link', 'previous', 'refreshed from the directory');
    }
  }

  if (body.meetingUrl !== undefined) {
    const value = text(body.meetingUrl);
    if (value && !cleanUrl(value)) {
      return NextResponse.json({ error: 'The meeting link must be a full http or https address.' }, { status: 400 });
    }
    if (value !== event.meetingUrl) {
      data.meetingUrl = value;
      note('meeting link', event.meetingUrl ? 'changed' : 'none', value ? 'changed' : 'none');
      if (value && value !== event.hearingLink?.url) data.meetingUrlEdited = true;
    }
  }
  if (body.meetingUrlEdited !== undefined) {
    if (typeof body.meetingUrlEdited !== 'boolean') {
      return NextResponse.json({ error: 'meetingUrlEdited must be true or false.' }, { status: 400 });
    }
    if (body.meetingUrlEdited !== event.meetingUrlEdited) {
      data.meetingUrlEdited = body.meetingUrlEdited;
      note('meeting link label', event.meetingUrlEdited ? 'changed' : 'directory', body.meetingUrlEdited ? 'changed' : 'directory');
    }
  }

  if (body.requiresWorkMaterial !== undefined) {
    if (typeof body.requiresWorkMaterial !== 'boolean') {
      return NextResponse.json({ error: 'requiresWorkMaterial must be true or false.' }, { status: 400 });
    }
    if (body.requiresWorkMaterial !== event.requiresWorkMaterial) {
      data.requiresWorkMaterial = body.requiresWorkMaterial;
      note('material required', event.requiresWorkMaterial, body.requiresWorkMaterial);
    }
  }

  if (body.parentEventId !== undefined) {
    const value = text(body.parentEventId);
    if (value && !(await db.calendarEvent.findUnique({ where: { id: value, deletedAt: null } }))) {
      return NextResponse.json({ error: 'The parent event was not found.' }, { status: 404 });
    }
    if (value !== event.parentEventId) {
      data.parentEvent = value ? { connect: { id: value } } : { disconnect: true };
      note('linked actual event', event.parentEvent?.title ?? 'none', value ?? 'none');
    }
  }

  if (body.reconciled !== undefined) {
    if (body.reconciled !== null && typeof body.reconciled !== 'boolean') {
      return NextResponse.json({ error: 'reconciled must be true, false or null.' }, { status: 400 });
    }
    if (body.reconciled !== event.reconciled) {
      data.reconciled = body.reconciled;
      data.reconciledBy = body.reconciled === null ? null : user.name;
      data.reconciledAt = body.reconciled === null ? null : new Date();
      note('physical file reconciled', event.reconciled, body.reconciled);
    }
  }
  if (body.mismatchNote !== undefined) {
    const value = text(body.mismatchNote);
    if (value !== event.mismatchNote) {
      data.mismatchNote = value;
      note('mismatch report', event.mismatchNote ? 'edited' : 'none', value ? 'edited' : 'none');
    }
  }

  const reason = text(body.notNeededReason);
  if (body.workMaterialStatus !== undefined) {
    if (!['NONE', 'ADDED', 'NOT_NEEDED', 'CHECKED'].includes(String(body.workMaterialStatus))) {
      return NextResponse.json({ error: 'Unknown work-material status.' }, { status: 400 });
    }
    const requested = String(body.workMaterialStatus);
    // "Checked" is a management decision, not another name for "Added". The
    // explicit verifyWorkMaterial action below writes the verifier fields too.
    if (requested === 'CHECKED' && !canVerifyWorkMaterial(user.role)) {
      return NextResponse.json({ error: 'Only a manager, owner or admin can check work material.' }, { status: 403 });
    }
    if (requested === 'NOT_NEEDED' && requested !== event.workMaterialStatus) {
      data.workMaterialStatus = 'NOT_NEEDED';
      data.notNeededReason = reason;
      data.notNeededBy = user.name;
      data.notNeededAt = new Date();
      data.verifiedBy = null;
      data.verifiedAt = null;
      note('matter-file material', event.workMaterialStatus, 'marked not needed');
    } else if (requested !== 'NOT_NEEDED' && event.workMaterialStatus === 'NOT_NEEDED') {
      data.workMaterialStatus = requested === 'CHECKED' ? 'CHECKED' : event.workMaterials.length > 0 ? 'ADDED' : 'NONE';
      data.notNeededReason = null;
      data.notNeededBy = null;
      data.notNeededAt = null;
      note('matter-file material', 'marked not needed', data.workMaterialStatus);
    } else if (requested !== event.workMaterialStatus) {
      data.workMaterialStatus = requested;
      note('matter-file material', event.workMaterialStatus, requested);
    }
  } else if (body.notNeededReason !== undefined && event.workMaterialStatus === 'NOT_NEEDED') {
    if (reason !== event.notNeededReason) {
      data.notNeededReason = reason;
      note('not-needed reason', 'edited', 'edited');
    }
  }
  if (data.workMaterialStatus === 'CHECKED' && body.verifyWorkMaterial !== true) {
    data.verifiedBy = user.name;
    data.verifiedAt = new Date();
  }

  if (body.verifyWorkMaterial === true) {
    if (!canVerifyWorkMaterial(user.role)) {
      return NextResponse.json({ error: 'Only a manager, owner or admin can check work material.' }, { status: 403 });
    }
    if (!event.workMaterials.length) {
      return NextResponse.json({ error: 'There is no work material on this date to check yet.' }, { status: 400 });
    }
    data.workMaterialStatus = 'CHECKED';
    data.verifiedBy = user.name;
    data.verifiedAt = new Date();
    await db.workMaterial.updateMany({
      where: { calendarEventId: event.id },
      data: { verifiedBy: user.name, verifiedAt: new Date() },
    });
    note('checked', event.verifiedBy ?? 'not checked', user.name);
  }

  if (body.challengeNotNeeded === true) {
    if (!canSeeMasterCalendar(user.role)) {
      return NextResponse.json({ error: 'Only the owner or admin can challenge a not-needed mark.' }, { status: 403 });
    }
    const marker = `[OWNER_CHALLENGED_NOT_NEEDED:${user.name}]`;
    const nextNotes = event.notes?.includes(marker) ? event.notes : `${marker} ${event.notes ?? ''}`.trim();
    data.notes = nextNotes;
    note('challenge not needed', 'none', user.name);
  }

  const completedNow = data.status === 'COMPLETED' && event.status !== 'COMPLETED';
  if (changes.length === 0) {
    return NextResponse.json({ event: await toClientEvent(event, user.role, user.id) });
  }

  const updated = await db.calendarEvent.update({ where: { id }, data, include: EVENT_INCLUDE });
  const checkedByStatus = data.workMaterialStatus === 'CHECKED' && body.verifyWorkMaterial !== true;
  if (checkedByStatus) {
    await db.workMaterial.updateMany({
      where: { calendarEventId: event.id },
      data: { verifiedBy: user.name, verifiedAt: new Date() },
    });
  }
  await writeAudit(
    user.name,
    user.role,
    completedNow ? 'CALENDAR_DATE_COMPLETED' : 'CALENDAR_DATE_CHANGED',
    updated.title,
    changes.join(' · ')
  );

  const calendarTarget = {
    targetType: 'CALENDAR_EVENT',
    targetId: updated.id,
    actionUrl: `/calendar?event=${updated.id}`,
  };
  if (completionAction === 'PROPOSE') {
    await writeAudit(
      user.name,
      user.role,
      'CALENDAR_COMPLETION_PROPOSED',
      updated.title,
      `${user.name} proposed completion. An Owner/Admin must confirm it before the ARO charge can be approved.`
    );
    await notifyGroupAndActor(
      `${user.name} proposed "${updated.title}" as completed. Confirm or send it back with a note in the calendar.`,
      'CALENDAR_COMPLETION_PROPOSED',
      user.id,
      `You proposed "${updated.title}" as completed. It waits for an Owner/Admin to confirm.`,
      'owners',
      user.id,
      calendarTarget
    );
  } else if (completionAction === 'CONFIRM') {
    await writeAudit(
      user.name,
      user.role,
      'CALENDAR_COMPLETION_CONFIRMED',
      updated.title,
      `Completion confirmed by ${user.name}. The ARO charge can now be approved in Billing.`
    );
    const recipient = updated.assignedToId ?? (await db.user.findFirst({ where: { name: updated.createdBy }, select: { id: true } }))?.id;
    if (recipient && recipient !== user.id) {
      await notifyUser(
        recipient,
        `Your completion of "${updated.title}" was confirmed by ${user.name}. Its ARO charge can now be approved in Billing.`,
        'CALENDAR_COMPLETION_CONFIRMED',
        calendarTarget
      );
    }
    await notifyActor(
      user.id,
      `You confirmed "${updated.title}" as completed. Its ARO charge can now be approved in Billing.`,
      'CALENDAR_COMPLETION_CONFIRMED',
      calendarTarget
    );
  } else if (completionAction === 'SEND_BACK') {
    const reason = text(body.needsWorkNote) ?? 'More work is needed.';
    await writeAudit(
      user.name,
      user.role,
      'CALENDAR_COMPLETION_SENT_BACK',
      updated.title,
      `Sent back by ${user.name}: ${reason}`
    );
    const recipient = updated.assignedToId ?? (await db.user.findFirst({ where: { name: updated.createdBy }, select: { id: true } }))?.id;
    if (recipient && recipient !== user.id) {
      await notifyUser(
        recipient,
        `"${updated.title}" was sent back by ${user.name}: ${reason}`,
        'CALENDAR_COMPLETION_SENT_BACK',
        calendarTarget
      );
    }
    await notifyActor(
      user.id,
      `You sent "${updated.title}" back for more work: ${reason}`,
      'CALENDAR_COMPLETION_SENT_BACK',
      calendarTarget
    );
  }

  if (data.workMaterialStatus === 'NOT_NEEDED' && event.workMaterialStatus !== 'NOT_NEEDED') {
    await writeAudit(
      user.name,
      user.role,
      'WORK_MATERIAL_NOT_NEEDED',
      updated.title,
      reason ? `Reason: ${reason}` : 'No reason given'
    );
    await notifyOwners(
      `"${updated.title}" was marked not needed by ${user.name}${reason ? ` — reason: ${reason}` : ''}. It stays on the master calendar.`,
      'WORK_MATERIAL_NOT_NEEDED',
      user.id
    );
  }
  if (body.verifyWorkMaterial === true || checkedByStatus) {
    await writeAudit(user.name, user.role, 'WORK_MATERIAL_VERIFIED', updated.title, `Checked by ${user.name}`);
    await notifyOwners(`Work material for "${updated.title}" was checked by ${user.name}.`, 'WORK_MATERIAL_VERIFIED', user.id);
  }
  if (body.challengeNotNeeded === true) {
    await writeAudit(user.name, user.role, 'NOT_NEEDED_CHALLENGED', updated.title, `Challenged by ${user.name}`);
    const recipient = updated.assignedToId ?? (await db.user.findFirst({ where: { name: updated.createdBy }, select: { id: true } }))?.id;
    if (recipient) {
      await notifyUser(
        recipient,
        `The owner has challenged the "not needed" mark on "${updated.title}". Please add the matter-file material or reply with the reason.`,
        'WORK_MATERIAL_CHALLENGED'
      );
    }
  }

  // Billing is a proposal first. Every ACTUAL date owns ONE pending draft,
  // priced from the matter's ARO rules (v6.42). Completion does not change that
  // rule — it is simply the moment the figure becomes due — and a prep date is
  // never billable. Approval still happens in the Billing dialog. Pricing is
  // isolated so a billing error can never fail the calendar update itself.
  try {
    const billingSync = await syncCalendarDraft({ event: updated, user });
    if (billingSync?.created) {
      await writeAudit(
        user.name,
        user.role,
        'DRAFT_CHARGE_CREATED',
        updated.title,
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
      updated.title,
      `Could not price this date from ARO: ${err instanceof Error ? err.message : 'unknown error'}`
    ).catch(() => undefined);
  }

  const noMaterial = updated.requiresWorkMaterial && updated.workMaterials.length === 0 && updated.workMaterialStatus !== 'NOT_NEEDED';
  if (completedNow && noMaterial) {
    const dateKey = nairobiDateKey(updated.date);
    const key = `MISSING_MATERIAL:${updated.id}:${dateKey}`;
    let written = false;
    try {
      await db.calendarReminder.create({
        data: {
          calendarEventId: updated.id,
          kind: 'MISSING_MATERIAL',
          dedupeKey: key,
          message: `No matter-file material was added to "${updated.title}" after it completed.`,
        },
      });
      written = true;
    } catch (error) {
      if (!isUniqueConflict(error)) throw error;
    }
    if (written) {
      await notifyOwners(
        `"${updated.title}" has finished with no work material added. It needs a matter-file check.`,
        'WORK_MATERIAL_MISSING',
        user.id,
        calendarTarget
      );
    }
  }

  const recipientId = updated.assignedToId ?? (await db.user.findFirst({ where: { name: updated.createdBy }, select: { id: true } }))?.id;
  if (recipientId && recipientId !== user.id) {
    await notifyUser(
      recipientId,
      `Your date "${updated.title}" was changed — ${changes.join('; ')}.`,
      'CALENDAR_CHANGED',
      calendarTarget
    );
  }
  await notifyOwners(`Calendar date "${updated.title}" changed — ${changes.join('; ')}.`, 'CALENDAR_CHANGED', user.id, calendarTarget);

  return NextResponse.json({ event: await toClientEvent(updated, user.role, user.id) });
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  const event = await db.calendarEvent.findUnique({ where: { id } });
  if (!event) return NextResponse.json({ error: 'Calendar event not found' }, { status: 404 });
  if (event.deletedAt) {
    return NextResponse.json({ error: 'This date is already in the Recycle Bin awaiting review.' }, { status: 409 });
  }
  if (!(await canAccessCalendarEvent(user, event))) {
    return NextResponse.json({ error: 'You do not have access to this date’s matter.' }, { status: 403 });
  }

  const isMaster = canSeeMasterCalendar(user.role);
  if (event.createdBy !== user.name && !canManageAccess(user.role) && !isMaster) {
    return NextResponse.json(
      { error: 'Only the person who attached this date, a manager, an owner or an admin can remove it.' },
      { status: 403 }
    );
  }

  // Delete an actual date and its automatic/manual prep dates together. They
  // come back together too, so no one has to rebuild the pair by hand.
  const prepChildren = event.kind === 'ACTUAL'
    ? await db.calendarEvent.findMany({
        where: { parentEventId: event.id, deletedAt: null },
        select: { id: true },
      })
    : [];
  const eventIds = [event.id, ...prepChildren.map((child) => child.id)];
  const dateKey = nairobiDateKey(event.date);
  const deletedAt = new Date();

  const batch = await db.$transaction(async (tx) => {
    const created = await tx.recycleBatch.create({
      data: {
        kind: 'CALENDAR_EVENT',
        label: event.title,
        context: `${dateKey} — ${event.kind === 'PREP' ? 'internal prep date' : 'actual event'}`,
        deletedByName: user.name,
        deletedById: user.id,
        deletedAt,
        eventCount: eventIds.length,
      },
    });
    await stampRows(tx, {
      batchId: created.id,
      deletedBy: user.name,
      deletedById: user.id,
      deletedAt,
      folderIds: [],
      docIds: [],
      eventIds,
    });
    await tx.contentDeletionRequest.create({
      data: {
        targetType: 'CALENDAR_EVENT',
        targetId: event.id,
        targetTitle: event.title,
        context: created.context,
        requestedBy: user.name,
        requestedById: user.id,
        batchId: created.id,
      },
    });
    // A binned date must not leave an open charge waiting for approval.
    // Approved drafts stay behind as ledger history; only proposals withdraw.
    await tx.draftCharge.deleteMany({
      where: { calendarEventId: { in: eventIds }, status: 'PENDING' },
    });
    return created;
  });

  await writeAudit(
    user.name,
    user.role,
    'CALENDAR_DATE_RECYCLED',
    event.title,
    `Moved the date on ${dateKey} to the Recycle Bin (${eventIds.length} calendar date${eventIds.length === 1 ? '' : 's'}). It stays there for 30 days; an Owner or Admin must decide before permanent deletion.`
  );

  const recipientId = event.assignedToId ?? (await db.user.findFirst({ where: { name: event.createdBy }, select: { id: true } }))?.id;
  if (recipientId && recipientId !== user.id) {
    await notifyUser(
      recipientId,
      `The date "${event.title}" on ${formatNairobiDate(event.date)} was moved to the Recycle Bin by ${user.name}.`,
      'CALENDAR_DELETED'
    );
  }
  await notifyGroupAndActor(
    `The date "${event.title}" on ${dateKey} was moved to the Recycle Bin by ${user.name}. Review it in Approvals before it becomes permanent.`,
    'CALENDAR_DELETE_REVIEW_REQUESTED',
    user.id,
    `You moved "${event.title}" to your Recycle Bin. An Owner or Admin will review it.`,
    'owners'
  );

  return NextResponse.json({
    ok: true,
    batchId: batch.id,
    message: `"${event.title}" moved to your Recycle Bin. An Owner or Admin will review it before anything is permanent.`,
  });
}
