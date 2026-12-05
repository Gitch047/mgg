// POST .../draft — send one matter cost line into the EXISTING billing gate.
// This creates a pending DraftCharge only. Manager/Owner/Admin approve it in
// the billing dialog; one approval posts one ClientExpense and cannot repeat.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireMatterFeeEdit } from '@/lib/matter-access';
import { writeAudit } from '@/lib/server-audit';
import { notifyLeaders } from '@/lib/notify';

export async function POST(request: Request, ctx: { params: Promise<{ id: string; lineId: string }> }) {
  const { id, lineId } = await ctx.params;
  const access = await requireMatterFeeEdit(request, id);
  if (access.error) return access.error;

  const line = await db.matterCostLine.findUnique({ where: { id: lineId }, include: { draftCharge: true } });
  if (!line || line.matterId !== id) return NextResponse.json({ error: 'Cost line not found.' }, { status: 404 });
  if (line.draftCharge) {
    return NextResponse.json({ error: `This line already has a draft charge (${line.draftCharge.status.toLowerCase()}).` }, { status: 409 });
  }
  if (line.status === 'APPROVED' || line.status === 'REJECTED') {
    return NextResponse.json({ error: 'This line already has a decision.' }, { status: 409 });
  }

  // Version 6.45 — Part I and Part II are alternative bases for the same work.
  // Once the matter bills by the written hourly agreement, the Part II
  // assessment stays visible for comparison but must never be sent to Billing
  // as well. Court filing/disbursement lines are not the professional work, so
  // they may still pass through.
  const profile = await db.matterFeeProfile.findUnique({
    where: { matterId: id },
    select: { billingBasis: true },
  });
  const professionalKinds = ['INSTRUCTION', 'GETTING_UP', 'ATTENDANCE', 'MENTION', 'DRAWING', 'VAT', 'OTHER'];
  if (profile?.billingBasis === 'SCHEDULE_5_PART_I' && professionalKinds.includes(line.kind)) {
    return NextResponse.json(
      {
        error:
          'This matter bills by Schedule 5 Part I (hourly). Its Part II assessment is kept for comparison only and cannot also be sent to Billing. Log the work as hours against the written agreement.',
      },
      { status: 409 }
    );
  }

  const draft = await db.$transaction(async (tx) => {
    const created = await tx.draftCharge.create({
      data: {
        matterId: id,
        costLineId: line.id,
        clientId: access.matter.clientId,
        expenseType: line.expenseType || 'OTHER',
        amount: line.amount,
        calculatedAmount: line.calculatedAmount,
        source: 'ARO_CALCULATOR',
        status: 'PENDING',
        note: `${line.label}${line.citation ? ` — ${line.citation}` : ''} · ${access.matter.reference}`,
        createdBy: access.user.name,
        createdById: access.user.id,
      },
    });
    await tx.matterCostLine.update({ where: { id: line.id }, data: { status: 'PENDING' } });
    return created;
  });

  await writeAudit(
    access.user.name,
    access.user.role,
    'DRAFT_CHARGE_CREATED',
    line.label,
    `Pending ARO draft ${draft.id}: KES ${line.amount} for ${access.matter.reference}${line.citation ? ` · ${line.citation}` : ''}`
  );
  await notifyLeaders(
    `New fee estimate draft for ${access.matter.reference}: ${line.label} at KES ${line.amount}. Review it in Billing.`,
    'DRAFT_CHARGE_CREATED'
  );
  return NextResponse.json({ draft }, { status: 201 });
}
