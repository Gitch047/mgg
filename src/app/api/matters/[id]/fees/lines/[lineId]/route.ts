// PATCH /api/matters/[id]/fees/lines/[lineId] — human-edited figure.
// The original rule figure stays in calculatedAmount; the edited figure goes
// in amount with who, when and why. DELETE removes only unposted lines.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireMatterFeeEdit } from '@/lib/matter-access';
import { writeAudit } from '@/lib/server-audit';

function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function numberOrNull(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string; lineId: string }> }) {
  const { id, lineId } = await ctx.params;
  const access = await requireMatterFeeEdit(request, id);
  if (access.error) return access.error;

  const line = await db.matterCostLine.findUnique({ where: { id: lineId } });
  if (!line || line.matterId !== id) return NextResponse.json({ error: 'Cost line not found.' }, { status: 404 });
  if (line.status === 'APPROVED') {
    return NextResponse.json({ error: 'An approved line cannot be edited — raise a new line instead.' }, { status: 409 });
  }

  const body = await request.json().catch(() => null);
  const label = textOrNull(body?.label);
  const quantity = numberOrNull(body?.quantity);
  const unitAmount = numberOrNull(body?.unitAmount);
  const amount = numberOrNull(body?.amount);
  const reason = textOrNull(body?.reason);

  if (amount !== null && Math.abs(amount - line.calculatedAmount) > 0.001 && !reason) {
    return NextResponse.json({ error: 'Give a short reason for changing this figure.' }, { status: 400 });
  }

  const dateRaw = textOrNull(body?.date);
  const updated = await db.matterCostLine.update({
    where: { id: lineId },
    data: {
      ...(label ? { label } : {}),
      ...(quantity !== null ? { quantity } : {}),
      ...(unitAmount !== null ? { unitAmount } : {}),
      ...(amount !== null
        ? {
            amount,
            humanAdjusted: Math.abs(amount - line.calculatedAmount) > 0.001,
            adjustedBy: access.user.name,
            adjustedById: access.user.id,
            adjustedAt: new Date(),
            adjustmentReason: reason,
          }
        : {}),
      ...(body?.notes !== undefined ? { notes: textOrNull(body.notes) } : {}),
      ...(dateRaw !== undefined
        ? { date: dateRaw && !Number.isNaN(new Date(dateRaw).getTime()) ? new Date(dateRaw) : null }
        : {}),
    },
  });

  await writeAudit(
    access.user.name,
    access.user.role,
    'ARO_COST_LINE_ADJUSTED',
    updated.label,
    `${access.matter.reference} · rule KES ${updated.calculatedAmount} → human KES ${updated.amount}${reason ? ` · ${reason}` : ''}`
  );
  return NextResponse.json({ line: updated });
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string; lineId: string }> }) {
  const { id, lineId } = await ctx.params;
  const access = await requireMatterFeeEdit(request, id);
  if (access.error) return access.error;

  const line = await db.matterCostLine.findUnique({ where: { id: lineId }, include: { draftCharge: { select: { status: true } } } });
  if (!line || line.matterId !== id) return NextResponse.json({ error: 'Cost line not found.' }, { status: 404 });
  if (line.status === 'APPROVED' || line.draftCharge?.status === 'APPROVED') {
    return NextResponse.json({ error: 'An approved line stays on the record. Add a correcting line instead.' }, { status: 409 });
  }
  await db.matterCostLine.delete({ where: { id: lineId } });
  await writeAudit(access.user.name, access.user.role, 'ARO_COST_LINE_REMOVED', line.label, `${access.matter.reference} · was KES ${line.amount}`);
  return NextResponse.json({ ok: true });
}
