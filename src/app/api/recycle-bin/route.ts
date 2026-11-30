// /api/recycle-bin — the Recycle Bin's front door (Version 6.16).
//   GET  -> everyone signed in. Managers/owners/admin see the firm's whole
//           bin; every other user sees only the diary dates THEY moved there,
//           and only until an Owner/Admin has reviewed the delete. The
//           retention rules run on a manager's visit: 30 days for ordinary
//           batches, 60 days for secure ones, never for legal hold.
//   POST -> manager/owner. Recycles a MAIN PARENT FOLDER — a client folder —
//           body { clientId }. Every folder and every document across the
//           client's matters is stamped into ONE batch (labelled with the
//           client's name) so the whole drive folder comes back as one
//           piece. Version 6.18 — the client CARD rides the same batch: it
//           is stamped in the same transaction, so it leaves the wall with
//           its contents, is restored with them, and is purged with them.
//           The client's case-file REGISTER data (its name, industry) is
//           preserved in the batch until the 30-day purge removes it for
//           good — this is the drive tree, not the firm register.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canDeleteDocument, canPermanentlyDelete } from '@/lib/acl';
import { getUserFromRequest } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import { collectSubtree, stampRows, purgeExpiredBatches, RETENTION_DAYS, SECURE_RETENTION_DAYS } from '@/lib/recycle';

export async function GET(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  const canSeeAll = canDeleteDocument(user.role);
  // Version 6.41 — the Secure Bin is an Owner/Admin section. A Manager may see
  // the ordinary 30-day bin, but not the 60-day final-deletion queue.
  const canSeeSecure = canPermanentlyDelete(user.role);
  if (canSeeAll) {
    // Both retention rules, enforced at every manager visit (belt and braces
    // with the cron). A normal user cannot trigger a firm-wide purge.
    await purgeExpiredBatches(db);
  }

  // Once an Owner/Admin decides, the deleting user's bin row stops offering
  // Restore. The batch itself stays in the firm's view for oversight.
  const where = canSeeAll
    ? {
        AND: [
          {
            OR: [
              { deletedById: null },
              { deletedById: { not: user.id } },
              { hiddenFromDeleter: false },
            ],
          },
          ...(canSeeSecure ? [] : [{ secure: false }]),
        ],
      }
    : { kind: 'CALENDAR_EVENT', deletedById: user.id, hiddenFromDeleter: false, secure: false };
  const batches = await db.recycleBatch.findMany({ where, orderBy: { deletedAt: 'desc' } });
  const now = Date.now();
  return NextResponse.json({
    retentionDays: RETENTION_DAYS,
    secureRetentionDays: SECURE_RETENTION_DAYS,
    batches: batches.map((b) => {
      const retentionDays = b.secure ? SECURE_RETENTION_DAYS : RETENTION_DAYS;
      const dueAt = b.secure
        ? b.scheduledPurgeAt?.getTime() ?? b.deletedAt.getTime() + SECURE_RETENTION_DAYS * 86400000
        : b.deletedAt.getTime() + RETENTION_DAYS * 86400000;
      return {
        id: b.id,
        kind: b.kind,
        label: b.label,
        context: b.context,
        deletedByName: b.deletedByName,
        deletedAt: b.deletedAt.toISOString(),
        docCount: b.docCount,
        folderCount: b.folderCount,
        eventCount: b.eventCount,
        daysLeft: Math.max(0, Math.ceil((dueAt - now) / 86400000)),
        retentionDays,
        secure: b.secure,
        secureReason: b.secureReason,
        legalHold: b.legalHold,
        scheduledPurgeAt: b.scheduledPurgeAt?.toISOString() ?? null,
      };
    }),
  });
}

export async function POST(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (!canDeleteDocument(user.role)) {
    return NextResponse.json({ error: 'Only managers and owners can delete client folders.' }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const clientId = typeof body?.clientId === 'string' ? body.clientId : null;
  if (!clientId) return NextResponse.json({ error: 'clientId is required' }, { status: 400 });

  const client = await db.client.findUnique({
    where: { id: clientId },
    include: { matters: { select: { id: true, reference: true, name: true } } },
  });
  if (!client) return NextResponse.json({ error: 'Client folder not found' }, { status: 404 });

  // Collect every folder (all matters, the whole forest) and every document
  // (including those filed at a matter root) into ONE batch.
  const folderIds: string[] = [];
  for (const matter of client.matters) {
    for (const root of await db.folder.findMany({
      where: { matterId: matter.id, parentId: null, deletedAt: null },
      select: { id: true },
    })) {
      folderIds.push(...(await collectSubtree(db, root.id)).folderIds);
    }
  }
  const docIds = (
    await db.document.findMany({
      where: { matterId: { in: client.matters.map((m) => m.id) }, deletedAt: null },
      select: { id: true },
    })
  ).map((d) => d.id);

  if (folderIds.length === 0 && docIds.length === 0) {
    return NextResponse.json({ error: `"${client.name}" has nothing to delete — the client folder is empty.` }, { status: 409 });
  }

  const deletedAt = new Date();
  const batch = await db.recycleBatch.create({
    data: {
      kind: 'CLIENT',
      label: client.name,
      context: client.matters.length > 0 ? `Client folder — ${client.matters.map((m) => m.reference).join(', ')}` : 'Client folder',
      deletedByName: user.name,
      deletedAt,
      folderCount: folderIds.length,
      docCount: docIds.length,
    },
  });
  await db.$transaction(async (tx) => {
    await stampRows(tx, { batchId: batch.id, deletedBy: user.name, deletedAt, folderIds, docIds, clientId: client.id });
    // Version 6.18 — the client card goes to the bin WITH its contents, in
    // the same transaction: a crash can never leave a half-deleted client
    // folder (contents binned, card still on the wall).
    await tx.client.update({
      where: { id: client.id },
      data: { deletedAt, deletedBy: user.name, batchId: batch.id },
    });
  });

  await writeAudit(
    user.name,
    user.role,
    'RECYCLED_CLIENT_FOLDER',
    client.name,
    `Moved the whole client folder to the Recycle Bin (${folderIds.length} folder${folderIds.length === 1 ? '' : 's'}, ${docIds.length} document${docIds.length === 1 ? '' : 's'}) — the card leaves the wall too, restorable for ${RETENTION_DAYS} days`
  );
  return NextResponse.json({
    ok: true,
    message: `"${client.name}" moved to the Recycle Bin — restorable for ${RETENTION_DAYS} days.`,
  });
}
