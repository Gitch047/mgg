// /api/calendar-events/[id]/work-material — "Add to matter file".
// POST links an existing matter document OR a whole live folder to a diary date
// and flags the event as ADDED. DELETE permanently removes that link (the
// document or folder itself stays in the matter) and is reserved for
// Owner/Admin. The assigned user may add material even at Commenter level;
// editors, managers, owners, admins and invited brief users may add it for
// somebody else's date. Confidential documents follow the marker ACL.
import { NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { canComment, canEditFloor, canSeeMasterCalendar, canSeeMarkedDocument, canPermanentlyDelete } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { canAccessCalendarEvent, canAccessMatter } from '@/lib/matter-access';
import { writeAudit } from '@/lib/server-audit';
import { notifyOwners, notifyUser } from '@/lib/notify';
import { collectSubtree } from '@/lib/recycle';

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
      updatedBy: true,
      createdAt: true,
      updatedAt: true,
    },
  },
  parentEvent: { select: { id: true, title: true, date: true, kind: true } },
  prepEvents: { select: { id: true, title: true, date: true, kind: true, status: true, prepLeadDays: true }, orderBy: { date: 'asc' as const } },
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

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

async function eventClientId(event: {
  clientId: string | null;
  folderId: string | null;
  documentId: string | null;
}): Promise<string | null> {
  if (event.clientId) return event.clientId;
  if (event.folderId) {
    const folder = await db.folder.findUnique({ where: { id: event.folderId }, include: { matter: true } });
    return folder?.matter.clientId ?? null;
  }
  if (event.documentId) {
    const doc = await db.document.findUnique({ where: { id: event.documentId }, include: { matter: true } });
    return doc?.matter.clientId ?? null;
  }
  return null;
}

