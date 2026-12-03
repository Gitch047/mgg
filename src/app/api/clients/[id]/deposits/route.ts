// /api/clients/[id]/deposits — Version 6.43, client money on account.
//
// A Payment/Deposit is a positive ledger row. A refund is the same row shape
// with a NEGATIVE amount, so the balance is always SUM(amount) minus LIVE
// applications. Applying money to a posted charge is a separate audited
// decision (see /api/billing/deposits/apply); approving a draft never consumes
// client money automatically.
//
//   GET    -> deposits with applied/available balances. Manager-and-up, scoped.
//   POST   -> record a deposit, or a refund with kind=refund. Owner/Admin only.
//   PATCH  -> correct a mistyped deposit. Owner/Admin only.
//   DELETE -> remove a deposit that was never applied. Owner/Admin only.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canManageDeposits, canSeeBilling } from '@/lib/acl';
import {
  billingMatterWhere,
  billingScopeForUser,
  canSeeBillingRecord,
  canSeeClientBilling,
} from '@/lib/billing-access';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';

const METHODS = ['CASH', 'BANK', 'MPESA', 'CHEQUE', 'OTHER'] as const;

const money = (n: number) => Math.round(n * 100) / 100;

function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeDay(raw: unknown): Date | null {
  if (typeof raw !== 'string' || Number.isNaN(new Date(raw).getTime())) return null;
  const d = new Date(raw);
  d.setUTCHours(12, 0, 0, 0);
  return d;
}

function methodOrNull(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || !(METHODS as readonly string[]).includes(value)) return undefined;
  return value;
}

async function loadLiveClient(id: string) {
  return db.client.findFirst({ where: { id, deletedAt: null }, select: { id: true, name: true } });
}

async function depositScope(user: Awaited<ReturnType<typeof getUserFromRequest>>, clientId: string) {
  if (!user) return { error: NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 }) };
  if (!canSeeBilling(user.role)) {
    return {
      error: NextResponse.json(
        { error: `Deposits are a manager-and-above view. Your access level is ${humanRole(user.role)}.` },
        { status: 403 }
      ),
    };
  }
  const scope = await billingScopeForUser(user);
  if (!canSeeClientBilling(scope, clientId)) {
    return { error: NextResponse.json({ error: 'This client is outside your billing scope.' }, { status: 403 }) };
  }
  return { user, scope };
}

