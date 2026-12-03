// /api/billing/deposits/apply — Version 6.43, the explicit credit decision.
//
// A posted charge and a client deposit are separate balances. This route is the
// ONLY place money moves from one to the other:
//   POST  { depositId, clientExpenseId, amount, notes? }  apply
//   PATCH { applicationId, reason? }                      unapply (reverse)
//
// Every movement is audited. Reversal never deletes the row: the deposit
// becomes available again, the charge's balance returns, and the history keeps
// who did it, when and why.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canManageDeposits } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';

const money = (n: number) => Math.round(n * 100) / 100;

function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function requireDepositManager(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) return { error: NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 }) };
  if (!canManageDeposits(user.role)) {
    return {
      error: NextResponse.json(
        { error: `Applying or reversing client money is Owner/Admin work. Your access level is ${humanRole(user.role)}.` },
        { status: 403 }
      ),
    };
  }
  return { user };
}

export async function POST(request: Request) {
  const auth = await requireDepositManager(request);
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => null);
  const depositId = textOrNull(body?.depositId);
  const clientExpenseId = textOrNull(body?.clientExpenseId);
  const rawAmount = Number(body?.amount);
  if (!depositId) return NextResponse.json({ error: 'Choose the deposit to apply.' }, { status: 400 });
  if (!clientExpenseId) return NextResponse.json({ error: 'Choose the posted charge to pay.' }, { status: 400 });
  if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
    return NextResponse.json({ error: 'Enter an amount greater than zero.' }, { status: 400 });
  }
  const amount = money(rawAmount);
  if (amount <= 0) return NextResponse.json({ error: 'Enter an amount of at least KES 0.01.' }, { status: 400 });

  const [deposit, expense] = await Promise.all([
    db.clientDeposit.findUnique({
      where: { id: depositId },
      include: {
        client: { select: { id: true, name: true } },
        applications: { where: { reversedAt: null }, select: { amount: true } },
      },
    }),
    db.clientExpense.findUnique({
      where: { id: clientExpenseId },
      include: {
        client: { select: { id: true, name: true } },
        depositApplications: { where: { reversedAt: null }, select: { amount: true } },
      },
    }),
  ]);
  if (!deposit) return NextResponse.json({ error: 'Deposit not found.' }, { status: 404 });
  if (!expense) return NextResponse.json({ error: 'Posted charge not found.' }, { status: 404 });
  if (deposit.clientId !== expense.clientId) {
    return NextResponse.json({ error: 'That deposit and charge belong to different clients.' }, { status: 400 });
  }
  if (deposit.amount < 0) {
    return NextResponse.json({ error: 'A refund row cannot be applied to a charge.' }, { status: 400 });
  }
  // A matter-earmarked deposit may only pay that matter's charges. A client-
  // level deposit (matterId null) may pay any charge for the client.
  if (deposit.matterId && expense.matterId !== deposit.matterId) {
    return NextResponse.json(
      { error: 'This deposit is earmarked to a different matter. Use a client-level deposit or the right matter.' },
      { status: 409 }
    );
  }

  const depositAvailable =
    deposit.amount - deposit.applications.reduce((sum, application) => sum + application.amount, 0);
  if (amount > depositAvailable + 0.004) {
    return NextResponse.json(
      { error: `Only ${money(depositAvailable).toLocaleString('en-KE')} of this deposit is available.` },
      { status: 409 }
    );
  }

  const chargeRemaining =
    expense.amount - expense.depositApplications.reduce((sum, application) => sum + application.amount, 0);
  if (amount > chargeRemaining + 0.004) {
    return NextResponse.json(
      { error: `This charge only has ${money(chargeRemaining).toLocaleString('en-KE')} left to pay.` },
      { status: 409 }
    );
  }

  const application = await db.depositApplication.create({
    data: {
      depositId,
      clientExpenseId,
      amount,
      appliedBy: auth.user.name,
      appliedById: auth.user.id,
      notes: textOrNull(body?.notes),
    },
  });

  await writeAudit(
    auth.user.name,
    auth.user.role,
    'DEPOSIT_APPLIED',
    expense.client.name,
    `Applied KES ${amount.toLocaleString('en-KE')} from deposit ${depositId} to charge ${expense.description ?? expense.type} (${clientExpenseId})`
  );

  return NextResponse.json({ application }, { status: 201 });
}

export async function PATCH(request: Request) {
  const auth = await requireDepositManager(request);
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => null);
  const applicationId = textOrNull(body?.applicationId);
  if (!applicationId) return NextResponse.json({ error: 'Identify the deposit application to reverse.' }, { status: 400 });

  const application = await db.depositApplication.findUnique({
    where: { id: applicationId },
    include: {
      deposit: { select: { id: true, clientId: true, client: { select: { name: true } } } },
      clientExpense: { select: { id: true, description: true, type: true } },
    },
  });
  if (!application) return NextResponse.json({ error: 'Deposit application not found.' }, { status: 404 });
  if (application.reversedAt) {
    return NextResponse.json({ error: 'This application was already reversed.' }, { status: 409 });
  }

  const reason = textOrNull(body?.reason);
  const updated = await db.depositApplication.update({
    where: { id: applicationId },
    data: {
      reversedAt: new Date(),
      reversedBy: auth.user.name,
      reversalReason: reason,
    },
  });

  await writeAudit(
    auth.user.name,
    auth.user.role,
    'DEPOSIT_APPLICATION_REVERSED',
    application.deposit.client.name,
    `Reversed KES ${application.amount.toLocaleString('en-KE')} applied to ${application.clientExpense?.description ?? application.clientExpense?.type ?? 'a posted charge'}${reason ? ` — ${reason}` : ''}`
  );

  return NextResponse.json({ application: updated });
}