async function hasEventGrant(userId: string, eventId: string, permission?: string): Promise<boolean> {
  const grant = await db.resourceGrant.findFirst({
    where: {
      userId,
      calendarEventId: eventId,
      ...(permission ? { permission } : {}),
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
    select: { id: true },
  });
  return Boolean(grant);
}

async function visibleEvent(
  event: Prisma.CalendarEventGetPayload<{ include: typeof EVENT_INCLUDE }>,
  userRole: number,
  userId: string
) {
  const master = canSeeMasterCalendar(userRole);
  const granted =
    !master && event.assignedToId !== userId ? await hasEventGrant(userId, event.id) : false;
  return {
    ...event,
    meetingUrl: master || event.assignedToId === userId || granted ? event.meetingUrl : null,
    workMaterials: event.workMaterials.filter(
      (material) =>
        (material.document !== null || material.folder !== null) &&
        (!material.document || canSeeMarkedDocument(userRole, userId, material.document)) &&
        (!material.folder || material.folder.deletedAt === null)
    ),
  };
}

async function folderLabel(folderId: string): Promise<{ label: string; detail: string }> {
  const { folderIds } = await collectSubtree(db, folderId);
  const docCount = await db.document.count({ where: { folderId: { in: folderIds }, deletedAt: null } });
  const folderWord = folderIds.length === 1 ? 'folder' : 'folders';
  const docWord = docCount === 1 ? 'document' : 'documents';
  return {
    label: `the whole folder (${folderIds.length} ${folderWord}, ${docCount} ${docWord})`,
    detail: `${folderIds.length} ${folderWord} and ${docCount} ${docWord} included`,
  };
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  const event = await db.calendarEvent.findUnique({ where: { id, deletedAt: null }, include: EVENT_INCLUDE });
  if (!event) return NextResponse.json({ error: 'Calendar event not found' }, { status: 404 });
  if (!(await canAccessCalendarEvent(user, event))) {
    return NextResponse.json({ error: 'You do not have access to this date’s matter.' }, { status: 403 });
  }

  const isOwn = event.assignedToId === user.id || (!event.assignedToId && event.createdBy === user.name);
  const mayAdd =
    (isOwn && canComment(user.role)) || canEditFloor(user.role) || (await hasEventGrant(user.id, event.id, 'ADD_MATERIAL'));
  if (!mayAdd) {
    return NextResponse.json(
      { error: `You cannot add material to this date. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const documentId = text(body?.documentId);
  const folderId = text(body?.folderId);
  if ((!documentId && !folderId) || (documentId && folderId)) {
    return NextResponse.json({ error: 'Pick one document or one folder from the matter.' }, { status: 400 });
  }
  const note = text(body?.note);
  const expectedClientId = await eventClientId(event);

  let label: string;
  let auditDetail: string;
  let workMaterial: { id: string };

  if (documentId) {
    const doc = await db.document.findUnique({ where: { id: documentId }, include: { matter: { include: { client: true } } } });
    if (!doc || doc.deletedAt) return NextResponse.json({ error: 'Document not found' }, { status: 404 });
    if (!canSeeMarkedDocument(user.role, user.id, doc)) {
      return NextResponse.json({ error: 'Document not found' }, { status: 404 });
    }
    if (!(await canAccessMatter(user, doc.matterId))) {
      return NextResponse.json({ error: 'You do not have access to this document’s matter.' }, { status: 403 });
    }
    if (expectedClientId && doc.matter.clientId !== expectedClientId) {
      return NextResponse.json({ error: 'That document belongs to a different client’s matter.' }, { status: 400 });
    }

    const existing = await db.workMaterial.findUnique({
      where: { calendarEventId_documentId: { calendarEventId: event.id, documentId } },
    });
    if (existing) {
      return NextResponse.json({
        event: await visibleEvent(event, user.role, user.id),
        workMaterial: existing,
        replayed: true,
      });
    }

    workMaterial = await db.workMaterial.create({
      data: { calendarEventId: event.id, documentId, addedBy: user.name, addedById: user.id, note },
    });
    label = doc.isConfidential ? 'a confidential document' : `"${doc.title}"`;
    auditDetail = `Added ${label} to "${event.title}"${note ? ` — ${note}` : ''}`;
  } else {
    const targetId = folderId as string;
    const folder = await db.folder.findUnique({
      where: { id: targetId },
      include: { matter: { include: { client: true } } },
    });
    if (!folder || folder.deletedAt) return NextResponse.json({ error: 'Folder not found' }, { status: 404 });
    if (!(await canAccessMatter(user, folder.matterId))) {
      return NextResponse.json({ error: 'You do not have access to this folder’s matter.' }, { status: 403 });
    }
    if (expectedClientId && folder.matter.clientId !== expectedClientId) {
      return NextResponse.json({ error: 'That folder belongs to a different client’s matter.' }, { status: 400 });
    }

    const existing = await db.workMaterial.findUnique({
      where: { calendarEventId_folderId: { calendarEventId: event.id, folderId: targetId } },
    });
    if (existing) {
      return NextResponse.json({
        event: await visibleEvent(event, user.role, user.id),
        workMaterial: existing,
        replayed: true,
      });
    }

    workMaterial = await db.workMaterial.create({
      data: { calendarEventId: event.id, folderId: targetId, addedBy: user.name, addedById: user.id, note },
    });
    const summary = await folderLabel(targetId);
    label = `"${folder.name}" folder (${summary.detail})`;
    auditDetail = `Added ${label} to "${event.title}"${note ? ` — ${note}` : ''}`;
  }

  await db.calendarEvent.update({
    where: { id: event.id },
    data: {
      workMaterialStatus: 'ADDED',
      notNeededReason: null,
      notNeededBy: null,
      notNeededAt: null,
    },
  });

  await writeAudit(user.name, user.role, 'WORK_MATERIAL_ADDED', event.title, auditDetail);

  const ownerMessage = `Work material added to "${event.title}": ${label}${note ? ` — ${note}` : ''}.`;
  await notifyOwners(ownerMessage, 'WORK_MATERIAL_ADDED', user.id);
  await notifyUser(user.id, `You added ${label} to "${event.title}".`, 'WORK_MATERIAL_ADDED');

  const updated = await db.calendarEvent.findUnique({ where: { id: event.id }, include: EVENT_INCLUDE });
  return NextResponse.json(
    {
      event: updated ? await visibleEvent(updated, user.role, user.id) : null,
      workMaterial,
      replayed: false,
    },
    { status: 201 }
  );
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  const event = await db.calendarEvent.findUnique({ where: { id, deletedAt: null } });
  if (!event) return NextResponse.json({ error: 'Calendar event not found' }, { status: 404 });
  if (!(await canAccessCalendarEvent(user, event))) {
    return NextResponse.json({ error: 'You do not have access to this date’s matter.' }, { status: 403 });
  }
  if (!canPermanentlyDelete(user.role)) {
    return NextResponse.json(
      { error: 'Only an owner or admin can permanently delete work material.' },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const documentId = text(body?.documentId);
  const folderId = text(body?.folderId);
  if ((!documentId && !folderId) || (documentId && folderId)) {
    return NextResponse.json({ error: 'Say which document or folder link to remove.' }, { status: 400 });
  }

  const material = documentId
    ? await db.workMaterial.findUnique({
        where: { calendarEventId_documentId: { calendarEventId: event.id, documentId } },
        include: {
          document: { select: { title: true, isConfidential: true } },
          folder: { select: { name: true } },
        },
      })
    : await db.workMaterial.findUnique({
        where: { calendarEventId_folderId: { calendarEventId: event.id, folderId: folderId as string } },
        include: {
          document: { select: { title: true, isConfidential: true } },
          folder: { select: { name: true } },
        },
      });
  if (!material) {
    return NextResponse.json({ error: 'That material is not linked to this date.' }, { status: 404 });
  }

  await db.workMaterial.delete({ where: { id: material.id } });
  const remaining = await db.workMaterial.count({ where: { calendarEventId: event.id } });
  if (remaining === 0) {
    await db.calendarEvent.update({
      where: { id: event.id },
      data: { workMaterialStatus: 'NONE', verifiedBy: null, verifiedAt: null },
    });
  }

  const label = documentId
    ? material.document?.isConfidential
      ? 'a confidential document'
      : `"${material.document?.title ?? documentId}"`
    : `"${material.folder?.name ?? folderId}" folder`;
  await writeAudit(
    user.name,
    user.role,
    'WORK_MATERIAL_REMOVED',
    event.title,
    `Removed ${label} from the matter-file list`
  );
  await notifyOwners(
    `${label} was removed from the matter file for "${event.title}" by ${user.name}.`,
    'WORK_MATERIAL_REMOVED',
    user.id
  );

  return NextResponse.json({ ok: true });
}
