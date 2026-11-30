// src/lib/recycle.ts — THE RECYCLE BIN's engine (Version 6.16).
// One honest model of deletion for the whole app:
//   recycle  = stamp rows (deletedAt + deletedBy + batchId) and ledger the
//              action as a RecycleBatch. Nothing is destroyed.
//   restore  = clear the stamps of a whole batch (a tree deleted together
//              comes back together), renaming on a name collision.
//   purge    = hard-delete the batch's rows for good. Ordinary batches wait
//              30 days; secure batches wait 60 days. Legal hold blocks it.
// The drive lists, the search and every slice read the SAME tree, so one
// `where: { deletedAt: null }` at the bootstrap is enough to hide the bin's
// contents from everywhere else.
import { PrismaClient, Prisma } from '@prisma/client';
import { OWNER } from '@/lib/acl';

export const RETENTION_DAYS = 30;
export const SECURE_RETENTION_DAYS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

type Db = PrismaClient | Prisma.TransactionClient;

export type PurgeBatchResult =
  | { ok: true; docs: number; folders: number; matters: number; clients: number; events: number }
  | { ok: false; reason: 'NOT_FOUND' | 'LEGAL_HOLD'; message: string };

export type SecureBatchResult =
  | { ok: true; batch: { id: string; kind: string; label: string; scheduledPurgeAt: Date | null }; message: string }
  | { ok: false; reason: 'NOT_FOUND' | 'LEGAL_HOLD' | 'ALREADY_SECURE'; message: string };

// A hold can also be put on a row that is ALREADY in the bin. Re-check the
// rows before either final-delete door opens so a late hold is never missed.
async function syncBatchLegalHold(db: Db, batchId: string): Promise<boolean> {
  const [heldDoc, heldFolder, heldClient, heldEvent] = await Promise.all([
    db.document.findFirst({ where: { batchId, legalHold: true }, select: { id: true } }),
    db.folder.findFirst({ where: { batchId, legalHold: true }, select: { id: true } }),
    db.client.findFirst({ where: { batchId, legalHold: true }, select: { id: true } }),
    db.calendarEvent.findFirst({ where: { batchId, legalHold: true }, select: { id: true } }),
  ]);
  const held = !!(heldDoc || heldFolder || heldClient || heldEvent);
  if (held) await db.recycleBatch.updateMany({ where: { id: batchId, legalHold: false }, data: { legalHold: true } });
  return held;
}

// "Purge was blocked" is a distinct audit story from "purged". One clear row
// per batch per day, refreshed in place if the bin is visited twice in a day.
async function auditLegalHoldBlock(db: Db, batch: { id: string; label: string }): Promise<void> {
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const detail = `Purge was blocked: "${batch.label}" (batch ${batch.id}) is on legal hold and was kept. Nothing was deleted. Legal hold blocks final deletion in the Recycle Bin and the Secure Bin.`;

  const existing = await db.auditEntry.findFirst({
    where: {
      action: 'PURGE_BLOCKED_LEGAL_HOLD',
      targetTitle: batch.label,
      createdAt: { gte: todayStart },
      detail: { contains: batch.id },
    },
    select: { id: true },
  });
  if (existing) {
    await db.auditEntry.update({ where: { id: existing.id }, data: { createdAt: new Date(), detail } });
    return;
  }
  await db.auditEntry.create({
    data: {
      actorName: 'Recycle Bin — legal hold',
      actorRole: OWNER,
      action: 'PURGE_BLOCKED_LEGAL_HOLD',
      targetTitle: batch.label,
      detail,
    },
  });
}

// Everything that hangs beneath a folder: the full subtree (the folder itself
// first), walking children level by level. A drop of 500 folders costs 500
// small queries once — deletion is rare, correctness is not.
export async function collectSubtree(db: Db, rootId: string): Promise<{ folderIds: string[] }> {
  const folderIds: string[] = [rootId];
  let frontier = [rootId];
  for (let guard = 0; guard < 64 && frontier.length > 0; guard += 1) {
    const children = await db.folder.findMany({
      where: { parentId: { in: frontier }, deletedAt: null },
      select: { id: true },
    });
    if (children.length === 0) break;
    folderIds.push(...children.map((c) => c.id));
    frontier = children.map((c) => c.id);
  }
  return { folderIds };
}

