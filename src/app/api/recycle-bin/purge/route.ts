// POST /api/recycle-bin/purge — Owner/Admin only.
// Body { batchId }. An ordinary batch is MOVED TO THE SECURE BIN here: it waits
// 60 more days before it is gone for good. A batch already in the Secure Bin
// is purged for good. Legal hold blocks both steps and returns a clear message.
// Audited as MOVED_TO_SECURE_BIN or PURGED_*.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { ADMIN, OWNER } from '@/lib/acl';
import { getUserFromRequest } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import { moveBatchToSecureBin, purgeBatch } from '@/lib/recycle';
import { closeCalendarDeletionReview, hideCalendarBatchFromDeleter, notifyCalendarDeletionDecision } from '@/lib/calendar-deletion';

export async function POST(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  // Exact roles, not a floor: a Manager may restore and recycle, but final
  // deletion and the Secure Bin are Owner/Admin decisions only.
  if (user.role !== OWNER && user.role !== ADMIN) {
    return NextResponse.json({ error: 'Only the Owner and Admin can delete permanently or use the Secure Bin.' }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const batchId = typeof body?.batchId === 'string' ? body.batchId : null;
  if (!batchId) return NextResponse.json({ error: 'batchId is required' }, { status: 400 });

  const batch = await db.recycleBatch.findUnique({ where: { id: batchId } });
  if (!batch) return NextResponse.json({ error: 'This batch is no longer in the bin.' }, { status: 404 });

  if (!batch.secure) {
    const moved = await moveBatchToSecureBin(db, batchId, 'Final delete requested from the Recycle Bin');
    if (!moved.ok) {
      return NextResponse.json({ ok: false, reason: moved.reason, error: moved.message }, { status: 409 });
    }
    if (batch.kind === 'CALENDAR_EVENT') {
      await hideCalendarBatchFromDeleter(db, batchId);
      await closeCalendarDeletionReview(db, batchId, 'MOVED_TO_SECURE_BIN', user.name);
    }
    await writeAudit(
      user.name,
      user.role,
      'MOVED_TO_SECURE_BIN',
      batch.label,
      batch.kind === 'CALENDAR_EVENT'
        ? 'Owner/Admin approved permanent deletion of this diary date. It waits here 60 days unless restored or blocked by legal hold; the deleting user\'s bin is now closed.'
        : 'Moved here by the Owner/Admin final-delete action — permanent removal waits 60 days unless restored or blocked by legal hold'
    );
    if (batch.kind === 'CALENDAR_EVENT') {
      await notifyCalendarDeletionDecision({
        label: batch.label,
        decision: 'MOVED_TO_SECURE_BIN',
        actorId: user.id,
        actorName: user.name,
        deletedById: batch.deletedById,
      });
    }
    return NextResponse.json({ ok: true, message: moved.message });
  }

  // Version 6.41 — the 60-day Secure Bin wait is real, not just a label.
  // An Owner cannot short-cut it: the automatic purge runs when the clock ends.
  const dueAt = batch.scheduledPurgeAt?.getTime() ?? batch.deletedAt.getTime() + 60 * 24 * 60 * 60 * 1000;
  if (Date.now() < dueAt) {
    return NextResponse.json(
      {
        ok: false,
        reason: 'SECURE_RETENTION',
        error: `"${batch.label}" stays in the Secure Bin until ${new Date(dueAt).toISOString().slice(0, 10)} (60 days). It is removed automatically when that time ends. A legal hold keeps it longer.`,
      },
      { status: 409 }
    );
  }

  const result = await purgeBatch(db, batchId);
  if (!result.ok) {
    return NextResponse.json({ ok: false, reason: result.reason, error: result.message }, { status: 409 });
  }
  if (batch.kind === 'CALENDAR_EVENT') {
    await hideCalendarBatchFromDeleter(db, batchId);
    await closeCalendarDeletionReview(db, batchId, 'PURGED', user.name);
  }
  const action = 'PURGED_SECURE_BATCH';
  const detail = batch.kind === 'CALENDAR_EVENT'
    ? `Permanently removed ${result.events} calendar date${result.events === 1 ? '' : 's'} from the Secure Bin after Owner/Admin approval`
    : `Permanently removed ${result.folders} folder${result.folders === 1 ? '' : 's'} and ${result.docs} document${result.docs === 1 ? '' : 's'}${result.matters > 0 ? `, ${result.matters} matter${result.matters === 1 ? '' : 's'} and the client card` : ''} from the Secure Bin`;
  await writeAudit(user.name, user.role, action, batch.label, detail);
  if (batch.kind === 'CALENDAR_EVENT') {
    await notifyCalendarDeletionDecision({
      label: batch.label,
      decision: 'PURGED',
      actorId: user.id,
      actorName: user.name,
      deletedById: batch.deletedById,
    });
  }
  return NextResponse.json({ ok: true, message: `"${batch.label}" permanently deleted from the Secure Bin.` });
}
