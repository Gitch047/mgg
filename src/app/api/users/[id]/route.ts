// /api/users/[id] — change a role (PATCH) or remove an account (DELETE).
//
// PATCH — Version 4 role GOVERNANCE, extended for the ADMIN in 6.17:
//   - canManageAccess: managers and above run the access panel;
//   - canManageUserRole: a manager may only touch levels 1-3, an owner levels
//     1-5 — touching the ADMIN is an ADMIN-only decision;
//   - canAssignRole: same floors for ASSIGNING — appointing an admin is
//     admin-only, appointing a manager/owner is owner+admin territory;
//   - self-change is closed: nobody edits their own role here;
//   - last-manager guard: the firm must keep at least one level-4+ account,
//     so demoting the last manager or owner is refused with 409.
//   The target is notified (ROLE_CHANGED) — the Version 5 bell.
//
// DELETE — the Version 4 approval flow + the 6.17 safeguards:
//   - the ADMIN account can never be deleted from the app (recovery lives on
//     the server, deliberately outside every web path);
//   - an OWNER or the ADMIN deletes directly (subject to the last-manager
//     guard) — and a Version 6.17 ORPHAN TRANSFER first re-points every
//     confidential document the target marked at the deleting owner, so a
//     marked document can never lose its only key;
//   - a MANAGER cannot delete outright: the request is recorded as a PENDING
//     DeletionRequest and answered 202 Accepted; every owner and the admin is
//     notified (DELETION_REQUESTED) and the Approvals tab shows the inbox.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canManageAccess, canManageUserRole, canAssignRole, canApproveDeletions, ROLE_NAMES, MANAGER, ADMIN } from '@/lib/acl';
import { getUserFromRequest } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import { notifyLeaders } from '@/lib/notify';

// v6.36 — never serialise a password hash (scrypt salt + digest) back to the
// browser, even on the harmless "no change" branch. The access panel only
// needs these fields.
const SAFE_USER = {
  id: true,
  name: true,
  email: true,
  role: true,
  isClient: true,
  createdAt: true,
} as const;

// The firm always keeps at least one manager-or-owner. When the TARGET sits
// at level 4 or 5 and would be demoted/deleted, count the remaining 4/5s;
// zero means "refuse" — otherwise nobody could run the access panel.
async function lastManagerGuard(targetId: string, targetRole: number): Promise<boolean> {
  if (targetRole < MANAGER) return true;
  const remaining = await db.user.count({
    where: { role: { gte: MANAGER }, id: { not: targetId } },
  });
  return remaining > 0;
}

