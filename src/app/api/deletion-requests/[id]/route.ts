// PATCH /api/deletion-requests/[id] — owner says yes or no (Version 4).
// Body: { action: 'approve' | 'reject' }.
//   approve -> the target account is DELETED (their grants cascade with it),
//              the request is marked APPROVED, the audit records
//              DELETION_APPROVED, and the requesting manager is notified.
//   reject  -> the request is marked REJECTED, the audit records
//              DELETION_REJECTED, and the requesting manager is notified.
// The target is also notified on reject (their account stays; they should
// know the storm passed). Last-manager safety was already checked when the
// request was filed, but it is RE-checked at approval time — the roster may
// have changed while the request sat in the inbox.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { ADMIN, canApproveDeletions } from '@/lib/acl';
import { getUserFromRequest } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  if (!canApproveDeletions(user.role)) {
    return NextResponse.json({ error: 'Only owners and the administrator can approve or reject deletion requests.' }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const action = body?.action === 'approve' ? 'approve' : body?.action === 'reject' ? 'reject' : null;
  if (!action) {
    return NextResponse.json({ error: 'Send action: "approve" or "reject".' }, { status: 400 });
  }

  const deletionRequest = await db.deletionRequest.findUnique({ where: { id } });
  if (!deletionRequest) return NextResponse.json({ error: 'Deletion request not found.' }, { status: 404 });
  if (deletionRequest.status !== 'PENDING') {
    return NextResponse.json({ error: `This request was already ${deletionRequest.status.toLowerCase()}.` }, { status: 409 });
  }

  const target = await db.user.findUnique({ where: { id: deletionRequest.targetId } });

  if (action === 'approve') {
    if (!target) {
      // The account vanished (own deletion, another approval) — just close it.
      await db.deletionRequest.update({
        where: { id },
        data: { status: 'APPROVED', resolvedBy: user.name, resolvedAt: new Date() },
      });
      return NextResponse.json({ ok: true });
    }

    // The supreme account is permanent from inside the app on every path,
    // including a legacy approval row that somehow names it.
    if (target.role === ADMIN) {
      return NextResponse.json({ error: 'The administrator account cannot be deleted from the app.' }, { status: 403 });
    }

    if (target.role >= 4) {
      const remaining = await db.user.count({ where: { role: { gte: 4 }, id: { not: target.id } } });
      if (remaining === 0) {
        return NextResponse.json(
          { error: 'Cannot approve: this firm needs at least one manager or owner. Promote someone first.' },
          { status: 409 }
        );
      }
    }

    // Orphan transfer (v6.17), the same rule the direct owner/admin delete
    // path applies: a marked document must never lose its only key when the
    // marker's account is removed. Re-point every mark held by the target at
    // the approver before the row disappears.
    const transferred = await db.document.updateMany({
      where: { confidentialById: target.id },
      data: { confidentialById: user.id, aiOptInById: null, aiOptInAt: null },
    });

    // Order matters: mark the request APPROVED FIRST — deleting the account
    // cascades this row away (the target relation deletes with the user), so
    // the resolved history for approvals lives in the audit log instead.
    await db.deletionRequest.update({
      where: { id },
      data: { status: 'APPROVED', resolvedBy: user.name, resolvedAt: new Date() },
    });
    await db.user.delete({ where: { id: target.id } });
    await writeAudit(user.name, user.role, 'DELETION_APPROVED', deletionRequest.targetName, `Account approved for deletion (requested by ${deletionRequest.requestedBy})`);
    if (transferred.count > 0) {
      await writeAudit(
        user.name,
        user.role,
        'CONFIDENTIAL_TRANSFERRED',
        deletionRequest.targetName,
        `${transferred.count} confidential document(s) marked by ${deletionRequest.targetName} transferred to ${user.name} — the marks keep a living key`
      );
    }
    await notifyRequester(deletionRequest.requestedBy, deletionRequest.targetName, user.name, true);
    return NextResponse.json({ ok: true });
  }

  // Reject: nothing is deleted; everyone learns the answer.
  await db.deletionRequest.update({
    where: { id },
    data: { status: 'REJECTED', resolvedBy: user.name, resolvedAt: new Date() },
  });
  await writeAudit(user.name, user.role, 'DELETION_REJECTED', deletionRequest.targetName, `Deletion request rejected (requested by ${deletionRequest.requestedBy})`);
  await notifyRequester(deletionRequest.requestedBy, deletionRequest.targetName, user.name, false);
  if (target) {
    await db.notification.create({
      data: {
        userId: target.id,
        type: 'DELETION_RESOLVED',
        message: `A deletion request for your account was rejected by ${user.name}. Your account is unchanged.`,
      },
    });
  }
  return NextResponse.json({ ok: true });
}

// The requester is addressed by NAME (they may have left the firm by the time
// the request is resolved). Find them by name; no match, no notification —
// the audit row still tells the story.
async function notifyRequester(requestedByName: string, targetName: string, resolvedByName: string, approved: boolean) {
  const requester = await db.user.findFirst({ where: { name: requestedByName } });
  if (!requester) return;
  await db.notification.create({
    data: {
      userId: requester.id,
      type: 'DELETION_RESOLVED',
      message: approved
        ? `Your deletion request for ${targetName} was APPROVED by ${resolvedByName}. The account has been removed.`
        : `Your deletion request for ${targetName} was REJECTED by ${resolvedByName}. The account stays.`,
    },
  });
}
