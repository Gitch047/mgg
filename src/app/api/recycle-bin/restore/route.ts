// POST /api/recycle-bin/restore — put a batch back (Version 6.16).
// Body { batchId }. Managers/owners/admin may restore any batch, including the
// Secure Bin. A normal user may restore only their own binned diary date while
// it is still in the ordinary Recycle Bin; the Owner/Admin review stays with
// the approval desk and final deletion stays with Owner/Admin only.
// The whole batch returns at once: a folder tree deleted together comes back
// together, and a date comes back with any prep dates binned beside it.
// Audited as RESTORED_* or RESTORED_SECURE_BATCH.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canDeleteDocument } from '@/lib/acl';
import { getUserFromRequest } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import { restoreBatch } from '@/lib/recycle';
import { closeCalendarDeletionReview, notifyCalendarDeletionDecision } from '@/lib/calendar-deletion';

export async function POST(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  const body = await request.json().catch(() => null);
  const batchId = typeof body?.batchId === 'string' ? body.batchId : null;
  if (!batchId) return NextResponse.json({ error: 'batchId is required' }, { status: 400 });

  const batch = await db.recycleBatch.findUnique({ where: { id: batchId } });
  if (!batch) return NextResponse.json({ error: 'This batch is no longer in the Recycle Bin.' }, { status: 404 });

  // Version 6.41 — the Secure Bin has no Restore button. Once a final delete
  // has been requested, the batch stays for its 60-day audit window and is
  // never quietly brought back to the live drive.
  if (batch.secure) {
    return NextResponse.json(
      { error: 'A Secure Bin batch cannot be restored. It stays until its 60-day retention ends.' },
      { status: 403 }
    );
  }

  const canSeeAll = canDeleteDocument(user.role);
  const isOwnWaitingDate =
    batch.kind === 'CALENDAR_EVENT' &&
    batch.deletedById === user.id &&
    !batch.secure &&
    !batch.hiddenFromDeleter;
  if (!canSeeAll && !isOwnWaitingDate) {
    return NextResponse.json({ error: 'You may restore only a diary date you moved to your own Recycle Bin.' }, { status: 403 });
  }

  const result = await db.$transaction(async (tx) => {
    const restored = await restoreBatch(tx, batchId);
    await tx.recycleBatch.delete({ where: { id: batchId } });
    if (batch.kind === 'CALENDAR_EVENT') {
      await closeCalendarDeletionReview(tx, batchId, 'RESTORED', user.name);
    }
    return restored;
  });

  const action = batch.secure
    ? 'RESTORED_SECURE_BATCH'
    : batch.kind === 'CALENDAR_EVENT'
      ? 'RESTORED_CALENDAR_EVENT'
      : batch.kind === 'DOCUMENT'
        ? 'RESTORED_DOCUMENT'
        : batch.kind === 'CLIENT'
          ? 'RESTORED_CLIENT_FOLDER'
          : 'RESTORED_FOLDER';
  const source = batch.secure ? 'the Secure Bin' : 'the Recycle Bin';
  const detail = batch.kind === 'CALENDAR_EVENT'
    ? `Restored from ${source} (${result.restoredEvents} calendar date${result.restoredEvents === 1 ? '' : 's'}${result.renamed > 0 ? `; ${result.renamed} renamed on a name clash` : ''}). The Owner/Admin review is closed.`
    : `Restored from ${source} (${result.restoredFolders} folder${result.restoredFolders === 1 ? '' : 's'}, ${result.restoredDocs} document${result.restoredDocs === 1 ? '' : 's'}${result.restoredClients > 0 ? ', and the client card' : ''}${result.renamed > 0 ? `; ${result.renamed} renamed on a name clash` : ''})`;
  await writeAudit(user.name, user.role, action, batch.label, detail);
  if (batch.kind === 'CALENDAR_EVENT') {
    await notifyCalendarDeletionDecision({
      label: batch.label,
      decision: 'RESTORED',
      actorId: user.id,
      actorName: user.name,
      deletedById: batch.deletedById,
    });
  }
  return NextResponse.json({
    ok: true,
    message: batch.kind === 'CALENDAR_EVENT'
      ? `"${batch.label}" restored to the calendar from ${source}.`
      : `"${batch.label}" restored to the drive from ${source}.`,
    renamed: result.renamed,
  });
}
