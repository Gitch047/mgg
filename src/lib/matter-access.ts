// SERVER-ONLY — Matter access, the second half of the permission model.
//
// Role decides WHAT a person may do. Matter access decides WHICH matter they
// may do it to. Managers, Owners and Admin are partners / oversight seats and
// keep the drive-wide view. Everyone below that floor sees a matter only when
// they are its responsible advocate or hold a live grant that reaches it.
//
// One helper is shared by bootstrap, matter APIs, document doors and the fee
// estimator so a user cannot be shown a matter in one place and refused in
// another. Expiry is checked here, not left to each route.

import { NextResponse } from 'next/server';
import { GUEST, canEditFeeCalculations, canSeeAllMatters, MATTER_EDIT_PERMISSION } from '@/lib/acl';
import { filterLiveGrants } from '@/lib/guest-access';
import { db } from '@/lib/db';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';

export interface MatterAccessUser {
  id: string;
  role: number;
  isClient?: boolean;
}

interface LiveGrant {
  matterId: string | null;
  clientId: string | null;
  folderId: string | null;
  documentId: string | null;
  calendarEventId: string | null;
  permission: string;
  expiresAt: Date | null;
}

export async function liveGrantsForUser(userId: string): Promise<LiveGrant[]> {
  const now = new Date();
  const rows = await db.resourceGrant.findMany({
    where: {
      userId,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    select: {
      matterId: true,
      clientId: true,
      folderId: true,
      documentId: true,
      calendarEventId: true,
      permission: true,
      expiresAt: true,
    },
  });
  // Defence in depth: a bad or clock-skewed row still cannot open a door.
  return filterLiveGrants(rows, now);
}

/**
 * Matter ids this user may see, or null for "all matters".
 * null is returned only for Manager, Owner and Admin.
 */
export async function visibleMatterIdsForUser(user: MatterAccessUser): Promise<Set<string> | null> {
  if (canSeeAllMatters(user.role)) return null;

  const visible = new Set<string>();
  const ownMatters = await db.matter.findMany({
    where: { responsibleUserId: user.id },
    select: { id: true },
  });
  for (const matter of ownMatters) visible.add(matter.id);

  const grants = await liveGrantsForUser(user.id);
  const matterIds = grants.map((g) => g.matterId).filter((id): id is string => Boolean(id));
  const clientIds = grants.map((g) => g.clientId).filter((id): id is string => Boolean(id));
  const folderIds = grants.map((g) => g.folderId).filter((id): id is string => Boolean(id));
  const documentIds = grants.map((g) => g.documentId).filter((id): id is string => Boolean(id));

  for (const id of matterIds) visible.add(id);

  if (clientIds.length > 0) {
    const clientMatters = await db.matter.findMany({
      where: { clientId: { in: clientIds } },
      select: { id: true },
    });
    for (const matter of clientMatters) visible.add(matter.id);
  }
  if (folderIds.length > 0) {
    const folders = await db.folder.findMany({
      where: { id: { in: folderIds } },
      select: { matterId: true },
    });
    for (const folder of folders) visible.add(folder.matterId);
  }
  if (documentIds.length > 0) {
    const documents = await db.document.findMany({
      where: { id: { in: documentIds } },
      select: { matterId: true },
    });
    for (const document of documents) visible.add(document.matterId);
  }

  // Version 6.40 — a live grant on ONE diary date opens that date's matter.
  // Without this, inviting someone to a hearing would hide the matter the
  // hearing belongs to from the same person on every other screen.
  const eventIds = grants.map((g) => g.calendarEventId).filter((id): id is string => Boolean(id));
  if (eventIds.length > 0) {
    const events = await db.calendarEvent.findMany({
      where: { id: { in: eventIds }, deletedAt: null },
      select: {
        clientId: true,
        folder: { select: { matterId: true } },
        document: { select: { matterId: true } },
      },
    });
    const eventClientIds = new Set<string>();
    for (const event of events) {
      if (event.folder?.matterId) visible.add(event.folder.matterId);
      if (event.document?.matterId) visible.add(event.document.matterId);
      if (event.clientId) eventClientIds.add(event.clientId);
    }
    if (eventClientIds.size > 0) {
      const eventClientMatters = await db.matter.findMany({
        where: { clientId: { in: [...eventClientIds] } },
        select: { id: true },
      });
      for (const matter of eventClientMatters) visible.add(matter.id);
    }
  }

  return visible;
}

export async function canAccessMatter(user: MatterAccessUser, matterId: string): Promise<boolean> {
  if (canSeeAllMatters(user.role)) return true;
  const visible = await visibleMatterIdsForUser(user);
  return visible === null || visible.has(matterId);
}

/** The document doors use this so a matter grant reaches a direct file open. */
export async function canAccessDocumentMatter(
  user: MatterAccessUser,
  doc: { matterId: string }
): Promise<boolean> {
  return canAccessMatter(user, doc.matterId);
}

// ── Calendar dates ───────────────────────────────────────────────────────────
//
// A diary date points at one client, folder or document. Folder and document
// dates inherit that matter's access; a client-level date is visible when the
// user can reach any matter in that client. A live grant on the date itself is
// an explicit invitation to that one date and also opens its matter here, so
// an invited brief user can still work on the date they were invited to.
export interface CalendarEventAccessShape {
  id: string;
  clientId: string | null;
  folderId?: string | null;
  documentId?: string | null;
  folder?: { matterId?: string | null; matter?: { id: string } | null } | null;
  document?: { matterId?: string | null; matter?: { id: string } | null } | null;
}

async function matterIdForCalendarEvent(event: CalendarEventAccessShape): Promise<string | null> {
  const included = event.folder?.matterId ?? event.folder?.matter?.id
    ?? event.document?.matterId ?? event.document?.matter?.id;
  if (included) return included;
  if (event.folderId) {
    const folder = await db.folder.findUnique({ where: { id: event.folderId }, select: { matterId: true } });
    return folder?.matterId ?? null;
  }
  if (event.documentId) {
    const document = await db.document.findUnique({ where: { id: event.documentId }, select: { matterId: true } });
    return document?.matterId ?? null;
  }
  return null;
}

/** Client-level dates use the same grant/responsible-advocate reach as matters. */
export async function canAccessClientSpace(user: MatterAccessUser, clientId: string): Promise<boolean> {
  if (canSeeAllMatters(user.role)) return true;
  const visible = await visibleMatterIdsForUser(user);
  if (visible === null) return true;
  const clientMatters = await db.matter.findMany({
    where: { clientId },
    select: { id: true },
  });
  return clientMatters.some((matter) => visible.has(matter.id));
}

/**
 * Ids of the diary dates this user may open. Bulk form for the calendar list so
 * one request does not re-query grants for every row.
 */
export async function accessibleCalendarEventIds(
  user: MatterAccessUser,
  events: CalendarEventAccessShape[]
): Promise<Set<string>> {
  const allowed = new Set<string>();
  if (events.length === 0 || canSeeAllMatters(user.role)) {
    for (const event of events) allowed.add(event.id);
    return allowed;
  }

  const grants = await liveGrantsForUser(user.id);
  const grantedEvents = new Set(grants.map((grant) => grant.calendarEventId).filter((id): id is string => Boolean(id)));
  const visibleMatters = await visibleMatterIdsForUser(user);
  const accessibleMatters = visibleMatters ?? new Set<string>();
  const explicitClients = new Set(grants.map((grant) => grant.clientId).filter((id): id is string => Boolean(id)));

  if (accessibleMatters.size > 0) {
    const matterRows = await db.matter.findMany({
      where: { id: { in: [...accessibleMatters] } },
      select: { id: true, clientId: true },
    });
    for (const row of matterRows) explicitClients.add(row.clientId);
  }

  for (const event of events) {
    if (grantedEvents.has(event.id)) {
      allowed.add(event.id);
      continue;
    }
    const matterId = await matterIdForCalendarEvent(event);
    if (matterId && accessibleMatters.has(matterId)) {
      allowed.add(event.id);
      continue;
    }
    if (event.clientId && explicitClients.has(event.clientId)) {
      allowed.add(event.id);
    }
  }
  return allowed;
}

export async function canAccessCalendarEvent(
  user: MatterAccessUser,
  event: CalendarEventAccessShape
): Promise<boolean> {
  return (await accessibleCalendarEventIds(user, [event])).has(event.id);
}

/**
 * Fee-editing right. Management can edit any matter they can see. Below that
 * floor, only an internal user with a live EDIT_FEES grant on the matter (or
 * its client, folder or document) may change figures. Guests never edit fees.
 */
export async function canEditMatterFees(user: MatterAccessUser, matterId: string): Promise<boolean> {
  if (user.role === GUEST || user.isClient) return false;
  if (!(await canAccessMatter(user, matterId))) return false;
  if (canEditFeeCalculations(user.role)) return true;

  const matter = await db.matter.findUnique({
    where: { id: matterId },
    select: { clientId: true },
  });
  if (!matter) return false;

  const grants = (await liveGrantsForUser(user.id)).filter((g) => g.permission === MATTER_EDIT_PERMISSION);
  if (grants.some((g) => g.matterId === matterId || g.clientId === matter.clientId)) return true;

  const folderIds = grants.map((g) => g.folderId).filter((id): id is string => Boolean(id));
  const documentIds = grants.map((g) => g.documentId).filter((id): id is string => Boolean(id));
  if (folderIds.length > 0) {
    const folders = await db.folder.findMany({
      where: { id: { in: folderIds }, matterId },
      select: { id: true },
    });
    if (folders.length > 0) return true;
  }
  if (documentIds.length > 0) {
    const documents = await db.document.findMany({
      where: { id: { in: documentIds }, matterId },
      select: { id: true },
    });
    if (documents.length > 0) return true;
  }
  return false;
}

/** Route guard with one plain-language error for every fee API. */
export async function requireMatterRead(request: Request, matterId: string) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return { error: NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 }) };
  }
  const matter = await db.matter.findUnique({
    where: { id: matterId },
    include: { client: { select: { id: true, name: true } } },
  });
  if (!matter) {
    return { error: NextResponse.json({ error: 'Matter not found.' }, { status: 404 }) };
  }
  if (!(await canAccessMatter(user, matter.id))) {
    return {
      error: NextResponse.json(
        { error: 'You do not have access to this matter. Ask a manager to add you to the matter team.' },
        { status: 403 }
      ),
    };
  }
  return { user, matter };
}

export async function requireMatterFeeEdit(request: Request, matterId: string) {
  const access = await requireMatterRead(request, matterId);
  if (access.error) return access;
  if (!(await canEditMatterFees(access.user, matterId))) {
    return {
      error: NextResponse.json(
        {
          error: `You can view this matter but cannot change its fee figures. Your access level is ${humanRole(access.user.role)}.`,
        },
        { status: 403 }
      ),
    };
  }
  return access;
}
