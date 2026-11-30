// Calendar dates are deleted in two steps. This file owns the small pieces
// shared by the delete route, the approval desk and the Recycle Bin routes:
// close the review item once a decision is made, keep the deleting user's bin
// in step, and ring both the deleting user and the Owner/Admin seats.
import { PrismaClient, Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { notifyUser } from '@/lib/notify';

type Db = PrismaClient | Prisma.TransactionClient;

export type CalendarDeletionDecision = 'RESTORED' | 'MOVED_TO_SECURE_BIN' | 'PURGED';

export async function closeCalendarDeletionReview(
  dbClient: Db,
  batchId: string,
  decision: CalendarDeletionDecision,
  resolvedBy: string
): Promise<number> {
  const result = await dbClient.contentDeletionRequest.updateMany({
    where: { batchId, targetType: 'CALENDAR_EVENT', status: 'PENDING' },
    data: { status: decision === 'RESTORED' ? 'REJECTED' : 'APPROVED', resolvedBy, resolvedAt: new Date() },
  });
  return result.count;
}

// The item stays in the firm's oversight bin and, when finally deleted, in the
// Secure Bin. It stops appearing as an actionable row in the bin of the person
// who pressed delete — that is the "sync the user's bin" promise.
export async function hideCalendarBatchFromDeleter(dbClient: Db, batchId: string): Promise<void> {
  await dbClient.recycleBatch.updateMany({ where: { id: batchId }, data: { hiddenFromDeleter: true } });
}

export async function notifyCalendarDeletionDecision(params: {
  label: string;
  decision: CalendarDeletionDecision;
  actorId: string;
  actorName: string;
  deletedById: string | null;
}): Promise<void> {
  const { label, decision, actorId, actorName, deletedById } = params;

  const outcome =
    decision === 'RESTORED'
      ? 'was restored to the calendar'
      : decision === 'MOVED_TO_SECURE_BIN'
        ? 'was approved for permanent deletion and moved to the Secure Bin for 60 days'
        : 'was permanently removed from the Secure Bin';

  if (deletedById && deletedById !== actorId) {
    await notifyUser(deletedById, `The date "${label}" you moved to the Recycle Bin ${outcome}.`, 'CALENDAR_DELETE_RESOLVED');
  }

  // Other Owners/Admins hear the decision; the actor and the deleting user
  // already have their own rows, so neither gets a duplicate.
  const excluded = new Set([actorId, deletedById ?? '']);
  const leaders = await db.user.findMany({ where: { role: { gte: 5 } }, select: { id: true } });
  const recipients = leaders.filter((leader) => !excluded.has(leader.id));
  if (recipients.length > 0) {
    await db.notification.createMany({
      data: recipients.map((leader) => ({
        userId: leader.id,
        type: 'CALENDAR_DELETE_RESOLVED',
        message: `The binned date "${label}" ${outcome} by ${actorName}.`,
      })),
    });
  }
}