// STAMP one batch of rows. Called inside a transaction together with the
// RecycleBatch ledger row so a crash can never leave half a batch stamped.
// A legal hold on ANY row in the batch (or on the client card itself) is
// copied onto the batch, so both purge doors can refuse it later.
export async function stampRows(
  db: Db,
  params: {
    batchId: string;
    deletedBy: string;
    deletedAt: Date;
    folderIds: string[];
    docIds: string[];
    clientId?: string;
    eventIds?: string[];
    deletedById?: string | null;
  }
): Promise<void> {
  const { batchId, deletedBy, deletedAt, folderIds, docIds, clientId, eventIds = [], deletedById = null } = params;
  if (folderIds.length > 0) {
    await db.folder.updateMany({
      where: { id: { in: folderIds } },
      data: { deletedAt, deletedBy, batchId },
    });
  }
  if (docIds.length > 0) {
    await db.document.updateMany({
      where: { id: { in: docIds } },
      data: { deletedAt, deletedBy, batchId },
    });
  }
  if (eventIds.length > 0) {
    await db.calendarEvent.updateMany({
      where: { id: { in: eventIds } },
      data: { deletedAt, deletedBy, deletedById, batchId },
    });
  }

  let legalHold = false;
  if (folderIds.length > 0) {
    const held = await db.folder.findFirst({
      where: { id: { in: folderIds }, legalHold: true },
      select: { id: true },
    });
    if (held) legalHold = true;
  }
  if (docIds.length > 0) {
    const held = await db.document.findFirst({
      where: { id: { in: docIds }, legalHold: true },
      select: { id: true },
    });
    if (held) legalHold = true;
  }
  if (clientId) {
    const client = await db.client.findUnique({ where: { id: clientId }, select: { legalHold: true } });
    if (client?.legalHold) legalHold = true;
  }
  if (eventIds.length > 0) {
    const held = await db.calendarEvent.findFirst({
      where: { id: { in: eventIds }, legalHold: true },
      select: { id: true },
    });
    if (held) legalHold = true;
  }
  if (legalHold) {
    await db.recycleBatch.update({ where: { id: batchId }, data: { legalHold: true } });
  }
}

// RESTORE: clear the stamps of a whole batch. When a live sibling now wears
// the same name (someone re-created the folder meanwhile), the restored copy
// is renamed with a suffix instead of colliding — the creation rule only
// governs creation, but the drive should never show two identical siblings.
export async function restoreBatch(
  db: Db,
  batchId: string
): Promise<{ restoredFolders: number; restoredDocs: number; restoredClients: number; restoredEvents: number; renamed: number }> {
  const folders = await db.folder.findMany({
    where: { batchId, deletedAt: { not: null } },
    select: { id: true, name: true, parentId: true },
  });
  const docCount = await db.document.count({ where: { batchId, deletedAt: { not: null } } });
  // Version 6.18 — a CLIENT batch also carries the client card itself; it
  // returns to the wall together with everything inside it.
  const clientCount = await db.client.count({ where: { batchId, deletedAt: { not: null } } });
  // Calendar dates are binned as one batch: an actual date and the prep dates
  // linked to it come back together.
  const eventCount = await db.calendarEvent.count({ where: { batchId, deletedAt: { not: null } } });

  let renamed = 0;
  for (const folder of folders) {
    if (folder.parentId === null) continue; // matter-root level: siblings live across matters, duplicates allowed there
    const clash = await db.folder.findFirst({
      where: { parentId: folder.parentId, name: folder.name, deletedAt: null, id: { not: folder.id } },
      select: { id: true },
    });
    if (clash) {
      await db.folder.update({ where: { id: folder.id }, data: { name: `${folder.name} (restored)` } });
      renamed += 1;
    }
  }

  await db.folder.updateMany({ where: { batchId }, data: { deletedAt: null, deletedBy: null, batchId: null } });
  await db.document.updateMany({ where: { batchId }, data: { deletedAt: null, deletedBy: null, batchId: null } });
  await db.client.updateMany({ where: { batchId }, data: { deletedAt: null, deletedBy: null, batchId: null } });
  await db.calendarEvent.updateMany({
    where: { batchId },
    data: { deletedAt: null, deletedBy: null, deletedById: null, batchId: null },
  });
  return { restoredFolders: folders.length, restoredDocs: docCount, restoredClients: clientCount, restoredEvents: eventCount, renamed };
}

// FINAL DELETE, STEP 1: move an ordinary batch into the Secure Bin. Nothing is
// destroyed yet — the 60-day clock starts now and legal hold still wins.
export async function moveBatchToSecureBin(db: Db, batchId: string, reason: string): Promise<SecureBatchResult> {
  const batch = await db.recycleBatch.findUnique({ where: { id: batchId } });
  if (!batch) {
    return { ok: false, reason: 'NOT_FOUND', message: 'This batch is no longer in the bin.' };
  }
  if (batch.legalHold || (await syncBatchLegalHold(db, batchId))) {
    await auditLegalHoldBlock(db, batch);
    return {
      ok: false,
      reason: 'LEGAL_HOLD',
      message: `"${batch.label}" is on legal hold and cannot be moved to the Secure Bin. Lift the hold first.`,
    };
  }
  if (batch.secure) {
    return { ok: false, reason: 'ALREADY_SECURE', message: `"${batch.label}" is already in the Secure Bin.` };
  }

  const scheduledPurgeAt = new Date(Date.now() + SECURE_RETENTION_DAYS * DAY_MS);
  const updated = await db.recycleBatch.update({
    where: { id: batchId },
    data: { secure: true, secureReason: reason.trim() || 'Final delete requested from the Recycle Bin', scheduledPurgeAt },
  });
  return {
    ok: true,
    batch: { id: updated.id, kind: updated.kind, label: updated.label, scheduledPurgeAt: updated.scheduledPurgeAt },
    message: `"${updated.label}" moved to the Secure Bin for ${SECURE_RETENTION_DAYS} days. It can still be restored until then; after that it is permanently removed. A legal hold blocks removal.`,
  };
}

