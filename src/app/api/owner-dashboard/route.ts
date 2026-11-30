// GET /api/owner-dashboard — the matter-file check and master-calendar view.
// Owner and Admin only (server gate). Every row carries the labels the review
// needs: assignee, department, court, curated/changed meeting link, status,
// physical-file reconciliation and who checked or waived the work material.
// Optional filters: ?status=... and ?userId=...
import { NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { canSeeMasterCalendar, canSeeMarkedDocument } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { nairobiDateKey } from '@/lib/nairobi-date';

const OWNER_CHALLENGE_MARKER = '[OWNER_CHALLENGED_NOT_NEEDED:';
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

export async function GET(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (!canSeeMasterCalendar(user.role)) {
    return NextResponse.json(
      { error: `The matter-file dashboard is for the owner and admin. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const url = new URL(request.url);
  const status = url.searchParams.get('status');
  const userId = url.searchParams.get('userId');
  const where: Prisma.CalendarEventWhereInput = { deletedAt: null };
  if (status) {
    if (!(EVENT_STATUSES as readonly string[]).includes(status)) {
      return NextResponse.json({ error: 'Unknown status filter.' }, { status: 400 });
    }
    where.status = status as (typeof EVENT_STATUSES)[number];
  }
  if (userId) where.assignedToId = userId;

  const events = await db.calendarEvent.findMany({
    where,
    orderBy: { date: 'asc' },
    take: 1000,
    include: EVENT_INCLUDE,
  });
  const todayKey = nairobiDateKey();

  const visible = events
    .filter((event) => !event.document || canSeeMarkedDocument(user.role, user.id, event.document))
    .map((event) => {
      const clientName = event.client?.name ?? event.folder?.matter.client.name ?? event.document?.matter.client.name ?? null;
      const matter = event.folder?.matter ?? event.document?.matter ?? null;
      return {
        ...event,
        clientName,
        matterLabel: matter ? `${matter.reference} — ${matter.name}` : null,
        challengedNotNeeded: Boolean(event.notes?.includes(OWNER_CHALLENGE_MARKER)),
        workMaterials: event.workMaterials.filter(
          (material) =>
            (material.document !== null || material.folder !== null) &&
            (!material.document || canSeeMarkedDocument(user.role, user.id, material.document)) &&
            (!material.folder || material.folder.deletedAt === null)
        ),
      };
    });

  const counts = {
    total: visible.length,
    needsAttention: visible.filter(
      (event) => event.requiresWorkMaterial && event.workMaterialStatus === 'NONE'
    ).length,
    added: visible.filter((event) => event.workMaterialStatus === 'ADDED').length,
    notNeeded: visible.filter((event) => event.workMaterialStatus === 'NOT_NEEDED').length,
    verified: visible.filter((event) => event.workMaterialStatus === 'CHECKED' || Boolean(event.verifiedBy)).length,
    overdue: visible.filter(
      (event) => nairobiDateKey(event.date) < todayKey && event.status !== 'COMPLETED'
    ).length,
  };

  const grouped = await db.draftCharge.groupBy({ by: ['status'], _count: { _all: true } });
  const draftCount = (value: string) => grouped.find((row) => row.status === value)?._count._all ?? 0;
  const recentDrafts = await db.draftCharge.findMany({
    orderBy: { createdAt: 'desc' },
    take: 10,
    include: {
      client: { select: { id: true, name: true } },
      department: { select: { id: true, name: true } },
      calendarEvent: { select: { id: true, title: true, date: true } },
    },
  });

  return NextResponse.json({
    events: visible,
    counts,
    draftCharges: {
      total: grouped.reduce((sum, row) => sum + row._count._all, 0),
      pending: draftCount('PENDING'),
      approved: draftCount('APPROVED'),
      rejected: draftCount('REJECTED'),
      recent: recentDrafts,
    },
  });
}
