// PATCH /api/content-deletion-requests/[id] — the owner says yes or no to a
// manager's request to delete a document or folder (Version 6.5; the account
// twin of this flow lives at /api/deletion-requests/[id]).
//   VERSION 6.16 — the Recycle Bin retired this flow for NEW requests (a
//   delete click now moves content straight to the bin). Legacy PENDING rows
//   still resolve here, and approve now means MOVE TO THE BIN (soft delete,
//   30-day rule) instead of a hard delete — the empty-folder re-check is
//   gone, the folder's whole subtree travels.
//   reject  -> nothing is deleted; the request is marked REJECTED, audited,
//              and the manager is notified.
// If the target already vanished (an owner deleted it directly meanwhile),
// the request closes as APPROVED with a note — there is nothing left to do.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canApproveDeletions } from '@/lib/acl';
import { getUserFromRequest } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import { stampRows, restoreBatch, moveBatchToSecureBin, RETENTION_DAYS } from '@/lib/recycle';
import { hideCalendarBatchFromDeleter, notifyCalendarDeletionDecision } from '@/lib/calendar-deletion';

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

  const deletionRequest = await db.contentDeletionRequest.findUnique({ where: { id } });
  if (!deletionRequest) return NextResponse.json({ error: 'Deletion request not found.' }, { status: 404 });
  if (deletionRequest.status !== 'PENDING') {
    return NextResponse.json({ error: `This request was already ${deletionRequest.status.toLowerCase()}.` }, { status: 409 });
  }

  // A binned calendar date is already in the Recycle Bin. Here "reject" means
  // give it back; "approve" means the Owner/Admin has looked at it and allows
  // permanent deletion to begin in the Secure Bin. Both choices end the
  // deleting user's ability to restore it from their own bin.
  if (deletionRequest.targetType === 'CALENDAR_EVENT') {
    const batchId = deletionRequest.batchId;
    if (!batchId) {
      return NextResponse.json({ error: 'This calendar review has no linked Recycle Bin batch.' }, { status: 409 });
    }
    const batch = await db.recycleBatch.findUnique({ where: { id: batchId } });
    if (!batch || batch.kind !== 'CALENDAR_EVENT') {
      await db.contentDeletionRequest.update({
        where: { id },
        data: { status: action === 'approve' ? 'APPROVED' : 'REJECTED', resolvedBy: user.name, resolvedAt: new Date() },
      });
      await writeAudit(user.name, user.role, 'CALENDAR_DELETE_REVIEW_CLOSED', deletionRequest.targetTitle, 'The binned date was already gone when the review was decided');
      return NextResponse.json({ ok: true });
    }

    if (action === 'reject') {
      await db.$transaction(async (tx) => {
        await restoreBatch(tx, batchId);
        await tx.recycleBatch.delete({ where: { id: batchId } });
        await tx.contentDeletionRequest.update({
          where: { id },
          data: { status: 'REJECTED', resolvedBy: user.name, resolvedAt: new Date() },
        });
      });
      await writeAudit(
        user.name,
        user.role,
        'CALENDAR_DELETE_RESTORE_APPROVED',
        deletionRequest.targetTitle,
        `Owner/Admin reviewed the deletion and restored the date (${batch.eventCount} calendar date${batch.eventCount === 1 ? '' : 's'}). The deleting user's bin is closed.`
      );
      await notifyCalendarDeletionDecision({
        label: batch.label,
        decision: 'RESTORED',
        actorId: user.id,
        actorName: user.name,
        deletedById: batch.deletedById,
      });
      return NextResponse.json({ ok: true });
    }

    const moved = await moveBatchToSecureBin(db, batchId, 'Owner/Admin approved permanent deletion after reviewing the binned date');
    if (!moved.ok) {
      return NextResponse.json({ ok: false, reason: moved.reason, error: moved.message }, { status: 409 });
    }
    await hideCalendarBatchFromDeleter(db, batchId);
    await db.contentDeletionRequest.update({
      where: { id },
      data: { status: 'APPROVED', resolvedBy: user.name, resolvedAt: new Date() },
    });
    await writeAudit(
      user.name,
      user.role,
      'CALENDAR_DELETE_APPROVED',
      deletionRequest.targetTitle,
      `Owner/Admin reviewed and approved permanent deletion. The date moved to the Secure Bin for 60 days; legal hold still blocks removal. The deleting user's bin is closed.`
    );
    await notifyCalendarDeletionDecision({
      label: batch.label,
      decision: 'MOVED_TO_SECURE_BIN',
      actorId: user.id,
      actorName: user.name,
      deletedById: batch.deletedById,
    });
    return NextResponse.json({ ok: true });
  }

  const describe = (approved: boolean) =>
    approved
      ? `Your deletion request for ${deletionRequest.targetType.toLowerCase()} "${deletionRequest.targetTitle}" was APPROVED by ${user.name}. It has been moved to the Recycle Bin.`
      : `Your deletion request for ${deletionRequest.targetType.toLowerCase()} "${deletionRequest.targetTitle}" was REJECTED by ${user.name}. It stays.`;

  // Reject first — the simple branch: nothing is deleted, everyone learns.
  if (action === 'reject') {
    await db.contentDeletionRequest.update({
      where: { id },
      data: { status: 'REJECTED', resolvedBy: user.name, resolvedAt: new Date() },
    });
    await writeAudit(user.name, user.role, 'CONTENT_DELETE_REJECTED', deletionRequest.targetTitle, `${deletionRequest.targetType} deletion requested by ${deletionRequest.requestedBy} was rejected`);
    await notifyRequester(deletionRequest.requestedById, describe(false));
    return NextResponse.json({ ok: true });
  }

  // Approve. Look the target up fresh — the drive may have moved on.
  if (deletionRequest.targetType === 'DOCUMENT') {
    const doc = await db.document.findUnique({ where: { id: deletionRequest.targetId } });
    if (!doc) {
      // Gone already — close the request; the audit row tells the story.
      await db.contentDeletionRequest.update({
        where: { id },
        data: { status: 'APPROVED', resolvedBy: user.name, resolvedAt: new Date() },
      });
      await writeAudit(user.name, user.role, 'CONTENT_DELETE_APPROVED', deletionRequest.targetTitle, 'Target was already gone when approved');
      return NextResponse.json({ ok: true });
    }
    // Version 6.16 — approval now means MOVE TO THE BIN (soft delete). A
    // target already recycled by a direct delete closes with a note.
    if (doc.deletedAt) {
      await db.contentDeletionRequest.update({
        where: { id },
        data: { status: 'APPROVED', resolvedBy: user.name, resolvedAt: new Date() },
      });
      await writeAudit(user.name, user.role, 'CONTENT_DELETE_APPROVED', deletionRequest.targetTitle, 'Target was already in the Recycle Bin when approved');
      await notifyRequester(deletionRequest.requestedById, describe(true));
      return NextResponse.json({ ok: true });
    }
    const docDeletedAt = new Date();
    const docBatch = await db.recycleBatch.create({
      data: {
        kind: 'DOCUMENT',
        label: doc.title,
        context: deletionRequest.context,
        deletedByName: user.name,
        deletedAt: docDeletedAt,
        docCount: 1,
        folderCount: 0,
      },
    });
    await db.$transaction(async (tx) => {
      await stampRows(tx, { batchId: docBatch.id, deletedBy: user.name, deletedAt: docDeletedAt, folderIds: [], docIds: [doc.id] });
    });
    await db.contentDeletionRequest.update({
      where: { id },
      data: { status: 'APPROVED', resolvedBy: user.name, resolvedAt: new Date() },
    });
    await writeAudit(user.name, user.role, 'CONTENT_DELETE_APPROVED', deletionRequest.targetTitle, `${deletionRequest.targetType} deletion requested by ${deletionRequest.requestedBy} was approved and moved to the Recycle Bin (${RETENTION_DAYS}-day rule)`);
    await notifyRequester(deletionRequest.requestedById, describe(true));
    return NextResponse.json({ ok: true });
  }

  // FOLDER approve: Version 6.16 — the empty-folder rule is gone with the
  // Recycle Bin: the folder's whole subtree moves to the bin on approval.
  const folder = await db.folder.findUnique({
    where: { id: deletionRequest.targetId },
    include: { matter: { select: { reference: true, name: true } } },
  });
  if (!folder) {
    await db.contentDeletionRequest.update({
      where: { id },
      data: { status: 'APPROVED', resolvedBy: user.name, resolvedAt: new Date() },
    });
    await writeAudit(user.name, user.role, 'CONTENT_DELETE_APPROVED', deletionRequest.targetTitle, 'Target was already gone when approved');
    return NextResponse.json({ ok: true });
  }
  if (folder.deletedAt) {
    await db.contentDeletionRequest.update({
      where: { id },
      data: { status: 'APPROVED', resolvedBy: user.name, resolvedAt: new Date() },
    });
    await writeAudit(user.name, user.role, 'CONTENT_DELETE_APPROVED', deletionRequest.targetTitle, 'Target was already in the Recycle Bin when approved');
    await notifyRequester(deletionRequest.requestedById, describe(true));
    return NextResponse.json({ ok: true });
  }
  const { collectSubtree } = await import('@/lib/recycle');
  const { folderIds } = await collectSubtree(db, folder.id);
  const docIds = (
    await db.document.findMany({ where: { folderId: { in: folderIds }, deletedAt: null }, select: { id: true } })
  ).map((d) => d.id);
  const folderDeletedAt = new Date();
  const folderBatch = await db.recycleBatch.create({
    data: {
      kind: 'FOLDER',
      label: folder.name,
      context: deletionRequest.context ?? `${folder.matter.reference} — ${folder.matter.name}`,
      deletedByName: user.name,
      deletedAt: folderDeletedAt,
      folderCount: folderIds.length,
      docCount: docIds.length,
    },
  });
  await db.$transaction(async (tx) => {
    await stampRows(tx, { batchId: folderBatch.id, deletedBy: user.name, deletedAt: folderDeletedAt, folderIds, docIds });
  });
  await db.contentDeletionRequest.update({
    where: { id },
    data: { status: 'APPROVED', resolvedBy: user.name, resolvedAt: new Date() },
  });
  await writeAudit(user.name, user.role, 'CONTENT_DELETE_APPROVED', deletionRequest.targetTitle, `${deletionRequest.targetType} deletion requested by ${deletionRequest.requestedBy} was approved and moved to the Recycle Bin (${RETENTION_DAYS}-day rule)`);
  await notifyRequester(deletionRequest.requestedById, describe(true));
  return NextResponse.json({ ok: true });
}

// The requester is found by ID (names can collide; ids cannot). If the
// manager left the firm and their account was deleted, there is nowhere to
// deliver the row — the audit log still tells the story.
async function notifyRequester(requesterId: string, message: string): Promise<void> {
  await db.notification.create({
    data: { userId: requesterId, type: 'DELETION_RESOLVED', message },
  });
}