// PURGE: hard-delete the batch's rows, documents first, then the folders
// level by level from the leaves up (the self-relation wants no orphans).
// Grants and calendar dates cascade away with their rows — that is the
// schema doing the honest work of "gone for good". Legal hold refuses the
// whole operation and returns a message the route can show verbatim.
export async function purgeBatch(db: Db, batchId: string): Promise<PurgeBatchResult> {
  const batch = await db.recycleBatch.findUnique({
    where: { id: batchId },
    select: { id: true, label: true, legalHold: true },
  });
  if (!batch) {
    return { ok: false, reason: 'NOT_FOUND', message: 'This batch is no longer in the bin.' };
  }
  if (batch.legalHold || (await syncBatchLegalHold(db, batchId))) {
    await auditLegalHoldBlock(db, batch);
    return {
      ok: false,
      reason: 'LEGAL_HOLD',
      message: `"${batch.label}" is on legal hold and cannot be permanently deleted. Lift the hold first.`,
    };
  }

  // Count and remove the diary dates before their source document/folder
  // cascades can take them silently — the audit below must say how many dates
  // went, not just how many files.
  const eventCount = await db.calendarEvent.count({ where: { batchId } });
  if (eventCount > 0) await db.calendarEvent.deleteMany({ where: { batchId } });

  const docs = await db.document.deleteMany({ where: { batchId } });
  let folders = 0;
  for (let guard = 0; guard < 64; guard += 1) {
    const gone = await db.folder.deleteMany({
      where: { batchId, children: { none: { batchId } } },
    });
    folders += gone.count;
    if (gone.count === 0) break;
  }
  // Version 6.18 — a CLIENT batch ends with the client card itself: its
  // matters first (their folders and documents are already gone), then the
  // client row. Calendar events cascade away with the client (the relation
  // is onDelete: Cascade) — that is the schema doing the honest work.
  let matters = 0;
  let clients = 0;
  const client = await db.client.findFirst({ where: { batchId }, select: { id: true } });
  if (client) {
    const goneMatters = await db.matter.deleteMany({ where: { clientId: client.id } });
    matters = goneMatters.count;
    await db.client.delete({ where: { id: client.id } });
    clients = 1;
  }
  await db.recycleBatch.deleteMany({ where: { id: batchId } });
  return { ok: true, docs: docs.count, folders, matters, clients, events: eventCount };
}

// THE RETENTION RULES: 30 days for ordinary batches, 60 days for secure
// batches. A legal hold is never purged; it gets one clear audit row a day
// saying the purge was blocked. Returns what it did so callers (the bin route,
// the cron script) can audit and report honestly.
export async function purgeExpiredBatches(
  db: Db
): Promise<{ batches: number; docs: number; folders: number; blocked: number }> {
  const now = Date.now();
  const all = await db.recycleBatch.findMany();
  let batches = 0;
  let docs = 0;
  let folders = 0;
  let blocked = 0;

  for (const batch of all) {
    const dueAt = batch.secure
      ? batch.scheduledPurgeAt?.getTime() ?? batch.deletedAt.getTime() + SECURE_RETENTION_DAYS * DAY_MS
      : batch.deletedAt.getTime() + RETENTION_DAYS * DAY_MS;
    if (dueAt > now) continue;

    if (batch.legalHold || (await syncBatchLegalHold(db, batch.id))) {
      await auditLegalHoldBlock(db, batch);
      blocked += 1;
      continue;
    }

    const result = await purgeBatch(db, batch.id);
    if (!result.ok) {
      if (result.reason === 'LEGAL_HOLD') blocked += 1;
      continue;
    }
    batches += 1;
    docs += result.docs;
    folders += result.folders;

    const shape = `${result.folders} folder${result.folders === 1 ? '' : 's'}, ${result.docs} document${result.docs === 1 ? '' : 's'}${result.matters > 0 ? `, ${result.matters} matter${result.matters === 1 ? '' : 's'} and the client card` : ''}${result.events > 0 ? ` and ${result.events} calendar date${result.events === 1 ? '' : 's'}` : ''}`;
    await db.auditEntry.create({
      data: {
        actorName: batch.secure ? 'Secure Bin — 60-day rule' : 'Recycle Bin — 30-day rule',
        actorRole: OWNER,
        action: batch.secure ? 'PURGED_SECURE_BATCH' : 'PURGED_' + batch.kind,
        targetTitle: batch.label,
        detail: batch.secure
          ? `Automatically removed ${shape} after ${SECURE_RETENTION_DAYS} days in the Secure Bin.`
          : `Automatically removed ${shape} after ${RETENTION_DAYS} days in the bin (recycled ${batch.deletedAt.toISOString().slice(0, 10)}).`,
      },
    });
  }
  return { batches, docs, folders, blocked };
}
