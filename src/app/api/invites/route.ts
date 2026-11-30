// POST /api/invites — outside-brief invitations.
//
// A manager or owner invites an email address to ONE resource (calendar date,
// client, matter, folder or document) with an explicit permission and optional
// expiry. If the address has no account yet, an expiring GUEST account is
// created with NO password — they are a brief holder, not a staff member and
// not a personal-calendar owner. The grant is the whole door; revoking or
// expiry closes it. Every invite is audited and rings the invited person's
// bell plus the management floor.
import { NextResponse } from 'next/server';
import type { InviteToken, ResourceGrant } from '@prisma/client';
import { db } from '@/lib/db';
import { canManageAccess, canSeeMarkedDocument, GUEST, ROLE_NAMES } from '@/lib/acl';
import { getUserFromRequest } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import { notifyActor, notifyManagement } from '@/lib/notify';
import { defaultInviteTokenExpiry, hashInviteToken, newInviteToken } from '@/lib/invite-token';
import {
  isGrantPermission,
  isInviteResourceType,
  parseGrantExpiry,
  type GrantPermission,
  type InviteResourceType,
} from '@/lib/guest-access';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const TYPE_LABELS: Record<InviteResourceType, string> = {
  CALENDAR_EVENT: 'calendar date',
  CLIENT: 'client folder',
  MATTER: 'matter',
  FOLDER: 'folder',
  DOCUMENT: 'document',
};

const PERMISSION_LABELS: Record<GrantPermission, string> = {
  VIEW: 'view only',
  COMMENT: 'comment',
  ADD_MATERIAL: 'add brief material',
  // Outside brief users never receive this permission. The label exists so
  // an old row can still be described honestly; the route below rejects it.
  EDIT_FEES: 'edit fee figures',
};

// resolveResource already describes a confidential document instead of
// naming it. Strip the decorative quotes around a normal document title so
// the label reads like a sentence; the confidential wording stays untouched.
function safeResourceLabel(context: string): string {
  return context.replace(/^"(.+)"$/, '$1');
}

// Exactly one foreign key, chosen from the validated resourceType. The same
// helper builds the duplicate check and the INSERT, so the two can never drift.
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
): Promise<{ title: string; context: string } | null> {
  if (type === 'CALENDAR_EVENT') {
    const event = await db.calendarEvent.findUnique({
      where: { id, deletedAt: null },
      include: {
        client: { select: { id: true, name: true, deletedAt: true } },
        folder: { include: { matter: { include: { client: { select: { name: true, deletedAt: true } } } } } },
        document: true,
      },
    });
    if (!event) return null;
    if (event.client?.deletedAt) return null;
    if (event.folder?.deletedAt || event.folder?.matter.client.deletedAt) return null;
    if (event.document && (event.document.deletedAt || !canSeeMarkedDocument(actor.role, actor.id, event.document))) return null;
    const context = event.client?.name ?? event.folder?.matter.client.name ?? 'the calendar';
    return { title: event.title, context: `${context} · ${event.title}` };
  }

  if (type === 'CLIENT') {
    const client = await db.client.findUnique({ where: { id }, select: { name: true, deletedAt: true } });
    if (!client || client.deletedAt) return null;
    return { title: client.name, context: `${client.name} (client folder)` };
  }

  if (type === 'MATTER') {
    const matter = await db.matter.findUnique({ where: { id }, include: { client: { select: { name: true, deletedAt: true } } } });
    if (!matter || matter.client.deletedAt) return null;
    return {
      title: `${matter.client.name} — ${matter.reference} (${matter.name})`,
      context: `${matter.client.name} · ${matter.reference}`,
    };
  }

  if (type === 'FOLDER') {
    const folder = await db.folder.findUnique({
      where: { id },
      include: { matter: { include: { client: { select: { name: true, deletedAt: true } } } } },
    });
    if (!folder || folder.deletedAt || folder.matter.client.deletedAt) return null;
    return {
      title: `${folder.name} in ${folder.matter.reference} — ${folder.matter.client.name}`,
      context: `${folder.matter.client.name} · ${folder.matter.reference} · ${folder.name}`,
    };
  }

  const doc = await db.document.findUnique({ where: { id } });
  if (!doc || doc.deletedAt) return null;
  // Marker-only wall: a manager who cannot see a marked document must not
  // learn its title (or invite anyone to it) through this route.
  if (!canSeeMarkedDocument(actor.role, actor.id, doc)) return null;
  if (doc.folderId) {
    const folder = await db.folder.findUnique({ where: { id: doc.folderId }, select: { deletedAt: true } });
    if (folder?.deletedAt) return null;
  }
  const auditTitle = doc.isConfidential ? '[confidential document]' : doc.title;
  return { title: auditTitle, context: doc.isConfidential ? 'a confidential document' : `"${doc.title}"` };
}