async function notify(userId: string, type: string, message: string) {
  await db.notification.create({ data: { userId, type, message } });
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const requester = await getUserFromRequest(request);
  if (!requester) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  if (!canManageAccess(requester.role)) {
    return NextResponse.json({ error: 'Only managers and owners can change access levels.' }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const role = typeof body?.role === 'number' ? Math.trunc(body.role) : NaN;
  if (!Number.isInteger(role) || role < 1 || role > 6) {
    return NextResponse.json({ error: 'Choose a valid access level between Guest and Admin.' }, { status: 400 });
  }

  const target = await db.user.findUnique({ where: { id }, select: SAFE_USER });
  if (!target) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  if (requester.id === target.id) {
    return NextResponse.json({ error: 'You cannot change your own access level — ask another manager or owner.' }, { status: 400 });
  }

  // Version 4 governance (6.17 edition): the doors close on a manager; the
  // ADMIN seat answers only to another admin.
  if (!canManageUserRole(requester.role, target.role)) {
    return NextResponse.json(
      { error: target.role === ADMIN ? 'Only an administrator can change the administrator account.' : 'Only an owner can change the access level of a manager or owner.' },
      { status: 403 }
    );
  }
  if (!canAssignRole(requester.role, role)) {
    return NextResponse.json(
      { error: role === ADMIN ? 'Only an administrator can appoint another administrator.' : 'Only an owner can appoint a manager or owner.' },
      { status: 403 }
    );
  }

  if (role !== target.role && !(await lastManagerGuard(target.id, target.role))) {
    return NextResponse.json({ error: 'This firm needs at least one manager or owner. Promote someone else first.' }, { status: 409 });
  }

  if (role === target.role) {
    return NextResponse.json({ user: target });
  }

  const updated = await db.user.update({ where: { id }, data: { role }, select: SAFE_USER });

  await writeAudit(requester.name, requester.role, 'ROLE_CHANGED', updated.name, `${updated.name} is now ${ROLE_NAMES[updated.role]}`);
  await notify(updated.id, 'ROLE_CHANGED', `Your access level is now ${ROLE_NAMES[updated.role]} — changed by ${requester.name}.`);

  return NextResponse.json({ user: updated });
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const requester = await getUserFromRequest(request);
  if (!requester) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  if (!canManageAccess(requester.role)) {
    return NextResponse.json({ error: 'Only managers and owners can request account deletion.' }, { status: 403 });
  }

  const target = await db.user.findUnique({ where: { id }, select: SAFE_USER });
  if (!target) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  // v6.36 — the same rank governance that guards role changes also guards
  // deletion requests: a manager must not be able to file one against an owner.
  if (!canManageUserRole(requester.role, target.role)) {
    return NextResponse.json({ error: 'You cannot request deletion of an account at or above your access level.' }, { status: 403 });
  }

  // Version 6.17 — the admin account is permanent from the app's point of
  // view: no manager, owner or code path deletes it. Recovery (if ever
  // needed) is the server-side reset script, deliberately outside the web.
  if (target.role === ADMIN) {
    return NextResponse.json({ error: 'The administrator account cannot be deleted from the app.' }, { status: 403 });
  }

  if (requester.id === target.id) {
    return NextResponse.json({ error: 'You cannot delete your own account — ask another manager or owner.' }, { status: 400 });
  }

  if (!(await lastManagerGuard(target.id, target.role))) {
    return NextResponse.json({ error: 'This firm needs at least one manager or owner. Promote someone else first.' }, { status: 409 });
  }

  // OWNER path: direct deletion, audited — with the Version 6.17 orphan
  // transfer first: every confidential document the target marked is
  // re-pointed at the deleting owner, so the mark always keeps a living key.
  if (canApproveDeletions(requester.role)) {
    const transferred = await db.document.updateMany({
      where: { confidentialById: target.id },
      data: { confidentialById: requester.id, aiOptInById: null, aiOptInAt: null },
    });
    await db.user.delete({ where: { id } });
    await writeAudit(requester.name, requester.role, 'DELETED_USER', target.name, `Account ${target.email} deleted by ${ROLE_NAMES[requester.role].toLowerCase()}`);
    if (transferred.count > 0) {
      await writeAudit(
        requester.name,
        requester.role,
        'CONFIDENTIAL_TRANSFERRED',
        target.name,
        `${transferred.count} confidential document(s) marked by ${target.name} transferred to ${requester.name} — the marks keep a living key`
      );
    }
    return NextResponse.json({ ok: true });
  }

  // MANAGER path: record the request (202 Accepted) and wake every approver —
  // the owners AND the admin, the same audience canApproveDeletions opens the
  // inbox to. A notification to owners only would leave the admin blind to a
  // request they are allowed to answer.
  const request_ = await db.deletionRequest.create({
    data: { targetId: target.id, targetName: target.name, requestedBy: requester.name },
  });
  await writeAudit(requester.name, requester.role, 'DELETION_REQUESTED', target.name, `Manager requested deletion of ${target.email} — waiting for owner/admin approval`);
  await notifyLeaders(
    `${requester.name} asked to delete the account of ${target.name}. Approve or reject in Approvals.`,
    'DELETION_REQUESTED'
  );

  return NextResponse.json({ deletionRequest: request_ }, { status: 202 });
}