function depositPayload(deposit: {
  id: string;
  clientId: string;
  matterId: string | null;
  matter: { id: string; reference: string; name: string } | null;
  amount: number;
  receivedAt: Date;
  method: string | null;
  reference: string | null;
  notes: string | null;
  createdBy: string;
  createdById: string | null;
  createdAt: Date;
  updatedBy: string | null;
  updatedAt: Date;
  applications: Array<{
    id: string;
    depositId: string;
    clientExpenseId: string | null;
    amount: number;
    appliedAt: Date;
    appliedBy: string;
    appliedById: string | null;
    notes: string | null;
    reversedAt: Date | null;
    reversedBy: string | null;
    reversalReason: string | null;
    clientExpense?: {
      id: string;
      matterId: string | null;
      description: string | null;
      type: string;
      date: Date;
    } | null;
  }>;
}, canSeeApplication: (matterId: string | null) => boolean = () => true) {
  const applied = money(
    deposit.applications
      .filter((application) => application.reversedAt === null)
      .reduce((sum, application) => sum + application.amount, 0)
  );
  return {
    id: deposit.id,
    clientId: deposit.clientId,
    matterId: deposit.matterId,
    matter: deposit.matter,
    amount: money(deposit.amount),
    receivedAt: deposit.receivedAt.toISOString(),
    method: deposit.method,
    reference: deposit.reference,
    notes: deposit.notes,
    createdBy: deposit.createdBy,
    createdById: deposit.createdById,
    createdAt: deposit.createdAt.toISOString(),
    updatedBy: deposit.updatedBy,
    updatedAt: deposit.updatedAt.toISOString(),
    applied,
    available: money(deposit.amount - applied),
    // A client-level deposit may be applied to charges on any matter. Show a
    // scoped manager only the applications whose charge is also in scope; the
    // applied/available totals still use every live application because that
    // is the deposit's real balance.
    applications: deposit.applications
      .filter((application) => !application.clientExpense || canSeeApplication(application.clientExpense.matterId))
      .map((application) => ({
      id: application.id,
      depositId: application.depositId,
      clientExpenseId: application.clientExpenseId,
      amount: application.amount,
      appliedAt: application.appliedAt.toISOString(),
      appliedBy: application.appliedBy,
      appliedById: application.appliedById,
      notes: application.notes,
      reversedAt: application.reversedAt?.toISOString() ?? null,
      reversedBy: application.reversedBy,
      reversalReason: application.reversalReason,
      clientExpense: application.clientExpense
        ? {
            id: application.clientExpense.id,
            description: application.clientExpense.description,
            type: application.clientExpense.type,
            date: application.clientExpense.date.toISOString(),
          }
        : null,
    })),
  };
}

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await getUserFromRequest(request);
  const auth = await depositScope(user, id);
  if (auth.error) return auth.error;

  const client = await loadLiveClient(id);
  if (!client) return NextResponse.json({ error: 'Client not found.' }, { status: 404 });

  const deposits = await db.clientDeposit.findMany({
    where: { clientId: id, ...billingMatterWhere(auth.scope) },
    orderBy: [{ receivedAt: 'desc' }, { createdAt: 'desc' }],
    include: {
      matter: { select: { id: true, reference: true, name: true } },
      applications: {
        include: {
          clientExpense: { select: { id: true, matterId: true, description: true, type: true, date: true } },
        },
        orderBy: { appliedAt: 'asc' },
      },
    },
  });

  return NextResponse.json({
    deposits: deposits.map((deposit) =>
      depositPayload(deposit, (matterId) => canSeeBillingRecord(auth.scope, { clientId: id, matterId }))
    ),
  });
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await getUserFromRequest(request);
  const auth = await depositScope(user, id);
  if (auth.error) return auth.error;
  if (!canManageDeposits(auth.user.role)) {
    return NextResponse.json(
      { error: `Recording or refunding client money is Owner/Admin work. Your access level is ${humanRole(auth.user.role)}.` },
      { status: 403 }
    );
  }

  const client = await loadLiveClient(id);
  if (!client) return NextResponse.json({ error: 'Client not found.' }, { status: 404 });

  const body = await request.json().catch(() => null);
  const kind = body?.kind === 'refund' ? 'refund' : 'deposit';
  const rawAmount = Number(body?.amount);
  if (!Number.isFinite(rawAmount) || rawAmount <= 0 || rawAmount > 1_000_000_000) {
    return NextResponse.json({ error: 'Enter a deposit or refund amount greater than zero.' }, { status: 400 });
  }
  const amount = kind === 'refund' ? -money(rawAmount) : money(rawAmount);
  if (amount === 0) {
    return NextResponse.json({ error: 'Enter a deposit or refund amount of at least KES 0.01.' }, { status: 400 });
  }
  const receivedAt = normalizeDay(body?.receivedAt ?? body?.date ?? new Date().toISOString());
  if (!receivedAt) return NextResponse.json({ error: 'Pick a valid date received.' }, { status: 400 });
  const method = methodOrNull(body?.method);
  if (method === undefined) {
    return NextResponse.json({ error: 'Pick a payment method: cash, bank, M-Pesa, cheque or other.' }, { status: 400 });
  }
  const reference = textOrNull(body?.reference);
  const notes = textOrNull(body?.notes);
  if (kind === 'refund' && !notes) {
    return NextResponse.json({ error: 'Give a short reason for the refund.' }, { status: 400 });
  }

  const matterId = textOrNull(body?.matterId);
  if (matterId) {
    const matter = await db.matter.findUnique({ where: { id: matterId }, select: { clientId: true } });
    if (!matter) return NextResponse.json({ error: 'Matter not found.' }, { status: 404 });
    if (matter.clientId !== id) return NextResponse.json({ error: 'That matter belongs to a different client.' }, { status: 400 });
  }

  if (kind === 'refund') {
    // A refund draws only from the same earmark it is recorded against: an
    // on-account refund cannot empty another matter's deposit, and a matter
    // refund cannot take money held for a different matter.
    const deposits = await db.clientDeposit.findMany({
      where: { clientId: id, matterId: matterId ?? null },
      select: { amount: true, applications: { where: { reversedAt: null }, select: { amount: true } } },
    });
    const available = deposits.reduce(
      (sum, deposit) =>
        sum + deposit.amount - deposit.applications.reduce((inner, application) => inner + application.amount, 0),
      0
    );
    if (rawAmount > available + 0.004) {
      return NextResponse.json(
        { error: `Only ${money(available).toLocaleString('en-KE')} is available to refund ${matterId ? 'on that matter' : 'on account'}.` },
        { status: 409 }
      );
    }
  }

  const deposit = await db.clientDeposit.create({
    data: {
      clientId: id,
      matterId,
      amount,
      receivedAt,
      method: method ?? null,
      reference,
      notes,
      createdBy: auth.user.name,
      createdById: auth.user.id,
    },
    include: {
      matter: { select: { id: true, reference: true, name: true } },
      applications: {
        include: { clientExpense: { select: { id: true, matterId: true, description: true, type: true, date: true } } },
      },
    },
  });

  await writeAudit(
    auth.user.name,
    auth.user.role,
    kind === 'refund' ? 'DEPOSIT_REFUNDED' : 'DEPOSIT_RECEIVED',
    client.name,
    `${kind === 'refund' ? 'Refund' : 'Deposit'} KES ${Math.abs(amount).toLocaleString('en-KE')} on ${receivedAt.toISOString().slice(0, 10)}${reference ? ` (ref ${reference})` : ''}${notes ? ` — ${notes}` : ''}`
  );

  return NextResponse.json({ deposit: depositPayload(deposit) }, { status: 201 });
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await getUserFromRequest(request);
  const auth = await depositScope(user, id);
  if (auth.error) return auth.error;
  if (!canManageDeposits(auth.user.role)) {
    return NextResponse.json(
      { error: `Correcting client money is Owner/Admin work. Your access level is ${humanRole(auth.user.role)}.` },
      { status: 403 }
    );
  }

  const client = await loadLiveClient(id);
  if (!client) return NextResponse.json({ error: 'Client not found.' }, { status: 404 });

  const body = await request.json().catch(() => null);
  const depositId = textOrNull(body?.depositId);
  if (!depositId) return NextResponse.json({ error: 'Identify the deposit to correct.' }, { status: 400 });

  const deposit = await db.clientDeposit.findFirst({
    where: { id: depositId, clientId: id },
    include: {
      matter: { select: { id: true, reference: true, name: true } },
      applications: {
        include: { clientExpense: { select: { id: true, matterId: true, description: true, type: true, date: true } } },
      },
    },
  });
  if (!deposit) return NextResponse.json({ error: 'Deposit not found.' }, { status: 404 });

  const changes: string[] = [];
  let amount = deposit.amount;
  if (body?.amount !== undefined) {
    if (deposit.amount < 0) {
      return NextResponse.json({ error: 'A refund row is corrected by reversing it, not by editing its amount.' }, { status: 400 });
    }
    const next = Number(body.amount);
    if (!Number.isFinite(next) || next <= 0 || next > 1_000_000_000) {
      return NextResponse.json({ error: 'Enter a deposit amount greater than zero.' }, { status: 400 });
    }
    const applied = deposit.applications
      .filter((application) => application.reversedAt === null)
      .reduce((sum, application) => sum + application.amount, 0);
    if (next + 0.004 < applied) {
      return NextResponse.json(
        { error: `This deposit already has ${money(applied).toLocaleString('en-KE')} applied. Unapply first before lowering the amount.` },
        { status: 409 }
      );
    }
    amount = money(next);
    if (amount !== deposit.amount) changes.push(`amount KES ${deposit.amount.toLocaleString('en-KE')} → KES ${amount.toLocaleString('en-KE')}`);
  }

  let receivedAt = deposit.receivedAt;
  if (body?.receivedAt !== undefined || body?.date !== undefined) {
    const next = normalizeDay(body.receivedAt ?? body.date);
    if (!next) return NextResponse.json({ error: 'Pick a valid date received.' }, { status: 400 });
    receivedAt = next;
    if (next.getTime() !== deposit.receivedAt.getTime()) {
      changes.push(`date ${deposit.receivedAt.toISOString().slice(0, 10)} → ${next.toISOString().slice(0, 10)}`);
    }
  }

  const method = methodOrNull(body?.method);
  if (method === undefined && body?.method !== undefined) {
    return NextResponse.json({ error: 'Pick a payment method: cash, bank, M-Pesa, cheque or other.' }, { status: 400 });
  }
  if (method !== undefined && method !== deposit.method) {
    changes.push(`method ${deposit.method ?? 'none'} → ${method ?? 'none'}`);
  }

  const reference = body?.reference !== undefined ? textOrNull(body.reference) : deposit.reference;
  if (reference !== deposit.reference) changes.push('reference changed');
  const notes = body?.notes !== undefined ? textOrNull(body.notes) : deposit.notes;
  if (notes !== deposit.notes) changes.push('note changed');

  let matterId = deposit.matterId;
  if (body?.matterId !== undefined) {
    const next = textOrNull(body.matterId);
    if (next) {
      const matter = await db.matter.findUnique({ where: { id: next }, select: { clientId: true } });
      if (!matter) return NextResponse.json({ error: 'Matter not found.' }, { status: 404 });
      if (matter.clientId !== id) return NextResponse.json({ error: 'That matter belongs to a different client.' }, { status: 400 });
    }
    if (next !== deposit.matterId) {
      // A live application paid a charge of the OLD earmark. Moving the deposit
      // to another matter would leave money earmarked elsewhere paying that
      // charge, so the invariant is enforced here: unapply first, then move.
      const live = deposit.applications.some((application) => application.reversedAt === null);
      if (live) {
        return NextResponse.json(
          { error: 'This deposit is already applied to posted charges. Unapply those applications before changing its matter.' },
          { status: 409 }
        );
      }
      changes.push('matter changed');
    }
    matterId = next;
  }

  if (changes.length === 0) return NextResponse.json({ deposit: depositPayload(deposit), changed: false });

  const updated = await db.clientDeposit.update({
    where: { id: depositId },
    data: {
      amount,
      receivedAt,
      method: method === undefined ? deposit.method : method,
      reference,
      notes,
      matterId,
      updatedBy: auth.user.name,
    },
    include: {
      matter: { select: { id: true, reference: true, name: true } },
      applications: {
        include: { clientExpense: { select: { id: true, matterId: true, description: true, type: true, date: true } } },
      },
    },
  });

  await writeAudit(
    auth.user.name,
    auth.user.role,
    'DEPOSIT_CORRECTED',
    client.name,
    `Deposit ${depositId} corrected — ${changes.join(' · ')}`
  );

  return NextResponse.json({ deposit: depositPayload(updated), changed: true });
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await getUserFromRequest(request);
  const auth = await depositScope(user, id);
  if (auth.error) return auth.error;
  if (!canManageDeposits(auth.user.role)) {
    return NextResponse.json(
      { error: `Removing client money is Owner/Admin work. Your access level is ${humanRole(auth.user.role)}.` },
      { status: 403 }
    );
  }

  const client = await loadLiveClient(id);
  if (!client) return NextResponse.json({ error: 'Client not found.' }, { status: 404 });

  const depositId = new URL(request.url).searchParams.get('depositId');
  if (!depositId) return NextResponse.json({ error: 'Identify the deposit to remove.' }, { status: 400 });

  const deposit = await db.clientDeposit.findFirst({
    where: { id: depositId, clientId: id },
    include: { applications: { select: { id: true } } },
  });
  if (!deposit) return NextResponse.json({ error: 'Deposit not found.' }, { status: 404 });
  if (deposit.applications.length > 0) {
    return NextResponse.json(
      { error: 'This deposit has applications in its history. Unapply them, then record a refund instead of deleting the row.' },
      { status: 409 }
    );
  }

  await db.clientDeposit.delete({ where: { id: depositId } });
  await writeAudit(
    auth.user.name,
    auth.user.role,
    'DEPOSIT_DELETED',
    client.name,
    `Unapplied ${deposit.amount < 0 ? 'refund' : 'deposit'} KES ${Math.abs(deposit.amount).toLocaleString('en-KE')} removed`
  );
  return NextResponse.json({ ok: true });
}
