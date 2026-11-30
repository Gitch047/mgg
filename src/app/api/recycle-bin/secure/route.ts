// POST /api/recycle-bin/secure — Owner/Admin only.
// Body { batchId, reason }. Moves an ordinary batch into the 60-day Secure Bin
// and stamps why. The browser session cookie is the only identity a client
// needs; the server decides the actor here. Legal hold cannot be bypassed.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { ADMIN, OWNER } from '@/lib/acl';
import { getUserFromRequest } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import { moveBatchToSecureBin } from '@/lib/recycle';
import { closeCalendarDeletionReview, hideCalendarBatchFromDeleter, notifyCalendarDeletionDecision } from '@/lib/calendar-deletion';

export async function POST(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (user.role !== OWNER && user.role !== ADMIN) {
    return NextResponse.json({ error: 'Only the Owner and Admin can move records to the Secure Bin.' }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const batchId = typeof body?.batchId === 'string' ? body.batchId : null;
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
  if (!batchId) return NextResponse.json({ error: 'batchId is required' }, { status: 400 });
  if (!reason) return NextResponse.json({ error: 'Give a short reason for the Secure Bin — it goes in the audit trail.' }, { status: 400 });

  const batch = await db.recycleBatch.findUnique({ where: { id: batchId } });
  if (!batch) return NextResponse.json({ error: 'This batch is no longer in the bin.' }, { status: 404 });

  const moved = await moveBatchToSecureBin(db, batchId, reason);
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
    moved.batch.label,
    `Moved to the Secure Bin for 60 days. Reason: ${reason}. It can still be restored until then; legal hold blocks final deletion.${batch.kind === 'CALENDAR_EVENT' ? " The deleting user's bin is now closed." : ''}`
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
