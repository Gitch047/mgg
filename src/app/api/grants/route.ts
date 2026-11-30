// POST /api/grants — share a resource with an existing account.
// Gate: canManageAccess(user.role) — managers and owners. Sharing IS access
// management, so it rides the same floor as the access panel.
//
// Rules the server enforces (the UI only offers; the server decides):
//   1. The grantee must be an existing user — ANY role since Version 6.2.
//      For a GUEST the grant OPENS THE DRIVE (they see only what is shared).
//      For a STAFF member below manager the grant's one power is opening a
//      single CONFIDENTIAL document — normal documents they already see.
//   2. Exactly ONE resource: calendarEventId / clientId / matterId / folderId /
//      documentId. The old folder-or-document bodies still work; resourceType
//      is optional and, when sent, must agree with the id.
//   3. The resource must exist and not be recycled. Marked documents keep the
//      marker-only wall: a manager who cannot see one cannot share it either.
//   4. No duplicate: the same account cannot hold two shares of one resource.
//   5. permission (VIEW | COMMENT | ADD_MATERIAL) and expiresAt are accepted
//      so the invite UI can reuse this door for ordinary shares. No expiry
//      means "until revoked".
// Every share lands in the audit trail: ACCESS_GRANTED (the detail names the
// grantee and their role).
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canManageAccess, canSeeMarkedDocument, GUEST, ROLE_NAMES } from '@/lib/acl';
import { getUserFromRequest } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import {
  isGrantPermission,
  isInviteResourceType,
  parseGrantExpiry,
  type GrantPermission,
  type InviteResourceType,
} from '@/lib/guest-access';

const FIELD_TO_TYPE: Record<string, InviteResourceType> = {
  calendarEventId: 'CALENDAR_EVENT',
  clientId: 'CLIENT',
  matterId: 'MATTER',
  folderId: 'FOLDER',
  documentId: 'DOCUMENT',
};

function resourceKey(type: InviteResourceType, resourceId: string) {
  switch (type) {
    case 'CALENDAR_EVENT': return { calendarEventId: resourceId };
    case 'CLIENT': return { clientId: resourceId };
    case 'MATTER': return { matterId: resourceId };
    case 'FOLDER': return { folderId: resourceId };
    case 'DOCUMENT': return { documentId: resourceId };
  }
}

async function resolveResource(
  type: InviteResourceType,
  id: string,
  actor: { id: string; role: number }
): Promise<{ title: string; note: string } | null> {
  if (type === 'CALENDAR_EVENT') {
    const event = await db.calendarEvent.findUnique({
      where: { id, deletedAt: null },
      include: {
        client: { select: { name: true, deletedAt: true } },
        folder: { include: { matter: { include: { client: { select: { deletedAt: true } } } } } },
        document: true,
      },
    });
    if (!event) return null;
    if (event.client?.deletedAt || event.folder?.deletedAt || event.folder?.matter.client.deletedAt) return null;
    if (event.document && (event.document.deletedAt || !canSeeMarkedDocument(actor.role, actor.id, event.document))) return null;
    return { title: event.title, note: 'calendar date' };
  }

  if (type === 'CLIENT') {
    const client = await db.client.findUnique({ where: { id }, select: { name: true, deletedAt: true } });
    if (!client || client.deletedAt) return null;
    return { title: client.name, note: 'client folder — everything inside it' };
  }

  if (type === 'MATTER') {
    const matter = await db.matter.findUnique({ where: { id }, include: { client: { select: { deletedAt: true } } } });
    if (!matter || matter.client.deletedAt) return null;
    return { title: `${matter.reference} — ${matter.name}`, note: 'matter' };
  }

  if (type === 'FOLDER') {
    const folder = await db.folder.findUnique({
      where: { id },
      include: { matter: { include: { client: { select: { deletedAt: true } } } } },
    });
    if (!folder || folder.deletedAt || folder.matter.client.deletedAt) return null;
    return { title: folder.name, note: 'folder includes everything filed inside it' };
  }

  const doc = await db.document.findUnique({ where: { id } });
  if (!doc || doc.deletedAt) return null;
  // v6.36 — the marker-only wall also covers shares: a manager who cannot
  // see a marked document must not even learn its title from this route.
  if (!canSeeMarkedDocument(actor.role, actor.id, doc)) return null;
  if (doc.folderId) {
    const folder = await db.folder.findUnique({ where: { id: doc.folderId }, select: { deletedAt: true } });
    if (folder?.deletedAt) return null;
  }
  return {
    title: doc.isConfidential ? '[confidential document]' : doc.title,
    note: doc.isConfidential ? 'single confidential document' : 'single document',
  };
}

