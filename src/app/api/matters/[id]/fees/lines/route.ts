// POST /api/matters/[id]/fees/lines — add a hand-entered cost line.
// Every figure is editable by a human; manual lines are never overwritten by
// a later estimate run.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireMatterFeeEdit } from '@/lib/matter-access';
import { writeAudit } from '@/lib/server-audit';

const LINE_KINDS = ['INSTRUCTION', 'GETTING_UP', 'ATTENDANCE', 'MENTION', 'DRAWING', 'FILING', 'DISBURSEMENT', 'VAT', 'OTHER'];
const EXPENSE_TYPES = ['COURT_FILING', 'LAND_REGISTRY', 'ADMINISTRATIVE', 'TRAVEL', 'OTHER'];

function numberOrZero(value: unknown): number {
  if (value === undefined || value === null || value === '') return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const access = await requireMatterFeeEdit(request, id);
  if (access.error) return access.error;

  const body = await request.json().catch(() => null);
  const label = textOrNull(body?.label);
  if (!label) return NextResponse.json({ error: 'Give this cost line a label.' }, { status: 400 });
  const kind = textOrNull(body?.kind)?.toUpperCase() ?? 'OTHER';
  if (!LINE_KINDS.includes(kind)) return NextResponse.json({ error: 'Choose a valid cost type.' }, { status: 400 });
  const expenseType = textOrNull(body?.expenseType)?.toUpperCase() ?? 'OTHER';
  if (!EXPENSE_TYPES.includes(expenseType)) return NextResponse.json({ error: 'Choose a valid expense bucket.' }, { status: 400 });

  const quantity = numberOrZero(body?.quantity) || 1;
  const unitAmount = numberOrZero(body?.unitAmount);
  const amount = body?.amount === undefined || body?.amount === null || body?.amount === ''
    ? quantity * unitAmount
    : numberOrZero(body.amount);
  const dateRaw = textOrNull(body?.date);
  const date = dateRaw && !Number.isNaN(new Date(dateRaw).getTime()) ? new Date(dateRaw) : null;

  const line = await db.matterCostLine.create({
    data: {
      matterId: id,
      source: 'MANUAL',
      kind,
      label,
      citation: textOrNull(body?.citation),
      quantity,
      unitAmount,
      calculatedAmount: amount,
      amount,
      humanAdjusted: true,
      adjustedBy: access.user.name,
      adjustedById: access.user.id,
      adjustedAt: new Date(),
      adjustmentReason: textOrNull(body?.reason) ?? 'Added by hand',
      date,
      expenseType,
      notes: textOrNull(body?.notes),
      status: 'PROVISIONAL',
      createdBy: access.user.name,
      createdById: access.user.id,
    },
  });
  await writeAudit(access.user.name, access.user.role, 'ARO_COST_LINE_ADDED', label, `${access.matter.reference} · KES ${amount}`);
  return NextResponse.json({ line }, { status: 201 });
}
