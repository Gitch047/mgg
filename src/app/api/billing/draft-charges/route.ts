// /api/billing/draft-charges — billing proposes, a human decides.
// GET  manager-and-up, optionally ?status=PENDING&clientId=...
// PATCH { id, action: APPROVE|REJECT, receiptAmount?, note? } applies the human
// decision, audits it and tells the leaders. Approval posts one ClientExpense
// to the client ledger, once only, using the receipt amount when supplied.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canApproveDraftCharge } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import { notifyLeaders } from '@/lib/notify';

const CHARGE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;

const CHARGE_INCLUDE = {
  client: { select: { id: true, name: true } },
  department: { select: { id: true, name: true } },
  calendarEvent: { select: { id: true, title: true, date: true } },
  matter: { select: { id: true, reference: true, name: true } },
  costLine: { select: { id: true, label: true, citation: true, amount: true } },
};

async function requireBillingManager(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return { error: NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 }) };
  }
  if (!canApproveDraftCharge(user.role)) {
    return {
      error: NextResponse.json(
        { error: `Only a manager, owner or admin can decide billing drafts. Your access level is ${humanRole(user.role)}.` },
        { status: 403 }
      ),
    };
  }
  return { user };
}

export async function GET(request: Request) {
  const auth = await requireBillingManager(request);
  if (auth.error) return auth.error;

  const url = new URL(request.url);
  const status = url.searchParams.get('status');
  const clientId = url.searchParams.get('clientId');
  if (status && !(CHARGE_STATUSES as readonly string[]).includes(status)) {
    return NextResponse.json({ error: 'Unknown draft status filter.' }, { status: 400 });
  }
  const where = {
    ...(status ? { status: status as (typeof CHARGE_STATUSES)[number] } : {}),
    ...(clientId ? { clientId } : {}),
  };
  const charges = await db.draftCharge.findMany({
    where,
    orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    include: CHARGE_INCLUDE,
  });
  return NextResponse.json({ charges });
}

export async function PATCH(request: Request) {
  const auth = await requireBillingManager(request);
  if (auth.error) return auth.error;
  const user = auth.user;

  const body = await request.json().catch(() => null);
  const id = typeof body?.id === 'string' ? body.id.trim() : '';
  const action = body?.action === 'APPROVE' || body?.action === 'REJECT' ? body.action : null;
  if (!id) return NextResponse.json({ error: 'Identify the draft charge to decide.' }, { status: 400 });
  if (!action) return NextResponse.json({ error: 'Choose APPROVE or REJECT.' }, { status: 400 });

  const charge = await db.draftCharge.findUnique({ where: { id }, include: CHARGE_INCLUDE });
  if (!charge) return NextResponse.json({ error: 'Draft charge not found.' }, { status: 404 });
  if (charge.status !== 'PENDING') {
    return NextResponse.json({ error: `This draft was already ${charge.status.toLowerCase()}.` }, { status: 409 });
  }

  const hasReceipt = body.receiptAmount !== undefined && body.receiptAmount !== null;
  let receiptAmount: number | null = charge.receiptAmount;
  if (hasReceipt) {
    const parsed = Number(body.receiptAmount);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return NextResponse.json({ error: 'The receipt amount must be zero or more.' }, { status: 400 });
    }
    receiptAmount = Math.round(parsed * 100) / 100;
  }
  const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim() : charge.note;

  // The ledger post, the draft decision and the calculator line's decision are
  // ONE human decision. They succeed together or not at all; a retry cannot
  // post a second ClientExpense because the status moves out of PENDING.
  const updated = await db.$transaction(async (tx) => {
    let postedExpenseId = charge.postedExpenseId;
    let postedAt = charge.postedAt;

    if (action === 'APPROVE' && !charge.postedExpenseId) {
      const finalAmount = receiptAmount !== null ? receiptAmount : charge.amount;
      const expense = await tx.clientExpense.create({
        data: {
          clientId: charge.clientId,
          type: charge.expenseType,
          description: `${charge.costLine?.label ?? charge.calendarEvent?.title ?? charge.expenseType}${charge.costLine?.citation ? ` — ${charge.costLine.citation}` : ''}${note ? ` — ${note}` : ''}`,
          amount: finalAmount,
          date: charge.calendarEvent?.date ?? new Date(),
          addedById: user.id,
          addedBy: user.name,
        },
      });
      postedExpenseId = expense.id;
      postedAt = new Date();
    }

    const next = await tx.draftCharge.update({
      where: { id },
      data: {
        status: action === 'APPROVE' ? 'APPROVED' : 'REJECTED',
        // An actual receipt overrides the default amount before the ledger post.
        ...(action === 'APPROVE' && receiptAmount !== null ? { amount: receiptAmount } : {}),
        receiptAmount,
        note,
        resolvedBy: user.name,
        resolvedAt: new Date(),
        postedExpenseId,
        postedAt,
      },
      include: CHARGE_INCLUDE,
    });

    if (charge.costLineId) {
      await tx.matterCostLine.update({
        where: { id: charge.costLineId },
        data: {
          status: action === 'APPROVE' ? 'APPROVED' : 'REJECTED',
          ...(action === 'APPROVE' ? { amount: next.amount } : {}),
        },
      });
    }
    return next;
  });

  const decision = action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
  await writeAudit(
    user.name,
    user.role,
    action === 'APPROVE' ? 'DRAFT_CHARGE_APPROVED' : 'DRAFT_CHARGE_REJECTED',
    charge.costLine?.label ?? charge.calendarEvent?.title ?? `${charge.client?.name ?? 'Client'} draft charge`,
    `KES ${updated.amount}${receiptAmount !== null ? ` (receipt KES ${receiptAmount})` : ''} · ${decision}${action === 'APPROVE' ? ' · posted to client ledger' : ''}${note ? ` · ${note}` : ''}`
  );
  await notifyLeaders(
    `Draft charge for ${charge.client?.name ?? 'a client'} (${charge.calendarEvent?.title ?? 'calendar event'}) was ${decision.toLowerCase()} by ${user.name} at KES ${updated.amount}${action === 'APPROVE' ? ' and posted to the client ledger' : ''}.`,
    `DRAFT_CHARGE_${decision}`
  );

  return NextResponse.json({ charge: updated });
}