export async function POST(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  if (!canManageAccess(user.role)) {
    return NextResponse.json(
      { error: 'Only managers and owners can share folders and documents.' },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const granteeId = typeof body?.userId === 'string' ? body.userId : null;
  const ids = {
    calendarEventId: typeof body?.calendarEventId === 'string' && body.calendarEventId.length > 0 ? body.calendarEventId : null,
    clientId: typeof body?.clientId === 'string' && body.clientId.length > 0 ? body.clientId : null,
    matterId: typeof body?.matterId === 'string' && body.matterId.length > 0 ? body.matterId : null,
    folderId: typeof body?.folderId === 'string' && body.folderId.length > 0 ? body.folderId : null,
    documentId: typeof body?.documentId === 'string' && body.documentId.length > 0 ? body.documentId : null,
  };

  if (!granteeId) return NextResponse.json({ error: 'userId is required' }, { status: 400 });

  // Rule 2: exactly one resource — a share points at ONE thing. Old callers
  // that send only folderId or documentId keep working; new ones may send any
  // of the five fields, including via resourceType.
  const sentFields = Object.entries(ids).filter(([, value]) => value !== null);
  if (sentFields.length !== 1) {
    return NextResponse.json(
      { error: 'Share exactly one thing: send one of calendarEventId, clientId, matterId, folderId or documentId — never more, never none.' },
      { status: 400 }
    );
  }
  const [sentField, sentId] = sentFields[0] as [string, string];
  const inferredType = FIELD_TO_TYPE[sentField];
  let resourceType: InviteResourceType = inferredType;
  if (body?.resourceType !== undefined && body?.resourceType !== null) {
    if (!isInviteResourceType(body.resourceType) || FIELD_TO_TYPE[sentField] !== body.resourceType) {
      return NextResponse.json(
        { error: 'resourceType must match the single resource id you sent.' },
        { status: 400 }
      );
    }
    resourceType = body.resourceType;
  }

  let permission: GrantPermission = 'VIEW';
  if (body?.permission !== undefined && body?.permission !== null) {
    if (!isGrantPermission(body.permission)) {
      return NextResponse.json({ error: 'permission must be VIEW, COMMENT, ADD_MATERIAL or EDIT_FEES.' }, { status: 400 });
    }
    permission = body.permission;
  }

  let expiresAt: Date | null;
  try {
    expiresAt = parseGrantExpiry(body?.expiresAt);
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Enter a valid expiry date.' }, { status: 400 });
  }

  const message = typeof body?.message === 'string' ? body.message.trim().slice(0, 1000) : '';

  // Rule 1: any existing account (Version 6.2 opened this up from guests
  // only). A folder share for a staff member is allowed but changes nothing
  // today; the confidential document share is the power they were missing.
  const grantee = await db.user.findUnique({ where: { id: granteeId } });
  if (!grantee) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  // Version 6.40 — fee editing is an internal matter-team permission. It is
  // never given to an outside guest account or an existing client contact.
  if (permission === 'EDIT_FEES' && (grantee.role === GUEST || grantee.isClient)) {
    return NextResponse.json(
      { error: 'Fee figures cannot be given to an outside brief user. Choose an internal account.' },
      { status: 400 }
    );
  }
  if (permission === 'EDIT_FEES' && resourceType === 'CALENDAR_EVENT') {
    return NextResponse.json({ error: 'Fee editing is granted on a matter, client, folder or document — not one date.' }, { status: 400 });
  }

  const target = await resolveResource(resourceType, sentId, user);
  if (!target) return NextResponse.json({ error: 'Resource not found' }, { status: 404 });

  // Rule 4: no duplicate shares.
  const key = resourceKey(resourceType, sentId);
  const existing = await db.resourceGrant.findFirst({ where: { userId: granteeId, ...key } });
  if (existing) {
    return NextResponse.json({ error: `${grantee.name} already has access to ${target.title}.` }, { status: 409 });
  }

  const grant = await db.resourceGrant.create({
    data: {
      userId: granteeId,
      ...key,
      permission,
      expiresAt,
      invitedBy: user.name,
      grantedBy: user.name,
    },
  });

  const expiryNote = expiresAt ? ` · expires ${expiresAt.toISOString()}` : '';
  await writeAudit(
    user.name,
    user.role,
    'ACCESS_GRANTED',
    target.title,
    `Shared with ${grantee.name} (${ROLE_NAMES[grantee.role]}) — ${target.note}${permission !== 'VIEW' ? ` · ${permission}` : ''}${expiryNote}${message ? ` · "${message}"` : ''}`
  );

  return NextResponse.json({ grant }, { status: 201 });
}
