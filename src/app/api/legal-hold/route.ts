// /api/legal-hold — audited compliance holds (Version 6.41).
// GET/POST/PATCH Owner and Admin only. A hold blocks the Secure Bin and final
// deletion, but an ordinary delete into the Recycle Bin is still allowed so the
// record stays visible and recoverable. Nothing here hides a record from audit.
import { NextResponse } from 'next/server';
import type { PrismaClient, Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { canManageLegalHold } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';

type Db = PrismaClient | Prisma.TransactionClient;
const TARGET_TYPES = ['CLIENT', 'MATTER', 'FOLDER', 'DOCUMENT', 'CALENDAR_EVENT', 'RECYCLE_BATCH'] as const;
type TargetType = (typeof TARGET_TYPES)[number];

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

async function requireComplianceSeat(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return { error: NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 }) };
  }
  if (!canManageLegalHold(user.role)) {
    return {
      error: NextResponse.json(
        { error: `Only an Owner or Admin can place or lift a legal hold. Your access level is ${humanRole(user.role)}.` },
        { status: 403 }
      ),
    };
  }
  return { user };
}

async function targetLabel(targetType: TargetType, targetId: string): Promise<string | null> {
  if (targetType === 'CLIENT') return (await db.client.findUnique({ where: { id: targetId }, select: { name: true } }))?.name ?? null;
  if (targetType === 'MATTER') {
    const row = await db.matter.findUnique({ where: { id: targetId }, select: { name: true, reference: true } });
    return row ? `${row.reference} — ${row.name}` : null;
  }
  if (targetType === 'FOLDER') return (await db.folder.findUnique({ where: { id: targetId }, select: { name: true } }))?.name ?? null;
  if (targetType === 'DOCUMENT') return (await db.document.findUnique({ where: { id: targetId }, select: { title: true } }))?.title ?? null;
  if (targetType === 'RECYCLE_BATCH') return (await db.recycleBatch.findUnique({ where: { id: targetId }, select: { label: true } }))?.label ?? null;
  return (await db.calendarEvent.findUnique({ where: { id: targetId }, select: { title: true } }))?.title ?? null;
}

async function setTargetHold(tx: Db, targetType: TargetType, targetId: string, held: boolean): Promise<void> {
  if (targetType === 'CLIENT') await tx.client.update({ where: { id: targetId }, data: { legalHold: held } });
  else if (targetType === 'MATTER') await tx.matter.update({ where: { id: targetId }, data: { legalHold: held } });
  else if (targetType === 'FOLDER') await tx.folder.update({ where: { id: targetId }, data: { legalHold: held } });
  else if (targetType === 'DOCUMENT') await tx.document.update({ where: { id: targetId }, data: { legalHold: held } });
  else if (targetType === 'RECYCLE_BATCH') await tx.recycleBatch.update({ where: { id: targetId }, data: { legalHold: held } });
  else await tx.calendarEvent.update({ where: { id: targetId }, data: { legalHold: held } });
}

async function batchStillHeld(tx: Db, batchId: string): Promise<boolean> {
  const [doc, folder, client, event] = await Promise.all([
    tx.document.findFirst({ where: { batchId, legalHold: true }, select: { id: true } }),
    tx.folder.findFirst({ where: { batchId, legalHold: true }, select: { id: true } }),
    tx.client.findFirst({ where: { batchId, legalHold: true }, select: { id: true } }),
    tx.calendarEvent.findFirst({ where: { batchId, legalHold: true }, select: { id: true } }),
  ]);
  return !!(doc || folder || client || event);
}

export async function GET(request: Request) {
  const auth = await requireComplianceSeat(request);
  if (auth.error) return auth.error;
  const holds = await db.legalHold.findMany({ orderBy: [{ active: 'desc' }, { placedAt: 'desc' }], take: 200 });
  return NextResponse.json({ holds });
}

export async function POST(request: Request) {
  const auth = await requireComplianceSeat(request);
  if (auth.error) return auth.error;
  const user = auth.user;
  const body = await request.json().catch(() => null);
  const targetType = TARGET_TYPES.find((value) => value === body?.targetType);
  const targetId = text(body?.targetId);
  const reason = text(body?.reason);
  const batchId = text(body?.batchId);

  if (!targetType) return NextResponse.json({ error: 'Choose a valid target type.' }, { status: 400 });
  if (!targetId) return NextResponse.json({ error: 'Identify the record to hold.' }, { status: 400 });
  if (!reason) return NextResponse.json({ error: 'Give a reason for the legal hold — it goes in the audit trail.' }, { status: 400 });

  const label = await targetLabel(targetType, targetId);
  if (!label) return NextResponse.json({ error: 'That record was not found.' }, { status: 404 });

  const active = await db.legalHold.findFirst({ where: { targetType, targetId, active: true }, select: { id: true } });
  if (active) return NextResponse.json({ error: 'That record is already on legal hold.' }, { status: 409 });

  const hold = await db.$transaction(async (tx) => {
    await setTargetHold(tx, targetType, targetId, true);
    if (batchId) {
      await tx.recycleBatch.updateMany({ where: { id: batchId }, data: { legalHold: true } });
    }
    return tx.legalHold.create({
      data: {
        targetType,
        targetId,
        targetLabel: label,
        batchId,
        reason,
        active: true,
        placedBy: user.name,
        placedById: user.id,
      },
    });
  });

  await writeAudit(
    user.name,
    user.role,
    'LEGAL_HOLD_APPLIED',
    label,
    `${targetType} ${targetId}${batchId ? ` · batch ${batchId}` : ''} · Reason: ${reason}`
  );
  return NextResponse.json({ hold }, { status: 201 });
}

export async function PATCH(request: Request) {
  const auth = await requireComplianceSeat(request);
  if (auth.error) return auth.error;
  const user = auth.user;
  const body = await request.json().catch(() => null);
  const holdId = text(body?.holdId);
  const targetType = TARGET_TYPES.find((value) => value === body?.targetType);
  const targetId = text(body?.targetId);
  const reason = text(body?.reason);

  if (!holdId && !(targetType && targetId)) {
    return NextResponse.json({ error: 'Identify the hold by id, or by target type and id.' }, { status: 400 });
  }
  if (!reason) return NextResponse.json({ error: 'Give a reason for lifting the hold — it goes in the audit trail.' }, { status: 400 });

  const hold = holdId
    ? await db.legalHold.findUnique({ where: { id: holdId } })
    : await db.legalHold.findFirst({ where: { targetType: targetType ?? '', targetId: targetId ?? '', active: true }, orderBy: { placedAt: 'desc' } });
  if (!hold) return NextResponse.json({ error: 'Active legal hold not found.' }, { status: 404 });
  if (!hold.active) return NextResponse.json({ error: 'That hold has already been lifted.' }, { status: 409 });

  await db.$transaction(async (tx) => {
    await tx.legalHold.update({
      where: { id: hold.id },
      data: { active: false, liftedBy: user.name, liftedById: user.id, liftedAt: new Date(), liftReason: reason },
    });
    await setTargetHold(tx, hold.targetType as TargetType, hold.targetId, false);
    if (hold.batchId) {
      await tx.recycleBatch.updateMany({
        where: { id: hold.batchId },
        data: { legalHold: await batchStillHeld(tx, hold.batchId) },
      });
    }
  });

  await writeAudit(
    user.name,
    user.role,
    'LEGAL_HOLD_LIFTED',
    hold.targetLabel,
    `${hold.targetType} ${hold.targetId} · Reason: ${reason}`
  );
  return NextResponse.json({ ok: true });
}