export async function POST(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (!canManageAccess(user.role)) {
    return NextResponse.json(
      { error: `Only managers and owners can invite outside users. Your access level is ${ROLE_NAMES[user.role] ?? 'GUEST'}.` },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!EMAIL_PATTERN.test(email)) {
    return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });
  }

  const resourceType = body?.resourceType;
  if (!isInviteResourceType(resourceType)) {
    return NextResponse.json(
      { error: 'Choose one resource: calendar event, client, matter, folder or document.' },
      { status: 400 }
    );
  }
  const resourceId = typeof body?.resourceId === 'string' ? body.resourceId.trim() : '';
  if (!resourceId) {
    return NextResponse.json({ error: 'Choose the resource to share.' }, { status: 400 });
  }

  const permission = isGrantPermission(body?.permission) ? body.permission : null;
  if (!permission) {
    return NextResponse.json({ error: 'Choose a permission: VIEW, COMMENT or ADD_MATERIAL.' }, { status: 400 });
  }
  // Version 6.40 — an outside brief account is never a fee editor. Fee edits
  // belong to the responsible advocate, managers and explicitly granted
  // INTERNAL team members. This rejection happens before any account or grant
  // is created, so a rejected invite leaves nothing behind.
  if (permission === 'EDIT_FEES') {
    return NextResponse.json(
      { error: 'Fee figures cannot be given to an outside brief user. Share with an internal account instead.' },
      { status: 400 }
    );
  }

  let expiresAt: Date | null;
  try {
    expiresAt = parseGrantExpiry(body?.expiresAt);
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Enter a valid expiry date.' }, { status: 400 });
  }

  const message = typeof body?.message === 'string' ? body.message.trim().slice(0, 1000) : '';
  if (typeof body?.message === 'string' && body.message.trim().length > 1000) {
    return NextResponse.json({ error: 'Keep the message under 1000 characters.' }, { status: 400 });
  }

  const target = await resolveResource(resourceType, resourceId, user);
  if (!target) {
    return NextResponse.json({ error: `${TYPE_LABELS[resourceType]} not found or no longer accessible.` }, { status: 404 });
  }

  let grantee = await db.user.findUnique({ where: { email } });
  const guestCreated = !grantee;
  if (!grantee) {
    // No password on purpose: this is an expiring brief account, not a staff
    // login. Name falls back to the email so the share list stays readable.
    grantee = await db.user.create({
      data: {
        email,
        name: email.split('@')[0] || email,
        role: GUEST,
        isClient: true,
      },
    });
  }

  const key = resourceKey(resourceType, resourceId);
  const existing = await db.resourceGrant.findFirst({ where: { userId: grantee.id, ...key } });
  if (existing) {
    return NextResponse.json(
      { error: `${grantee.name} already has access to ${target.context}. Revoke that share first.` },
      { status: 409 }
    );
  }

  // The share and its one-use claim link are written together. If the token
  // insert fails the grant rolls back, so nobody is left with access but no
  // usable link to claim the guest account.
  const rawInviteToken = newInviteToken();
  let created: { grant: ResourceGrant; inviteToken: InviteToken } | null = null;
  try {
    created = await db.$transaction(async (tx) => {
      const newGrant = await tx.resourceGrant.create({
        data: {
          userId: grantee.id,
          ...key,
          permission,
          expiresAt,
          invitedBy: user.name,
          grantedBy: user.name,
        },
      });
      const newInviteToken = await tx.inviteToken.create({
        data: {
          tokenHash: hashInviteToken(rawInviteToken),
          userId: grantee.id,
          grantId: newGrant.id,
          email: grantee.email,
          resourceType,
          resourceId,
          resourceLabel: safeResourceLabel(target.context),
          permission,
          invitedBy: user.name,
          message: message || null,
          expiresAt: defaultInviteTokenExpiry(expiresAt),
        },
      });
      return { grant: newGrant, inviteToken: newInviteToken };
    });
  } catch {
    return NextResponse.json(
      { error: 'The invitation could not be created with a usable claim link. No access was shared — please try again.' },
      { status: 500 }
    );
  }
  if (!created) {
    return NextResponse.json({ error: 'The invitation could not be created with a usable claim link. No access was shared — please try again.' }, { status: 500 });
  }
  const { grant, inviteToken } = created;

  const expiryNote = expiresAt ? ` · expires ${expiresAt.toISOString()}` : '';
  await writeAudit(
    user.name,
    user.role,
    'OUTSIDE_USER_INVITED',
    target.title,
    `${grantee.email} invited to ${TYPE_LABELS[resourceType]} with ${PERMISSION_LABELS[permission]}${expiryNote}${message ? ` · "${message}"` : ''}`
  );

  // The invited person hears their own door opening; management hears who
  // opened it. The actor gets a "You …" row so the action leaves a bell trace.
  await db.notification.create({
    data: {
      userId: grantee.id,
      type: 'OUTSIDE_USER_INVITED',
      message: `You have been invited to ${target.context} — ${PERMISSION_LABELS[permission]}.${expiryNote ? ` Access expires ${expiresAt!.toISOString().slice(0, 10)}.` : ''}${message ? ` Message: ${message}` : ''}`,
    },
  });
  await notifyManagement(
    `${user.name} invited ${grantee.email} to ${target.context} — ${PERMISSION_LABELS[permission]}${expiryNote}.`,
    'OUTSIDE_USER_INVITED',
    user.id
  );
  await notifyActor(user.id, `You invited ${grantee.email} to ${target.context}.`, 'OUTSIDE_USER_INVITED');

  return NextResponse.json(
    {
      grant: {
        id: grant.id,
        userId: grantee.id,
        permission: grant.permission,
        expiresAt: grant.expiresAt?.toISOString() ?? null,
        invitedBy: grant.invitedBy,
        grantedBy: grant.grantedBy,
        createdAt: grant.createdAt.toISOString(),
      },
      guestCreated,
      user: { id: grantee.id, name: grantee.name, email: grantee.email, role: grantee.role, isClient: grantee.isClient },
      invitedBy: user.name,
      resourceType,
      resourceId,
      // The raw token appears ONLY here, in the link the manager copies.
      invitePath: `/?invite=${rawInviteToken}`,
      inviteExpiresAt: inviteToken.expiresAt.toISOString(),
    },
    { status: 201 }
  );
}
